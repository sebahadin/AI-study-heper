import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { QuizAttempt } from "./models.mjs";
import {
  exact,
  invalid,
  possible,
  summarize,
  ASSESSMENT_LEASE_MS,
  publicAttempt,
} from "./policy.mjs";
import { ChatError, uuid } from "../chat/policy.mjs";
import { parseSelection, objectId } from "../retrieval/scope.mjs";

const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const DISCOVERY_CARD_COUNT = 3;
const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, required: true },
    requestId: String,
    selection: mongoose.Schema.Types.Mixed,
    interests: String,
    automatic: { type: Boolean, default: false },
    errorCode: String,
    activityCursor: mongoose.Schema.Types.ObjectId,
    completionCursor: mongoose.Schema.Types.ObjectId,
    completedAt: Date,
    status: String,
    leaseUntil: Date,
    artifactId: mongoose.Schema.Types.ObjectId,
    attemptId: mongoose.Schema.Types.ObjectId,
    cards: [mongoose.Schema.Types.Mixed],
    position: { type: Number, default: 0 },
    revealed: { type: [Number], default: [] },
    completed: { type: Boolean, default: false },
    suggestedCount: { type: Number, default: 5 },
    quizId: mongoose.Schema.Types.ObjectId,
    quizRun: { type: mongoose.Schema.Types.Mixed, default: null },
    openedAt: Date,
    revealTimes: { type: [Date], default: [] },
    error: String,
  },
  { timestamps: true },
);
sessionSchema.index({ user: 1, requestId: 1 }, { unique: true });
sessionSchema.index({ user: 1, createdAt: -1, _id: -1 });
sessionSchema.index({ user: 1, automatic: 1, createdAt: -1 });
sessionSchema.index(
  { user: 1 },
  { unique: true, partialFilterExpression: { status: "generating" } },
);
export const DiscoverySession = mongoose.model(
  "DiscoverySession",
  sessionSchema,
);
const text = (v, max) => typeof v === "string" && !!v.trim() && v.length <= max;
const score = (row, q) => {
  const a = row.answers?.[q.id];
  return !a?.submitted || a.revealed
    ? null
    : q.kind === "choice"
      ? Number(a.value === q.correctIndex)
      : row.assessments?.[q.id]?.status === "ready"
        ? row.assessments[q.id].earned
        : null;
};
const reportHash = (row) => hash([row.answers, row.assessments]);

export function compareAttempts(previous, current) {
  const q = current.questions[0],
    old = previous.questions.find((q) => q.id === current.review.questionId);
  const baseline = current.review.baseline;
  const before = baseline ? baseline.earned : score(previous, old),
    after = score(current, q),
    max = possible(q);
  const independent =
    current.answers?.[q.id]?.submitted && !current.answers[q.id].revealed;
  const criteria =
    q.kind === "choice"
      ? []
      : (current.assessments[q.id]?.criteria || []).map((c, i) => ({
          description: c.description,
          before: baseline
            ? (baseline.criteria?.[i]?.points ?? null)
            : (previous.assessments?.[old.id]?.criteria?.[i]?.points ?? null),
          after: c.points,
          possible: c.maxPoints,
          reason: c.reason,
        }));
  const improvedCriteria = criteria.filter(
    (c) => c.before !== null && c.after !== null && c.after > c.before,
  );
  const status = !independent
    ? "no_evidence"
    : after === null
      ? "pending"
      : before === null
        ? "new_evidence"
        : after > before
          ? "improved"
          : improvedCriteria.length
            ? "mixed_progress"
            : after === before && after === max
              ? "maintained"
              : "keep_practicing";
  const feedback =
    status === "no_evidence"
      ? "The reference was revealed or this question was skipped. There is no new independent answer to compare. Try another attempt without revealing the reference."
      : status === "pending"
        ? "Submit an independent answer and finish its assessment before comparing."
        : before === null
          ? "You now have an independently scored answer. The earlier answer was skipped, revealed, or unassessed, so a score improvement cannot be established."
          : status === "mixed_progress"
            ? `You earned more points on ${improvedCriteria.length} ${improvedCriteria.length === 1 ? "criterion" : "criteria"}, even though the overall score did not increase. Keep those gains and revisit the details that lost points.`
            : after > before
              ? `You earned ${after - before} more ${after - before === 1 ? "point" : "points"} on this question. ${after < max ? "This is partial improvement; the remaining criteria still need practice." : "You answered this question correctly on this attempt. Keep testing the idea in different contexts."}`
              : after === max
                ? "You answered this question correctly again. Two answers are useful evidence, but do not establish mastery."
                : after < before
                  ? "This answer earned fewer points than the earlier attempt. Use the explanation to identify one detail to practice next."
                  : "Your score on this question is unchanged. Revisit the explanation and try describing the idea another way.";
  return {
    previousAttemptId: String(previous._id),
    questionId: old.id,
    topic: old.prompt,
    previousAnswer:
      old.kind === "choice"
        ? (old.options[
            baseline ? baseline.answer : previous.answers?.[old.id]?.value
          ] ?? null)
        : baseline
          ? baseline.answer
          : (previous.answers?.[old.id]?.value ?? null),
    currentAnswer:
      q.kind === "choice"
        ? (q.options[current.answers?.[q.id]?.value] ?? null)
        : (current.answers?.[q.id]?.value ?? null),
    before,
    after,
    possible: max,
    status,
    feedback,
    criteria,
    advisory: q.kind !== "choice",
  };
}

