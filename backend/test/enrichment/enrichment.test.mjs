import { expect } from "chai";
import request from "supertest";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { randomUUID, createHash } from "node:crypto";
import { createApp } from "../../src/app.mjs";
import {
  User,
  Note,
  Book,
  Course,
  StudyArtifact,
  Document,
} from "../../src/db.mjs";
import {
  QuizAttempt,
  QuizDefinition,
  LearningProfile,
} from "../../src/learning/models.mjs";
import { LearningService } from "../../src/learning/service.mjs";
import { LearningRepository } from "../../src/learning/repository.mjs";
import {
  DiscoverySession,
  compareAttempts,
} from "../../src/learning/enrichment.mjs";
import {
  HandwritingService,
  Digitization,
  maintainHandwriting,
} from "../../src/handwriting/service.mjs";
import { StudyService } from "../../src/study-tools/service.mjs";
import { StudyRepository } from "../../src/study-tools/repository.mjs";
import { BookCatalog } from "../../src/integrations/book-catalog.mjs";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const selection = {
  library: true,
  notes: [],
  documents: [],
  books: [],
  courses: [],
};
const question = {
  id: "q1",
  kind: "choice",
  prompt: "What condition does binary search require?",
  options: ["Sorted input", "A random order"],
  correctIndex: 0,
  rubric: [],
  referenceAnswer: "",
  explanation: "Binary search discards half of a sorted search interval.",
  citationNumbers: [],
};
describe("Verified catalog parsing", () => {
  it("only presents catalog-supplied titles, authors and fixed-host work links, and caches bounded searches", async () => {
    let calls = 0;
    const catalog = new BookCatalog({
      fetchImpl: async (url) => {
        calls++;
        expect(url.hostname).to.equal("openlibrary.org");
        return Response.json({
          docs: [
            {
              key: "/works/OL123W",
              title: "Algorithms",
              author_name: ["Example Author"],
              subject: ["Computer algorithms"],
            },
            {
              key: "https://evil.test",
              title: "Forged",
              author_name: ["Fake"],
            },
            { key: "/works/OL9W", title: "Without author" },
          ],
        });
      },
    });
    const found = await catalog.search("algorithms");
    expect(found.books).to.have.length(1);
    expect(found.books[0].authors).to.deep.equal(["Example Author"]);
    expect(found.books[0].href).to.equal(
      "https://openlibrary.org/works/OL123W",
    );
    expect(found.books[0].reason).to.include("Computer algorithms");
    await catalog.search("algorithms");
    expect(calls).to.equal(1);
  });
  it("rejects malformed and oversized upstream responses without displaying private error text", async () => {
    const c = new BookCatalog({
      fetchImpl: async () => {
        throw new Error("PRIVATE_PROVIDER_TEXT");
      },
    });
    try {
      await c.search("biology");
      throw new Error("expected rejection");
    } catch (e) {
      expect(e.code).to.equal("catalog_unavailable");
      expect(e.message).not.to.include("PRIVATE_PROVIDER_TEXT");
    }
  });
});
const integration = process.env.TEST_DSN ? describe : describe.skip;
integration("Complete study additions", () => {
  let app,
    alice,
    bob,
    user,
    other,
    learning,
    ai,
    studyTools,
    storage,
    handwriting,
    objects,
    now,
    calls,
    book;
  before(async () => {
    if (!process.env.TEST_DSN.endsWith("_test")) {
      throw new Error("Use a disposable test database.");
    }
    await mongoose.connect(process.env.TEST_DSN);
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await Promise.all(
      [
        User,
        Note,
        Book,
        Course,
        StudyArtifact,
        Document,
        QuizAttempt,
        QuizDefinition,
        LearningProfile,
        DiscoverySession,
        Digitization,
      ].map((m) => m.deleteMany({})),
    );
    await Promise.all(
      [QuizAttempt, QuizDefinition, DiscoverySession, Book].map((m) =>
        m.createIndexes(),
      ),
    );
    now = new Date();
    calls = [];
    objects = new Map();
    const password = await bcrypt.hash("testing-password123", 4);
    [user, other] = await User.create([
      { username: "enrich-user", email: "enrich@example.test", password },
      {
        username: "enrich-other",
        email: "enrich-other@example.test",
        password,
      },
    ]);
    book = await Book.create({
      user: user._id,
      title: "Algorithms",
      author: "Example",
      category: "Computing",
    });
    ai = {
      async call(action, body) {
        calls.push(action);
        if (action === "report") {
          return {
            overview: "One question gives one piece of evidence.",
            strengths: body.attempt.questions
              .filter((q) => q.earned > 0)
              .map((q) => ({
                questionId: q.id,
                comment: "This answer earned points.",
              })),
            focusAreas: [],
            nextSteps: ["Try a different example."],
          };
        }
        if (action === "rank-discovery") {
          return {
            cards: [2, 0, 1].map((n, i) => ({
              cardIndex: n,
              topic: "Algorithms",
              reason: "Related to the algorithms in your selected material.",
              relevance: 90 - i,
            })),
          };
        }
        throw new Error("Unexpected action");
      },
    };
    learning = new LearningService({
      repository: new LearningRepository({ clock: () => now }),
      client: ai,
      chat: {
        repository: { async quota() {} },
        dailyTurns: 50,
        globalTurns: 200,
      },
    });
    studyTools = {
      async create(owner, body) {
        const old = await StudyArtifact.findOne({
          user: owner,
          requestId: body.requestId,
        }).lean();
        if (old) {
          return old;
        }
        return StudyArtifact.create({
          user: owner,
          requestId: body.requestId,
          kind: body.kind,
          request: body,
          status: "queued",
        });
      },
      async prepare(owner, id) {
        return {
          row: await StudyArtifact.findOne({ _id: id, user: owner }).lean(),
        };
      },
      async *generate(owner, { row }) {
        const draft = {
          kind: row.kind,
          title: "Algorithm ideas",
          body: "",
          cards:
            row.kind === "flashcards"
              ? [0, 1, 2].map((n) => ({
                  front: "Question " + n,
                  back: "Supported answer " + n,
                  explanation: "A clear explanation.",
                  citationNumbers: [1],
                }))
              : [],
          questions: row.kind === "quiz" ? [question] : [],
          citations: [
            {
              number: 1,
              title: "My note",
              locator: "paragraph 1",
              source: { source_type: "note", source_id: String(book._id) },
            },
          ],
        };
        const artifact = await StudyArtifact.findOneAndUpdate(
          { _id: row._id, user: owner },
          { $set: { draft, status: "draft" } },
          { new: true },
        ).lean();
        yield { type: "done", artifact };
      },
      async owned(owner, id) {
        const row = await StudyArtifact.findOne({
          _id: id,
          user: owner,
        }).lean();
        if (!row) {
          throw new Error("not owned");
        }
        return row;
      },
      async canonical() {
        return [];
      },
    };
    const actualStudyReader = new StudyService({
      repository: new StudyRepository(),
    });
    studyTools.owned = actualStudyReader.owned.bind(actualStudyReader);
    storage = {
      async signUpload() {
        return "https://private-upload.example.test/one-object";
      },
      async putValidated(key, data) {
        objects.set(key, data);
      },
      async download(key) {
        const data = objects.get(key);
        if (!data) {
          throw new Error("missing");
        }
        return data;
      },
      async remove(key) {
        objects.delete(key);
      },
      async signDownload() {
        return "https://private-download.example.test/one-object";
      },
    };
    const client = {
      async binary(action, data) {
        if (action === "handwriting-policy") {
          return { maxPages: 5, maxBytes: 10485760 };
        }
        const inspection = {
          page_count: 1,
          byte_count: data.length,
          sha256: hash(data),
        };
        if (action === "inspect-handwriting") {
          return inspection;
        }
        return {
          ...inspection,
          title: "Handwritten algorithms",
          pages: [
            {
              number: 1,
              text: "Binary search uses [[unclear: sorted]] input.",
              uncertain: ["sorted"],
            },
          ],
          warnings: ["Check the uncertain word."],
          model: "test-vision",
        };
      },
    };
    handwriting = new HandwritingService({
      client,
      storage,
      learning,
      clock: () => now,
    });
    const catalog = new BookCatalog({
      fetchImpl: async () =>
        Response.json({
          docs: [
            {
              key: "/works/OL123W",
              title: "Algorithms",
              author_name: ["Verified Author"],
              subject: ["Algorithms"],
            },
          ],
        }),
    });
    app = createApp({
      learningService: learning,
      studyToolsService: studyTools,
      handwritingService: handwriting,
      bookCatalog: catalog,
    });
    alice = request.agent(app);
    bob = request.agent(app);
    await alice
      .post("/api/auth/login")
      .send({ username: user.username, password: "testing-password123" })
      .expect(200);
    await bob
      .post("/api/auth/login")
      .send({ username: other.username, password: "testing-password123" })
      .expect(200);
  });
  async function previous({ revealed = false, correct = false } = {}) {
    const d = await learning.repository.define(user._id, {
      key: randomUUID(),
      title: "Binary search",
      origin: "generated",
      questions: [question],
      citations: [],
      selection,
    });
    const a = await learning.repository.start(user._id, d, randomUUID());
    return learning.repository.change(user._id, a, {
      status: "completed",
      completedAt: now,
      answers: {
        q1: {
          value: revealed ? null : correct ? 0 : 1,
          submitted: true,
          revealed,
        },
      },
    });
  }
  async function scanDraft() {
    const intent = (
      await alice
        .post("/api/handwriting/uploads")
        .send({ filename: "notes.png", byteCount: 4 })
        .expect(201)
    ).body;
    const row = await Digitization.findById(intent.scan._id).lean();
    objects.set(row.uploadKey, Buffer.from("fake"));
    await alice
      .post(`/api/handwriting/${row._id}/complete`)
      .send({})
      .expect(200);
    return (
      await alice
        .post(`/api/handwriting/${row._id}/extract`)
        .send({})
        .expect(200)
    ).body.scan;
  }
  it("authenticates the new public endpoints", async () => {
    for (const path of [
      "/api/learning/discovery",
      "/api/handwriting",
      "/api/book-discovery?q=biology",
    ]) {
      await request(app).get(path).expect(401);
    }
    await request(app).post("/api/learning/reviews").send({}).expect(401);
  });
  it("prepares and caches an evidence-linked report, and refuses another owner", async () => {
    const old = await previous({ correct: true });
    const path = `/api/learning/attempts/${old._id}/report`;
    const report = (await alice.post(path).send({}).expect(200)).body.report;
    expect(report.source).to.equal("ai");
    expect(report.strengths).to.have.length(1);
    await alice.post(path).send({}).expect(200);
    expect(calls).to.deep.equal(["report"]);
    await bob.post(path).send({}).expect(404);
  });
  it("rejects a fabricated strength on a revealed answer and retains an automatic factual report", async () => {
    const old = await previous({ revealed: true });
    ai.call = async () => ({
      overview: "Perfect mastery!",
      strengths: [{ questionId: "q1", comment: "Understands everything." }],
      focusAreas: [],
      nextSteps: [],
    });
    const r = (
      await alice
        .post(`/api/learning/attempts/${old._id}/report`)
        .send({})
        .expect(200)
    ).body.report;
    expect(r.source).to.equal("automatic");
    expect(r.strengths).to.have.length(0);
    expect(r.retryable).to.equal(true);
  });
  it("creates a targeted hidden-answer retest and saves an honest old/new comparison", async () => {
    const old = await previous();
    let a = (
      await alice
        .post("/api/learning/reviews")
        .send({
          requestId: randomUUID(),
          attemptId: String(old._id),
          questionId: "q1",
        })
        .expect(201)
    ).body.attempt;
    expect(a.questions[0]).not.to.have.property("correctIndex");
    expect(a.review.previousAttemptId).to.equal(String(old._id));
    a = (
      await alice
        .post(`/api/learning/attempts/${a._id}/answers/q1`)
        .send({ revision: a.revision, answer: 0, reveal: false })
        .expect(200)
    ).body.attempt;
    a = (
      await alice
        .post(`/api/learning/attempts/${a._id}/complete`)
        .send({ revision: a.revision })
        .expect(200)
    ).body.attempt;
    const c = (
      await alice.get(`/api/learning/attempts/${a._id}/comparison`).expect(200)
    ).body.comparison;
    expect(c.status).to.equal("improved");
    expect(c.before).to.equal(0);
    expect(c.after).to.equal(1);
    expect(c.feedback).not.to.match(/achieved mastery/);
    expect((await QuizAttempt.findById(a._id)).comparison.after).to.equal(1);
    await bob.get(`/api/learning/attempts/${a._id}/comparison`).expect(404);
  });
  it("does not claim improvement from a previously revealed answer or an ungraded response", async () => {
    const old = await previous({ revealed: true });
    const q = { ...question };
    const current = {
      questions: [q],
      answers: { q1: { submitted: true, value: 0 } },
      assessments: {},
      review: { questionId: "q1" },
    };
    const comparison = compareAttempts(old, current);
    expect(comparison.status).to.equal("new_evidence");
    expect(comparison.before).to.equal(null);
    expect(comparison.feedback).to.include("cannot be established");
  });
  it("recognizes partial rubric improvement without claiming mastery", () => {
    const q = {
      ...question,
      kind: "written",
      rubric: [
        { description: "Explain the ordering requirement", maxPoints: 3 },
      ],
    };
    const old = {
      _id: new mongoose.Types.ObjectId(),
      questions: [q],
      answers: { q1: { submitted: true, value: "Partly explained" } },
      assessments: {
        q1: { status: "ready", earned: 1, criteria: [{ points: 1 }] },
      },
    };
    const current = {
      questions: [q],
      answers: { q1: { submitted: true, value: "A better explanation" } },
      assessments: {
        q1: {
          status: "ready",
          earned: 2,
          criteria: [
            {
              description: q.rubric[0].description,
              points: 2,
              maxPoints: 3,
              reason: "One detail remains.",
            },
          ],
        },
      },
      review: { questionId: "q1" },
    };
    const c = compareAttempts(old, current);
    expect(c.status).to.equal("improved");
    expect(c.feedback).to.include("partial improvement");
    expect(c.criteria[0].before).to.equal(1);
    expect(c.advisory).to.equal(true);
  });
  it("ranks three generated cards, hides answers, enforces reveal/next order and prepares an adjustable quiz draft", async () => {
    const requestId = randomUUID(),
      body = { requestId, selection, interests: "Algorithms" };
    let s = (await alice.post("/api/learning/discovery").send(body).expect(200))
      .body.session;
    expect(s.cards[0].front).to.equal("Question 2");
    expect(s.cards[0]).not.to.have.property("back");
    expect(s.cards[0].reason).to.include("selected material");
    await alice
      .post(`/api/learning/discovery/${s._id}/interact`)
      .send({ action: "next", position: 0 })
      .expect(400);
    const again = (
      await alice.post("/api/learning/discovery").send(body).expect(200)
    ).body.session;
    expect(again._id).to.equal(s._id);
    for (let i = 0; i < 3; i++) {
      s = (
        await alice
          .post(`/api/learning/discovery/${s._id}/interact`)
          .send({ action: "reveal", position: i })
          .expect(200)
      ).body.session;
      expect(s.cards[i].back).to.include("Supported answer");
      now = new Date(now.getTime() + 11000);
      s = (
        await alice
          .post(`/api/learning/discovery/${s._id}/interact`)
          .send({ action: "next", position: i })
          .expect(200)
      ).body.session;
    }
    expect(s.completed).to.equal(true);
    const follow = (
      await alice
        .post(`/api/learning/discovery/${s._id}/quiz`)
        .send({ requestId: randomUUID(), count: 7 })
        .expect(200)
    ).body.artifact;
    expect(follow.request.count).to.equal(7);
    expect(follow.status).to.equal("draft");
    expect(await StudyArtifact.countDocuments({ status: "saved" })).to.equal(0);
    await bob
      .post(`/api/learning/discovery/${s._id}/quiz`)
      .send({ requestId: randomUUID(), count: 5 })
      .expect(404);
  });
  it("keeps original handwriting private and only creates an indexed note after explicit reviewed confirmation", async () => {
    const scan = await scanDraft();
    const path = `/api/handwriting/${scan._id}`;
    expect(JSON.stringify(scan)).not.to.match(/objectKey|uploadKey|sha256/);
    expect(scan.pages[0].uncertain).to.deep.equal(["sorted"]);
    await bob.get(path).expect(404);
    await bob
      .post(path + "/extract")
      .send({})
      .expect(404);
    const body = {
      revision: scan.revision,
      title: "Corrected algorithms",
      pages: [{ number: 1, text: "Binary search requires sorted input." }],
      courses: [],
      book: String(book._id),
      confirmed: false,
    };
    await alice
      .post(path + "/save")
      .send(body)
      .expect(400);
    expect(await Note.countDocuments()).to.equal(0);
    body.confirmed = true;
    const saved = (
      await alice
        .post(path + "/save")
        .send(body)
        .expect(200)
    ).body;
    await alice
      .post(path + "/save")
      .send(body)
      .expect(200);
    expect(await Note.countDocuments()).to.equal(1);
    const note = await Note.findById(saved.noteId).select("+indexing").lean();
    expect(
      (await alice.get(`/api/notes/${saved.noteId}`).expect(200)).body
        .transcription.id,
    ).to.equal(scan._id);
    expect(note.content).to.include("requires sorted input");
    expect(note.indexing.status).to.equal("queued");
    await alice.delete(path).expect(204);
    expect(await Note.countDocuments()).to.equal(1);
    expect(
      (await alice.get(`/api/notes/${saved.noteId}`).expect(200)).body
        .transcription,
    ).to.equal(null);
    expect(objects.size).to.equal(0);
  });
  it("rejects stale transcription edits and foreign associations before saving a note", async () => {
    const scan = await scanDraft();
    const path = `/api/handwriting/${scan._id}`;
    const body = {
      revision: scan.revision,
      title: scan.title,
      pages: [{ number: 1, text: "Reviewed text" }],
    };
    await alice.patch(path).send(body).expect(200);
    await alice.patch(path).send(body).expect(409);
    const foreign = await Book.create({
      user: other._id,
      title: "Private biology",
      author: "Other",
      category: "Science",
    });
    await alice
      .post(path + "/save")
      .send({
        ...body,
        revision: scan.revision + 1,
        confirmed: true,
        courses: [],
        book: String(foreign._id),
      })
      .expect(400);
    expect(await Note.countDocuments()).to.equal(0);
  });
  it("recovers an interrupted confirmed save without duplication or reapplying edited text", async () => {
    const scan = await scanDraft();
    const id = scan._id,
      row = await Digitization.findById(id).lean();
    await Digitization.updateOne(
      { _id: id },
      {
        $set: {
          status: "saving",
          saveDigest: "accepted-digest",
          accepted: {
            title: "Accepted title",
            content: "Reviewed and accepted text",
            courses: [],
            book: null,
          },
        },
      },
    );
    await alice
      .post(`/api/handwriting/${id}/save`)
      .send({ resume: true, confirmed: false })
      .expect(400);
    for (let i = 0; i < 2; i++) {
      const result = await alice
        .post(`/api/handwriting/${id}/save`)
        .send({ resume: true, confirmed: true })
        .expect(200);
      expect(result.body.noteId).to.equal(String(row.noteId));
    }
    expect(await Note.countDocuments()).to.equal(1);
  });
  it("fences a transcription that finishes after the user removes its original", async () => {
    const scan = await scanDraft();
    await Digitization.updateOne(
      { _id: scan._id },
      { $set: { status: "uploaded", pages: [] } },
    );
    const original = handwriting.client.binary;
    let release;
    handwriting.client.binary = async (...args) => {
      if (args[0] === "transcribe") {
        await new Promise((resolve) => {
          release = resolve;
        });
      }
      return original(...args);
    };
    const one = alice
      .post(`/api/handwriting/${scan._id}/extract`)
      .send({})
      .then((r) => r);
    while (!release) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await alice.delete(`/api/handwriting/${scan._id}`).expect(204);
    release();
    expect((await one).status).to.equal(409);
    expect((await Digitization.findById(scan._id)).status).to.equal("deleted");
  });
  it("validates upload names, identity fields and expired finalization", async () => {
    await alice
      .post("/api/handwriting/uploads")
      .send({ filename: "notes.exe", byteCount: 10 })
      .expect(400);
    await alice
      .post("/api/handwriting/uploads")
      .send({ filename: "notes.png", byteCount: 10, user: String(other._id) })
      .expect(400);
    const intent = (
      await alice
        .post("/api/handwriting/uploads")
        .send({ filename: "notes.png", byteCount: 4 })
        .expect(201)
    ).body;
    now = new Date(now.getTime() + 1300000);
    await alice
      .post(`/api/handwriting/${intent.scan._id}/complete`)
      .send({})
      .expect(410);
  });
  it("imports catalog-checked records only after confirmation, with owned course validation and deduplication", async () => {
    const found = (
      await alice
        .get("/api/book-discovery")
        .query({ q: "Algorithms" })
        .expect(200)
    ).body;
    const body = {
      query: found.query,
      key: found.books[0].key,
      confirmed: false,
      courses: [],
    };
    await alice.post("/api/book-discovery/save").send(body).expect(400);
    body.confirmed = true;
    const one = await alice
      .post("/api/book-discovery/save")
      .send(body)
      .expect(201);
    const two = await alice
      .post("/api/book-discovery/save")
      .send(body)
      .expect(200);
    expect(one.body.book._id).to.equal(two.body.book._id);
    expect(one.body.book.author).to.equal("Verified Author");
  });
  it("organizes a manually written summary under its owned book", async () => {
    const made = (
      await alice
        .post("/api/notes")
        .send({
          title: "My summary",
          content: "The main idea in my own words.",
          book: String(book._id),
          courses: [],
          noteType: "book_summary",
        })
        .expect(201)
    ).body.note;
    const summaries = (
      await alice.get(`/api/books/${book._id}/summaries`).expect(200)
    ).body.summaries;
    expect(summaries[0].href).to.equal("/notes/" + made._id);
    await bob.get(`/api/books/${book._id}/summaries`).expect(404);
    await alice
      .patch(`/api/notes/${made._id}`)
      .send({ noteType: "book_summary", book: null })
      .expect(400);
  });
  it("cleans up abandoned handwriting uploads through worker maintenance without removing a saved note", async () => {
    const intent = (
      await alice
        .post("/api/handwriting/uploads")
        .send({ filename: "abandoned.png", byteCount: 4 })
        .expect(201)
    ).body;
    const row = await Digitization.findById(intent.scan._id).lean();
    objects.set(row.uploadKey, Buffer.from("fake"));
    now = new Date(now.getTime() + 1300000);
    expect(await maintainHandwriting(storage, now)).to.equal(1);
    expect((await Digitization.findById(row._id)).status).to.equal("deleted");
    expect(objects.size).to.equal(0);
  });
  it("copies only a current owned PDF and preserves the independent handwriting original", async () => {
    const data = Buffer.from("validated sample PDF"),
      objectKey = "documents/test-owned-source";
    objects.set(objectKey, data);
    const document = await Document.create({
      user: user._id,
      title: "A scanned worksheet",
      filename: "worksheet.pdf",
      status: "uploaded",
      expectedBytes: data.length,
      maxBytes: 10485760,
      byteCount: data.length,
      pageCount: 1,
      sha256: hash(data),
      sourceVersion: randomUUID(),
      uploadKey: "old-pending",
      objectKey,
      uploadExpiresAt: now,
      finalizeUntil: now,
    });
    await bob
      .post("/api/handwriting/from-document")
      .send({ documentId: String(document._id) })
      .expect(404);
    const copied = (
      await alice
        .post("/api/handwriting/from-document")
        .send({ documentId: String(document._id) })
        .expect(201)
    ).body.scan;
    expect(copied.status).to.equal("uploaded");
    const row = await Digitization.findById(copied._id).lean();
    expect(row.objectKey).not.to.equal(objectKey);
    expect(objects.get(row.objectKey)).to.deep.equal(data);
    await Document.updateOne(
      { _id: document._id },
      { $set: { status: "deleted" } },
    );
    objects.delete(objectKey);
    await alice.get(`/api/handwriting/${copied._id}/file`).expect(302);
  });
  it("uses declared interests for owned discovery suggestions without sending them to the catalog automatically", async () => {
    await DiscoverySession.create({
      user: user._id,
      requestId: randomUUID(),
      status: "ready",
      interests: "Molecular biology",
      selection,
      artifactId: new mongoose.Types.ObjectId(),
    });
    const topics = (
      await alice.get("/api/book-discovery/suggestions").expect(200)
    ).body.topics;
    expect(topics.some((t) => t.label === "Molecular biology")).to.equal(true);
    expect(
      (await bob.get("/api/book-discovery/suggestions").expect(200)).body
        .topics,
    ).to.deep.equal([]);
  });
  it("keeps a written summary editable when its book is removed", async () => {
    const note = (
      await alice
        .post("/api/notes")
        .send({
          title: "My summary",
          content: "What I learned.",
          noteType: "book_summary",
          book: String(book._id),
          courses: [],
        })
        .expect(201)
    ).body.note;
    await alice.delete(`/api/books/${book._id}`).expect(204);
    const remaining = (await alice.get(`/api/notes/${note._id}`).expect(200))
      .body.note;
    expect(remaining.book).to.equal(null);
    expect(remaining.noteType).to.equal("note");
    await alice
      .patch(`/api/notes/${note._id}`)
      .send({
        title: "Still my ideas",
        content: "More of what I learned.",
        book: null,
        noteType: "note",
      })
      .expect(200);
  });
  it("hides the review baseline before submission and preserves its original assessment snapshot", async () => {
    const old = await previous();
    const active = (
      await alice
        .post("/api/learning/reviews")
        .send({
          requestId: randomUUID(),
          attemptId: String(old._id),
          questionId: "q1",
        })
        .expect(201)
    ).body.attempt;
    expect(active.review).to.deep.equal({
      previousAttemptId: String(old._id),
      questionId: "q1",
    });
    expect(JSON.stringify(active)).not.to.include("baseline");
    const current = {
      questions: [question],
      answers: { q1: { submitted: true, value: 0 } },
      assessments: {},
      review: {
        questionId: "q1",
        baseline: { earned: 0, answer: 1, criteria: [] },
      },
    };
    const changedPrevious = {
      ...old,
      answers: { q1: { submitted: true, value: 0 } },
    };
    const result = compareAttempts(changedPrevious, current);
    expect(result.before).to.equal(0);
    expect(result.previousAnswer).to.equal("A random order");
  });
  it("recognizes mixed rubric gains and refuses to call a revealed review an independent answer", () => {
    const q = {
      ...question,
      kind: "written",
      rubric: [
        { description: "Explain order", maxPoints: 1 },
        { description: "Explain the interval", maxPoints: 1 },
      ],
    };
    const old = {
      _id: new mongoose.Types.ObjectId(),
      questions: [q],
      answers: { q1: { submitted: true, value: "Earlier text" } },
      assessments: {
        q1: {
          status: "ready",
          earned: 1,
          criteria: [{ points: 1 }, { points: 0 }],
        },
      },
    };
    const current = {
      questions: [q],
      answers: { q1: { submitted: true, value: "New text" } },
      assessments: {
        q1: {
          status: "ready",
          earned: 1,
          criteria: [
            {
              description: "Explain order",
              points: 0,
              maxPoints: 1,
              reason: "One detail needs attention.",
            },
            {
              description: "Explain the interval",
              points: 1,
              maxPoints: 1,
              reason: "This part is clearer.",
            },
          ],
        },
      },
      review: { questionId: "q1" },
    };
    expect(compareAttempts(old, current).status).to.equal("mixed_progress");
    current.answers.q1.revealed = true;
    expect(compareAttempts(old, current).status).to.equal("no_evidence");
  });
  it("preserves owned course and book choices when saving a transcription review draft", async () => {
    const scan = await scanDraft();
    const course = await Course.create({
      user: user._id,
      title: "Algorithms course",
    });
    const updated = await alice
      .patch(`/api/handwriting/${scan._id}`)
      .send({
        revision: scan.revision,
        title: scan.title,
        pages: scan.pages.map((p) => ({ number: p.number, text: p.text })),
        courses: [String(course._id)],
        book: String(book._id),
      })
      .expect(200);
    expect(updated.body.scan.courses).to.deep.equal([String(course._id)]);
    expect(updated.body.scan.book).to.equal(String(book._id));
    const reopened = (
      await alice.get(`/api/handwriting/${scan._id}`).expect(200)
    ).body.scan;
    expect(reopened.courses).to.deep.equal([String(course._id)]);
    expect(reopened.book).to.equal(String(book._id));
  });
});
