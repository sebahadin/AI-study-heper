import { expect } from "chai";
import request from "supertest";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.mjs";
import {
  User,
  Course,
  Book,
  Note,
  Document,
  StudyArtifact,
} from "../../src/db.mjs";
import { QuizAttempt } from "../../src/learning/models.mjs";
import { LearningService } from "../../src/learning/service.mjs";
import { LearningRepository } from "../../src/learning/repository.mjs";
import { StudyActivity } from "../../src/learning/activity.mjs";
import { DiscoverySession } from "../../src/learning/enrichment.mjs";
import {
  DISCOVERY_COOLDOWN_MS,
  DISCOVERY_RETRY_MS,
  DISCOVERY_MAX_SETS_PER_DAY,
} from "../../src/learning/discovery-policy.mjs";
const integration = process.env.TEST_DSN ? describe : describe.skip;
integration("Automatic activity-driven suggestions", () => {
  let app,
    alice,
    bob,
    user,
    other,
    now,
    learning,
    note,
    book,
    course,
    generated,
    inputs,
    ready,
    fail,
    hold;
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
        Course,
        Book,
        Note,
        Document,
        StudyArtifact,
        StudyActivity,
        DiscoverySession,
        QuizAttempt,
      ].map((m) => m.deleteMany({})),
    );
    await Promise.all(
      [StudyActivity, DiscoverySession].map((m) => m.createIndexes()),
    );
    now = new Date();
    generated = 0;
    inputs = [];
    ready = true;
    fail = false;
    hold = null;
    const password = await bcrypt.hash("activity-test-password", 4);
    [user, other] = await User.create([
      {
        username: "activity-user",
        email: "activity-user@example.test",
        password,
      },
      {
        username: "activity-other",
        email: "activity-other@example.test",
        password,
      },
    ]);
    course = await Course.create({ user: user._id, title: "Biology" });
    book = await Book.create({
      user: user._id,
      title: "Cell Biology",
      author: "Example",
      category: "Biology",
      courses: [course._id],
    });
    note = await Note.create({
      user: user._id,
      title: "Cell membranes",
      content: "Membranes separate a cell from its surroundings.",
      book: book._id,
      courses: [course._id],
    });
    const chat = {
      repository: { async quota() {} },
      dailyTurns: 50,
      globalTurns: 200,
    };
    learning = new LearningService({
      repository: new LearningRepository({ clock: () => now }),
      chat,
      client: {
        async call(_action, body) {
          return {
            cards: [0, 1, 2].map((cardIndex) => ({
              cardIndex,
              topic: "Cell biology",
              reason: `Related to ${body.context.recentActivity[0]?.title || "your recent materials"}.`,
              relevance: 90 - cardIndex,
            })),
          };
        },
      },
    });
    const studyTools = {
      search: {
        resolver: {
          async resolve() {
            return {
              sources: ready
                ? [{ source_type: "note", source_id: String(note._id) }]
                : [],
            };
          },
        },
      },
      async create(owner, body, internal = {}) {
        inputs.push({ ...body, ...internal });
        return StudyArtifact.create({
          user: owner,
          requestId: body.requestId,
          kind: body.kind,
          request: { ...body, ...internal },
        });
      },
      async prepare(owner, id) {
        return {
          row: await StudyArtifact.findOne({ _id: id, user: owner }).lean(),
        };
      },
      async *generate(owner, { row }) {
        generated++;
        if (hold) {
          await hold();
        }
        if (fail) {
          throw new Error("provider unavailable");
        }
        const draft = {
          title: "Recent biology ideas",
          cards: [0, 1, 2].map((i) => ({
            front: `Set ${generated}: What is membrane concept ${i}?`,
            back: "A supported explanation.",
            explanation: "From your current note.",
            citationNumbers: [1],
          })),
          citations: [],
        };
        const artifact = await StudyArtifact.findOneAndUpdate(
          { _id: row._id, user: owner },
          { $set: { status: "draft", draft } },
          { new: true },
        ).lean();
        yield { type: "done", artifact };
      },
      async owned(owner, id) {
        return StudyArtifact.findOne({ _id: id, user: owner }).lean();
      },
      async canonical() {
        return [];
      },
    };
    app = createApp({
      learningService: learning,
      studyToolsService: studyTools,
    });
    alice = request.agent(app);
    bob = request.agent(app);
    await alice
      .post("/api/auth/login")
      .send({ username: user.username, password: "activity-test-password" })
      .expect(200);
    await bob
      .post("/api/auth/login")
      .send({ username: other.username, password: "activity-test-password" })
      .expect(200);
  });
  const visit = async (kind, id) =>
    alice
      .post("/api/learning/activity")
      .send({ kind, id: String(id), action: "viewed" })
      .expect(200);
  const refresh = async () =>
    (await alice.post("/api/learning/discovery/refresh").send({}).expect(200))
      .body;
  async function finish(session) {
    for (let i = 0; i < 3; i++) {
      await alice
        .post(`/api/learning/discovery/${session._id}/interact`)
        .send({ action: "reveal", position: i })
        .expect(200);
      session = (
        await alice
          .post(`/api/learning/discovery/${session._id}/interact`)
          .send({ action: "next", position: i })
          .expect(200)
      ).body.session;
    }
    return session;
  }
  it("waits for actual activity and never asks for an interest or subject", async () => {
    expect((await refresh()).refresh.status).to.equal("waiting_for_activity");
    expect(generated).to.equal(0);
    await visit("note", note._id);
    const result = await refresh();
    expect(result.session.cards).to.have.length(3);
    expect(generated).to.equal(1);
    expect(inputs[0].activity[0]).to.include({
      kind: "note",
      action: "viewed",
      title: "Cell membranes",
    });
    expect(inputs[0].selection.notes).to.deep.equal([String(note._id)]);
    expect(inputs[0].interests).to.equal(undefined);
    expect(inputs[0].instruction).to.include(
      "Never ask the student to choose a subject",
    );
    const ranked = await learning.context(user._id);
    expect(ranked.recentActivity[0].resourceId).to.equal(`note:${note._id}`);
  });
  it("keeps an unfinished set even after more activity and the cooldown", async () => {
    await visit("note", note._id);
    const first = (await refresh()).session;
    now = new Date(now.getTime() + DISCOVERY_COOLDOWN_MS + 1);
    await visit("course", course._id);
    await visit("book", book._id);
    const next = await refresh();
    expect(next.session._id).to.equal(first._id);
    expect(generated).to.equal(1);
  });
  it("requires both elapsed time and three new interactions after completion, then passes them and previous questions to the LLM", async () => {
    await visit("note", note._id);
    const first = (await refresh()).session;
    await finish(first);
    expect((await refresh()).refresh.status).to.equal("cooldown");
    await visit("course", course._id);
    await visit("book", book._id);
    now = new Date(now.getTime() + DISCOVERY_COOLDOWN_MS + 1);
    expect((await refresh()).refresh.status).to.equal("waiting_for_activity");
    expect(generated).to.equal(1);
    const another = await Note.create({
      user: user._id,
      title: "Cell respiration",
      content: "Cells release energy from nutrients.",
      courses: [course._id],
    });
    await visit("note", another._id);
    const second = await refresh();
    expect(second.session._id).not.to.equal(first._id);
    expect(generated).to.equal(2);
    expect(inputs[1].activity.map((a) => a.title)).to.include(
      "Cell respiration",
    );
    expect(inputs[1].previousQuestions).to.have.length(3);
    expect(inputs[1].selection.notes).to.include(String(another._id));
  });
  it("deduplicates repeat views and does not count card reveals as new material activity", async () => {
    expect((await visit("note", note._id)).body.recorded).to.equal(true);
    expect((await visit("note", note._id)).body.recorded).to.equal(false);
    const first = (await refresh()).session;
    await finish(first);
    expect(await StudyActivity.countDocuments({ user: user._id })).to.equal(1);
  });
  it("records successful saves automatically without storing note text or answers", async () => {
    const saved = (
      await alice
        .post("/api/notes")
        .send({
          title: "Protein folding",
          content: "PRIVATE_BODY_NOT_ACTIVITY",
          book: String(book._id),
          courses: [],
        })
        .expect(201)
    ).body.note;
    for (
      let i = 0;
      i < 30 &&
      !(await StudyActivity.exists({ user: user._id, resource: saved._id }));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const stored = await StudyActivity.findOne({
      user: user._id,
      resource: saved._id,
    }).lean();
    expect(stored.action).to.equal("created");
    expect(JSON.stringify(stored)).not.to.include("PRIVATE_BODY_NOT_ACTIVITY");
  });
  it("rejects forged activity, private resource references and prototype names", async () => {
    await request(app).post("/api/learning/activity").send({}).expect(401);
    await bob
      .post("/api/learning/activity")
      .send({ kind: "note", id: String(note._id), action: "viewed" })
      .expect(404);
    for (const body of [
      { kind: "note", id: String(note._id), action: "created" },
      { kind: "collection", area: "__proto__", action: "browsed" },
      { kind: "constructor", id: String(note._id), action: "viewed" },
      {
        kind: "note",
        id: String(note._id),
        action: "viewed",
        user: String(other._id),
      },
    ]) {
      await alice.post("/api/learning/activity").send(body).expect(400);
    }
    await alice
      .post("/api/learning/discovery/refresh")
      .send({ interests: "A subject" })
      .expect(400);
    expect(
      (await bob.get("/api/learning/discovery").expect(200)).body.session,
    ).to.equal(null);
  });
  it("waits for index readiness without paying for unsupported questions", async () => {
    await visit("note", note._id);
    ready = false;
    expect((await refresh()).refresh.status).to.equal("waiting_for_materials");
    expect(generated).to.equal(0);
    ready = true;
    expect((await refresh()).session.cards).to.have.length(3);
  });
  it("serializes requests from multiple tabs", async () => {
    await visit("note", note._id);
    let release;
    hold = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const first = alice
      .post("/api/learning/discovery/refresh")
      .send({})
      .then((r) => r);
    for (let i = 0; i < 100 && !release; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(release).to.be.a("function");
    const second = await refresh();
    expect(second.refresh.status).to.equal("generating");
    expect(generated).to.equal(1);
    release();
    expect((await first).status).to.equal(200);
    expect(
      await DiscoverySession.countDocuments({
        user: user._id,
        status: "ready",
      }),
    ).to.equal(1);
  });
  it("backs off after provider failure and does not silently retry paid generation for the same activity", async () => {
    await visit("note", note._id);
    fail = true;
    expect((await refresh()).refresh.status).to.equal("retry_later");
    const count = generated;
    now = new Date(now.getTime() + DISCOVERY_RETRY_MS + 1);
    await refresh();
    expect(generated).to.equal(count);
    fail = false;
    const result = (
      await alice
        .post("/api/learning/discovery/refresh")
        .send({ retry: true })
        .expect(200)
    ).body;
    expect(result.session.cards).to.have.length(3);
  });
  it("caps automatic generation per day and ignores deleted material in activity history", async () => {
    await visit("note", note._id);
    await Note.updateOne({ _id: note._id }, { $set: { deletedAt: now } });
    expect((await refresh()).refresh.status).to.equal("waiting_for_activity");
    await visit("course", course._id);
    await DiscoverySession.insertMany(
      Array.from({ length: DISCOVERY_MAX_SETS_PER_DAY }, () => ({
        user: user._id,
        requestId: randomUUID(),
        automatic: true,
        status: "failed",
      })),
    );
    expect((await refresh()).refresh.status).to.equal("daily_limit");
    expect(generated).to.equal(0);
  });
});