export class LearningEnrichment {
  constructor({ learning, studyTools }) {
    Object.assign(this, { learning, studyTools });
  }
  async quota(user) {
    const c = this.learning.chat;
    await c.repository.quota(user, c.dailyTurns, c.globalTurns);
  }
  async report(user, id, refresh = false) {
    const row = await this.learning.repository.owned(user, id);
    if (row.status !== "completed") {
      invalid("Finish this attempt before preparing its report.");
    }
    const inputHash = reportHash(row);
    const context = await this.learning.context(
      user,
      row.selection || { library: true },
    );
    if (
      !refresh &&
      row.report?.inputHash === inputHash &&
      row.report.status === "ready"
    ) {
      const allowed = new Set(context.resources.map((r) => r.id));
      return {
        ...row.report,
        recommendations: row.report.recommendations.filter((r) =>
          allowed.has(r.id),
        ),
      };
    }
    const summary = summarize(row);
    const scored = row.questions.filter((q) => score(row, q) !== null),
      strengths = scored
        .filter((q) => score(row, q) > 0)
        .slice(0, 5)
        .map((q) => ({
          questionId: q.id,
          comment: `${q.prompt.slice(0, 180)} · ${score(row, q)}/${possible(q)}${q.kind === "choice" ? " automatically scored" : " in advisory AI assessment"}.`,
        }));
    const fallback = {
      overview: `${summary.submitted} of ${summary.total} answers submitted. ${summary.choice.correct}/${summary.choice.answered} independent choice answers correct. ${summary.ai.pending ? `${summary.ai.pending} written/code answers await assessment.` : "Review the scored answers below for specific evidence."}`,
      strengths,
      focusAreas: summary.misses
        .slice(0, 5)
        .map((m) => ({ questionId: m.questionId, comment: m.reason })),
      nextSteps: summary.misses.length
        ? [
            "Review one explanation, then try that question again without revealing its answer.",
          ]
        : [
            "Try a new question on the same ideas to check your understanding in a different context.",
          ],
    };
    let result = fallback,
      source = "automatic",
      retryable = true;
    const leaseId = randomUUID(),
      now = this.learning.repository.clock();
    const claimed = await QuizAttempt.findOneAndUpdate(
      {
        _id: id,
        user,
        $or: [{ reportRun: null }, { "reportRun.leaseUntil": { $lte: now } }],
      },
      {
        $set: {
          reportRun: {
            id: leaseId,
            leaseUntil: new Date(now.getTime() + ASSESSMENT_LEASE_MS),
          },
        },
      },
    ).lean();
    if (!claimed) {
      return {
        ...fallback,
        status: "processing",
        source,
        recommendations: context.resources.slice(0, 3),
        inputHash,
        retryable: true,
      };
    }
    try {
      await this.quota(user);
      const raw = await this.learning.client.call("report", {
        context,
        attempt: {
          title: row.title,
          summary: { ...summary, misses: summary.misses.slice(0, 10) },
          questions: row.questions.slice(0, 20).map((q) => ({
            id: q.id,
            kind: q.kind,
            prompt: q.prompt.slice(0, 600),
            earned: score(row, q),
            possible: possible(q),
            revealed: !!row.answers?.[q.id]?.revealed,
            answer: String(row.answers?.[q.id]?.value ?? "").slice(0, 1000),
            explanation: q.explanation?.slice(0, 800),
            assessment: row.assessments?.[q.id]?.feedback?.slice(0, 600),
          })),
        },
      });
      const allowed = new Map(row.questions.map((q) => [q.id, q]));
      if (
        !text(raw.overview, 1600) ||
        !Array.isArray(raw.strengths) ||
        !Array.isArray(raw.focusAreas) ||
        !Array.isArray(raw.nextSteps) ||
        raw.strengths.length > 5 ||
        raw.focusAreas.length > 5 ||
        raw.nextSteps.length > 5 ||
        raw.nextSteps.some((v) => !text(v, 500))
      ) {
        throw new Error("invalid_report");
      }
      for (const [kind, entries] of [
        ["strengths", raw.strengths],
        ["focusAreas", raw.focusAreas],
      ]) {
        if (
          entries.some(
            (e) =>
              !allowed.has(e.questionId) ||
              !text(e.comment, 600) ||
              (kind === "strengths" &&
                !(score(row, allowed.get(e.questionId)) > 0)),
          )
        ) {
          throw new Error("invalid_report");
        }
      }
      result = {
        overview: raw.overview,
        strengths: raw.strengths,
        focusAreas: raw.focusAreas,
        nextSteps: raw.nextSteps,
      };
      source = "ai";
      retryable = false;
    } catch {
      /* The factual report remains available when AI or its quota is unavailable. */
    }
    const latest = await this.learning.repository.owned(user, id);
    if (reportHash(latest) !== inputHash) {
      await QuizAttempt.updateOne(
        { _id: id, user, "reportRun.id": leaseId },
        { $set: { reportRun: null } },
      );
      throw new ChatError(
        409,
        "attempt_changed",
        "An assessment changed. Refresh the report.",
      );
    }
    const fresh = await this.learning.context(
      user,
      row.selection || { library: true },
    );
    const report = {
      ...result,
      status: "ready",
      source,
      retryable,
      recommendations: fresh.resources.slice(0, 3),
      inputHash,
      generatedAt: this.learning.repository.clock(),
      coverage:
        row.questions.length > 20
          ? "AI commentary uses the first 20 questions; scores include the full attempt."
          : "Based on this saved attempt.",
    };
    if (row.review) {
      report.comparison = compareAttempts(
        await this.learning.repository.owned(
          user,
          row.review.previousAttemptId,
        ),
        latest,
      );
    }
    const saved = await QuizAttempt.updateOne(
      {
        _id: id,
        user,
        "reportRun.id": leaseId,
        "reportRun.leaseUntil": { $gt: this.learning.repository.clock() },
      },
      { $set: { report, reportRun: null } },
    );
    if (!saved.modifiedCount) {
      throw new ChatError(
        409,
        "report_changed",
        "Another report is being prepared. Refresh shortly.",
      );
    }
    return report;
  }
  async startReview(user, body) {
    exact(body, ["requestId", "attemptId", "questionId"]);
    if (!uuid(body.requestId)) {
      invalid();
    }
    const previous = await this.learning.repository.owned(user, body.attemptId);
    if (previous.status !== "completed") {
      invalid("Complete the earlier session first.");
    }
    const missed = summarize(previous).misses,
      questionId = body.questionId || missed[0]?.questionId;
    if (!missed.some((m) => m.questionId === questionId)) {
      invalid("Choose a question from the ideas to revisit.");
    }
    const original = previous.questions.find((q) => q.id === questionId);
    const definition = await this.learning.repository.define(user, {
      key: `review:${previous._id}:${questionId}`,
      title: `Try it again: ${previous.title}`.slice(0, 200),
      origin: previous.origin,
      selection: previous.selection,
      associations: previous.associations,
      questions: [{ ...original, id: "q1" }],
      citations: previous.citations,
      review: {
        previousAttemptId: String(previous._id),
        questionId,
        baseline: {
          earned: score(previous, original),
          answer: previous.answers?.[questionId]?.value ?? null,
          criteria: previous.assessments?.[questionId]?.criteria || [],
        },
      },
    });
    return this.learning.repository.start(user, definition, body.requestId);
  }
  async comparison(user, id) {
    const current = await this.learning.repository.owned(user, id);
    if (!current.review || current.status !== "completed") {
      invalid("Complete a targeted review before comparing answers.");
    }
    const previous = await this.learning.repository.owned(
      user,
      current.review.previousAttemptId,
    );
    const comparison = compareAttempts(previous, current);
    await QuizAttempt.updateOne({ _id: id, user }, { $set: { comparison } });
    const done = await QuizAttempt.find({
      user,
      status: "completed",
      "review.previousAttemptId": String(previous._id),
    })
      .select("review")
      .lean();
    const seen = new Set(done.map((a) => a.review.questionId));
    const next = summarize(previous).misses.find(
      (m) => !seen.has(m.questionId),
    );
    return {
      ...comparison,
      next: next
        ? {
            attemptId: String(previous._id),
            questionId: next.questionId,
            topic: next.topic,
          }
        : null,
    };
  }
  async generate(user, requestId, fields) {
    const artifact = await this.studyTools.create(user, {
      requestId,
      kind: fields.kind || "flashcards",
      selection: fields.selection,
      topic: "",
      instruction: fields.instruction,
      count: fields.count,
      format: "auto",
    }, { activity: fields.activity, previousQuestions: fields.previousQuestions });
    const started = await this.studyTools.prepare(user, artifact._id);
    let result;
    for await (const event of this.studyTools.generate(
      user,
      started,
      AbortSignal.timeout(120000),
    )) {
      if (event.type === "done") {
        result = event.artifact;
      }
      if (event.type === "error") {
        throw new ChatError(503, event.code, event.message);
      }
    }
    if (!result?.draft && !result?.content) {
      throw new ChatError(
        503,
        "draft_unavailable",
        "The draft was interrupted. Retry when ready.",
      );
    }
    return result;
  }
  async session(user, id) {
    if (!objectId(id)) {
      throw new ChatError(404, "session_not_found", "Study cards not found.");
    }
    const row = await DiscoverySession.findOne({ _id: id, user }).lean();
    if (!row) {
      throw new ChatError(404, "session_not_found", "Study cards not found.");
    }
    return row;
  }
  async showSession(user, row) {
    if (!row) {
      return { session: null };
    }
    if (row.status !== "ready") {
      return {
        session: {
          _id: String(row._id),
          status:
            row.status === "generating" &&
            new Date(row.leaseUntil) <= this.learning.repository.clock()
              ? "failed"
              : row.status,
          error: row.error,
          interests: row.interests,
        },
      };
    }
    const artifact = await this.studyTools.owned(user, String(row.artifactId)),
      draft = artifact.draft || artifact.content;
    if (!draft) {
      throw new ChatError(
        409,
        "source_changed",
        "Generate a fresh set of study cards.",
      );
    }
    const context = {
      user_id: String(user),
      run_id: randomUUID(),
      scope: {
        scope_id: String(row._id),
        selection: row.selection,
        sources: [],
      },
    };
    const attempt = row.attemptId ? await this.learning.repository.owned(user, String(row.attemptId)) : null;
    const citations = attempt ? attempt.citations : draft.citations;
    await this.studyTools.canonical(user, row.selection, { citations }, context);
    const assessments = attempt ? publicAttempt(attempt, { now: this.learning.repository.clock() }).assessments : {};
    return {
      session: {
        _id: String(row._id),
        status: "ready",
        attemptId: attempt ? String(attempt._id) : null,
        artifactId: String(row.artifactId),
        interests: row.interests,
        position: row.position,
        completed: row.completed,
        suggestedCount: row.suggestedCount,
        selection: row.selection,
        cards: row.cards.map((entry, index) => {
          const snapshot = attempt?.questions[index];
          const card = snapshot ? { front: snapshot.prompt, back: snapshot.referenceAnswer, explanation: snapshot.explanation, citationNumbers: snapshot.citationNumbers } : draft.cards[entry.cardIndex];
          return {
            id: index,
            front: card.front,
            topic: entry.topic,
            reason: entry.reason,
            relevance: entry.relevance,
            revealed: row.revealed.includes(index),
            ...(attempt?.answers?.[`q${index + 1}`]?.submitted && {
              answer: { value: attempt.answers[`q${index + 1}`].value, assessment: assessments[`q${index + 1}`] || null },
            }),
            ...(row.revealed.includes(index) && {
              back: card.back,
              explanation: card.explanation,
              citations: citations.filter((c) =>
                card.citationNumbers.includes(c.number),
              ),
            }),
          };
        }),
      },
    };
  }
  async latest(user) {
    return this.showSession(
      user,
      await DiscoverySession.findOne({ user })
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
    );
  }
  async discover(user, body, internal = {}) {
    exact(body, ["requestId", "selection", "interests"]);
    if (
      !uuid(body.requestId) ||
      typeof body.interests !== "string" ||
      body.interests.length > 300
    ) {
      invalid("Choose a study focus of up to 300 characters.");
    }
    const selection = parseSelection(body.selection),
      now = this.learning.repository.clock();
    const replay = await DiscoverySession.findOne({
      user,
      requestId: body.requestId,
    }).lean();
    if (replay) {
      if (
        hash(replay.selection) !== hash(selection) ||
        replay.interests !== body.interests.trim()
      ) {
        invalid();
      }
      return this.showSession(user, replay);
    }
    await DiscoverySession.updateMany(
      { user, status: "generating", leaseUntil: { $lte: now } },
      {
        $set: {
          status: "failed",
          error: "Generation was interrupted. Try a fresh set.",
        },
      },
    );
    let row;
    try {
      row = await DiscoverySession.create({
        user,
        requestId: body.requestId,
        selection,
        interests: body.interests.trim(),
        createdAt: now,
        automatic: internal.automatic === true,
        activityCursor: internal.activityCursor || null,
        status: "generating",
        openedAt: now,
        leaseUntil: new Date(now.getTime() + 240000),
      });
    } catch (e) {
      if (e.code === 11000) {
        throw new ChatError(
          409,
          "discovery_busy",
          "A set of study cards is already being prepared. Check again shortly.",
        );
      }
      throw e;
    }
    const sessionId = row._id;
    try {
      const context = await this.learning.context(user, selection);
      const instruction = `Create three engaging but accurate recall questions with clear supported answers. Focus on ${body.interests.trim() || "useful ideas from the selected materials"}. Prefer concepts relevant to these recent study interests or mistakes, only where the source excerpts support them: ${[...context.chatTopics, ...context.attempts.flatMap((a) => a.misses.map((m) => m.topic))].join("; ").slice(0, 800)}. Never invent facts to make a question surprising.`;
      const artifact = await this.generate(user, body.requestId, {
        selection,
        instruction: internal.automatic ? 'Suggest three specific, engaging recall questions from the supplied source excerpts, prioritizing the materials in recentActivity. Never ask the student to choose a subject or state an interest. Use activity only to select ideas, never as evidence for an answer. Make this set different from previousQuestions. Do not repeat an already reviewed question.' : instruction,
        count: DISCOVERY_CARD_COUNT,
        activity: internal.activity,
        previousQuestions: internal.previousQuestions,
      });
      const draft = artifact.draft || artifact.content;
      if (internal.automatic) {
        const normalized = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        const previous = new Set((internal.previousQuestions || []).map(normalized));
        const fronts = draft.cards.map(c => normalized(c.front));
        if (new Set(fronts).size !== DISCOVERY_CARD_COUNT || fronts.some(front => previous.has(front)) || draft.cards.some(c => /choose (?:a |your )?(?:subject|topic)|what (?:subject|topic) would you like|tell me your interests/i.test(c.front))) {
          throw new ChatError(422, 'fresh_cards_unavailable', 'New suggestions need more study material. Keep exploring and we’ll try a fresh set later.');
        }
      }
      let cards = draft.cards.map((_c, i) => ({
        cardIndex: i,
        topic: draft.title.slice(0, 80),
        reason: body.interests.trim()
          ? `A source-grounded starting point for your focus: ${body.interests.trim().slice(0, 100)}.`
          : "A starting question from your selected study materials.",
        relevance: 50 - i,
      }));
      try {
        await this.quota(user);
        const raw = await this.learning.client.call("rank-discovery", {
          context,
          interests: body.interests,
          cards: draft.cards.map((c) => ({ front: c.front })),
        });
        if (
          raw.cards?.length !== 3 ||
          new Set(raw.cards.map((c) => c.cardIndex)).size !== 3 ||
          raw.cards.some(
            (c) =>
              !Number.isInteger(c.cardIndex) ||
              c.cardIndex < 0 ||
              c.cardIndex > 2 ||
              !text(c.topic, 80) ||
              !text(c.reason, 300) ||
              !Number.isInteger(c.relevance) ||
              c.relevance < 0 ||
              c.relevance > 100,
          )
        ) {
          throw new Error();
        }
        cards = raw.cards
          .map((c) => ({
            cardIndex: c.cardIndex,
            topic: c.topic,
            reason: c.reason,
            relevance: c.relevance,
          }))
          .sort(
            (a, b) => b.relevance - a.relevance || a.cardIndex - b.cardIndex,
          );
      } catch {
        /* Evidence-based generation remains useful with a transparent starting-point order. */
      }
      row = await DiscoverySession.findOneAndUpdate(
        {
          _id: sessionId,
          user,
          status: "generating",
          leaseUntil: { $gt: this.learning.repository.clock() },
        },
        {
          $set: {
            status: "ready",
            artifactId: artifact._id,
            cards,
            openedAt: this.learning.repository.clock(),
          },
        },
        { new: true },
      ).lean();
      if (!row) {
        throw new ChatError(
          409,
          "discovery_changed",
          "This card session expired. Prepare a fresh set.",
        );
      }
      return this.showSession(user, row);
    } catch (e) {
      await DiscoverySession.updateOne(
        { _id: sessionId, user, status: { $ne: "deleted" } },
        {
          $set: {
            status: "failed",
            errorCode: e.code || 'generation_unavailable',
            error:
              "These cards could not be prepared. Check that your selected materials are indexed and try again.",
          },
        },
      );
      throw e;
    }
  }
  async recallAttempt(user, row) {
    if (row.attemptId) {return this.learning.repository.owned(user, String(row.attemptId));}
    // Current ownership and passage versions are checked before exposing the reference or creating practice history.
    await this.showSession(user, row);
    const artifact = await this.studyTools.owned(user, String(row.artifactId));
    const draft = artifact.draft || artifact.content;
    const questions = row.cards.map((entry, index) => {
      const card = draft.cards[entry.cardIndex];
      return { id: `q${index + 1}`, kind: 'written', prompt: card.front, options: [], correctIndex: null,
        referenceAnswer: card.back, rubric: [{ description: 'Answer accurately and cover the key points in the reference.', maxPoints: 2 }],
        explanation: card.explanation || '', citationNumbers: card.citationNumbers, language: '', starterCode: '' };
    });
    const definition = await this.learning.repository.define(user, { key: `discovery:${row._id}`, title: `Suggested recall · ${draft.title}`,
      origin: 'generated', studyId: artifact._id, sourceRevision: artifact.revision, selection: row.selection,
      associations: row.selection, questions, citations: draft.citations });
    const attempt = await this.learning.repository.start(user, definition, `discovery:${row._id}`);
    await DiscoverySession.updateOne({ _id: row._id, user, attemptId: { $exists: false } }, { $set: { attemptId: attempt._id } });
    return attempt;
  }
  async answerCard(user, id, body) {
    exact(body, ['position', 'answer']);
    const row = await this.session(user, id);
    if (row.status !== 'ready' || row.completed || !Number.isInteger(body.position) || row.position !== body.position
      || !text(body.answer, 12000)) {invalid('Write an answer before checking this card.');}
    // A revealed card cannot be relabeled as independent recall.
    if (row.revealed.includes(row.position) && !row.attemptId) {invalid('You have already revealed this answer. Try another question for independent practice.');}
    const attempt = await this.recallAttempt(user, row), qid = `q${row.position + 1}`;
    if (row.revealed.includes(row.position) && !attempt.answers?.[qid]?.submitted) {invalid('You have already revealed this answer. Try another question for independent practice.');}
    await this.learning.submit(user, String(attempt._id), qid, { revision: attempt.revision, answer: body.answer, reveal: false });
    if (this.learning.activity) {await this.learning.activity.record(user, { kind: 'quiz', id: String(attempt._id), action: 'answered' }, { trusted: true }).catch(() => {});}
    return this.interact(user, id, { action: 'reveal', position: row.position });
  }
  async assessCard(user, id, body) {
    exact(body, ['position']);
    const row = await this.session(user, id);
    if (row.status !== 'ready' || row.completed || !Number.isInteger(body.position) || row.position !== body.position || !row.attemptId)
      {invalid('Submit an answer to this card before requesting grading.');}
    await this.learning.assess(user, String(row.attemptId), `q${row.position + 1}`);
    return this.showSession(user, await this.session(user, id));
  }
  async interact(user, id, body) {
    exact(body, ["action", "position"]);
    const row = await this.session(user, id);
    if (
      row.status !== "ready" ||
      !["reveal", "next"].includes(body.action) ||
      !Number.isInteger(body.position) ||
      body.position !== row.position ||
      row.completed
    ) {
      invalid("Refresh these study cards before continuing.");
    }
    const fields = {};
    if (body.action === "reveal") {
      fields.revealed = [...new Set([...row.revealed, row.position])];
      fields.revealTimes = row.revealed.includes(row.position)
        ? row.revealTimes
        : [...row.revealTimes, this.learning.repository.clock()];
    } else {
      if (!row.revealed.includes(row.position)) {
        invalid("Reveal this answer before continuing.");
      }
      if (row.position < 2) {
        fields.position = row.position + 1;
      } else {
        if (row.attemptId) {
          const attempt = await this.learning.repository.owned(user, String(row.attemptId));
          await this.learning.complete(user, String(attempt._id), { revision: attempt.revision });
        }
        fields.completed = true;
        fields.completedAt = this.learning.repository.clock();
        fields.completionCursor = this.learning.activity ? await this.learning.activity.cursor(user) : null;
        const previous = await DiscoverySession.countDocuments({
          user,
          completed: true,
        });
        const elapsed =
          this.learning.repository.clock() - new Date(row.openedAt);
        fields.suggestedCount =
          previous >= 3 && elapsed > 30000 && elapsed < 300000
            ? 7
            : elapsed < 20000
              ? 3
              : 5;
      }
    }
    const changed = await DiscoverySession.findOneAndUpdate(
      {
        _id: id,
        user,
        status: "ready",
        position: row.position,
        completed: false,
        updatedAt: row.updatedAt,
      },
      { $set: fields },
      { new: true },
    ).lean();
    if (!changed) {
      throw new ChatError(
        409,
        "session_changed",
        "These cards changed in another tab. Reload them.",
      );
    }
    return this.showSession(user, changed);
  }
  async quiz(user, id, body) {
    exact(body, ["requestId", "count"]);
    if (
      !uuid(body.requestId) ||
      !Number.isInteger(body.count) ||
      body.count < 1 ||
      body.count > 10
    ) {
      invalid("Choose between 1 and 10 questions.");
    }
    const row = await this.session(user, id);
    if (!row.completed) {
      invalid("Finish these three cards before starting their suggested quiz.");
    }
    if (row.quizId) {
      const existing = await this.studyTools
        .owned(user, String(row.quizId))
        .catch(() => null);
      if (
        existing?.status !== "deleted" &&
        existing?.request?.count === body.count &&
        (existing?.draft || existing?.content)
      ) {
        const { publicStudy } = await import("../study-tools/service.mjs");
        return { artifact: publicStudy(existing), duplicate: true };
      }
    }
    const now = this.learning.repository.clock(),
      run = { id: randomUUID(), leaseUntil: new Date(now.getTime() + 180000) };
    const claimed = await DiscoverySession.findOneAndUpdate(
      {
        _id: id,
        user,
        completed: true,
        $or: [{ quizRun: null }, { "quizRun.leaseUntil": { $lte: now } }],
      },
      { $set: { quizRun: run } },
    ).lean();
    if (!claimed) {
      throw new ChatError(
        409,
        "quiz_busy",
        "Your suggested quiz is already being prepared. Check your study drafts shortly.",
      );
    }
    try {
      const artifact = await this.generate(user, body.requestId, {
        kind: "quiz",
        selection: row.selection,
        count: body.count,
        instruction: `Create practice on these concepts: ${row.cards.map((c) => c.topic).join("; ")}. Focus: ${row.interests}. Use suitable choice, written or code questions and only supported source facts.`,
      });
      const saved = await DiscoverySession.updateOne(
        {
          _id: id,
          user,
          "quizRun.id": run.id,
          "quizRun.leaseUntil": { $gt: this.learning.repository.clock() },
        },
        { $set: { quizId: artifact._id, quizRun: null } },
      );
      if (!saved.modifiedCount) {
        throw new ChatError(
          409,
          "quiz_changed",
          "This quiz request expired. Check your study drafts for its result.",
        );
      }
      return { artifact };
    } catch (e) {
      await DiscoverySession.updateOne(
        { _id: id, user, "quizRun.id": run.id },
        { $set: { quizRun: null } },
      );
      throw e;
    }
  }
}
