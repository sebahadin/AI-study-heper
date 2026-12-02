import mongoose from "mongoose";
import { createHash } from "node:crypto";
import {
  Book,
  Course,
  Note,
  Document,
  Flashcard,
  StudyArtifact,
  Conversation,
} from "../db.mjs";
import { QuizAttempt } from "./models.mjs";
import { objectId } from "../retrieval/scope.mjs";
import { ChatError } from "../chat/policy.mjs";
import { exact } from "./policy.mjs";
import {
  STUDY_ACTIVITY_RETENTION_DAYS,
  STUDY_ACTIVITY_LIMIT_PER_DAY,
} from "./discovery-policy.mjs";
export const ACTIVITY_MODELS = {
  course: Course,
  book: Book,
  note: Note,
  document: Document,
  flashcard: Flashcard,
  study: StudyArtifact,
  quiz: QuizAttempt,
  conversation: Conversation,
};
const collections = {
  courses: "Your courses",
  books: "Your books",
  notes: "Your notes",
  documents: "Your documents",
  flashcards: "Your flashcards",
  "study-tools": "Your study tools",
  learning: "Your learning history",
  chat: "Your study conversations",
};
const actions = [
  "viewed",
  "browsed",
  "created",
  "updated",
  "answered",
  "uploaded",
  "asked",
];
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, required: true },
  resource: { type: mongoose.Schema.Types.ObjectId, default: null },
  area: String,
  action: { type: String, required: true },
  dedupeKey: { type: String, required: true },
  occurredAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
});
schema.index({ user: 1, dedupeKey: 1 }, { unique: true });
schema.index({ user: 1, _id: -1 });
schema.index({ user: 1, occurredAt: -1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const StudyActivity = mongoose.model("StudyActivity", schema);
export const activeFilter = (kind) =>
  kind === "document"
    ? { status: "uploaded" }
    : kind === "study"
      ? { status: { $ne: "deleted" } }
      : {};
export class StudyActivityService {
  constructor({ clock = () => new Date() } = {}) {
    this.clock = clock;
  }
  async record(user, body, { trusted = false } = {}) {
    exact(body, ["kind", "id", "action", "area"]);
    const kind = body.kind,
      action = body.action;
    if (
      typeof kind !== "string" ||
      !actions.includes(action) ||
      (!trusted && !["viewed", "browsed"].includes(action)) ||
      (kind === "collection"
        ? typeof body.area !== "string" ||
          !Object.hasOwn(collections, body.area) ||
          action !== "browsed" ||
          (body.id !== undefined && body.id !== null)
        : !Object.hasOwn(ACTIVITY_MODELS, kind) ||
          !objectId(body.id) ||
          body.area !== undefined ||
          action === "browsed")
    ) {
      throw new ChatError(
        400,
        "invalid_activity",
        "Choose a current study material.",
      );
    }
    if (
      kind !== "collection" &&
      !(await ACTIVITY_MODELS[kind].exists({
        _id: body.id,
        user,
        ...activeFilter(kind),
      }))
    ) {
      throw new ChatError(
        404,
        "material_not_found",
        "Study material not found.",
      );
    }
    const now = this.clock(),
      day = new Date(now);
    day.setUTCHours(0, 0, 0, 0);
    if (
      (await StudyActivity.countDocuments({
        user,
        occurredAt: { $gte: day },
      })) >= STUDY_ACTIVITY_LIMIT_PER_DAY
    ) {
      return { recorded: false };
    }
    const dedupeKey = createHash("sha256")
      .update(
        JSON.stringify([
          kind,
          body.id || body.area,
          action,
          Math.floor(now.getTime() / 60000),
        ]),
      )
      .digest("hex");
    try {
      await StudyActivity.create({
        user,
        kind,
        resource: body.id || null,
        area: kind === "collection" ? body.area : undefined,
        action,
        dedupeKey,
        occurredAt: now,
        expiresAt: new Date(
          now.getTime() + STUDY_ACTIVITY_RETENTION_DAYS * 86400000,
        ),
      });
      return { recorded: true };
    } catch (e) {
      if (e.code === 11000) {
        return { recorded: false };
      }
      throw e;
    }
  }
  async cursor(user) {
    return (
      (
        await StudyActivity.findOne({ user })
          .sort({ _id: -1 })
          .select("_id")
          .lean()
      )?._id || null
    );
  }
  async recent(user, { after, cursor, limit = 12 } = {}) {
    const cutoff = new Date(
      this.clock().getTime() - STUDY_ACTIVITY_RETENTION_DAYS * 86400000,
    );
    const rows = await StudyActivity.find({
      user,
      occurredAt: {
        $gte: cutoff,
        ...(after && !cursor && { $gt: new Date(after) }),
      },
      ...(cursor && { _id: { $gt: cursor } }),
    })
      .sort({ _id: -1 })
      .limit(80)
      .lean();
    const records = new Map();
    await Promise.all(
      Object.entries(ACTIVITY_MODELS).map(async ([kind, model]) => {
        const ids = rows.filter((e) => e.kind === kind).map((e) => e.resource);
        if (!ids.length) {
          return;
        }
        const found = await model
          .find({ _id: { $in: ids }, user, ...activeFilter(kind) })
          .select(
            "title question selection request.selection courses book tags",
          )
          .lean();
        for (const row of found) {
          records.set(`${kind}:${row._id}`, row);
        }
      }),
    );
    const events = rows.flatMap((row) => {
      const record = records.get(`${row.kind}:${row.resource}`);
      if (row.kind !== "collection" && !record) {
        return [];
      }
      return [
        {
          cursor: row._id,
          kind: row.kind,
          id: row.resource ? String(row.resource) : null,
          area: row.area || "",
          action: row.action,
          title: (
            record?.title ||
            record?.question ||
            collections[row.area] ||
            "Study material"
          ).slice(0, 180),
          occurredAt: row.occurredAt.toISOString(),
          record,
        },
      ];
    });
    return {
      count: events.length,
      events: events.slice(0, limit),
      cursor: rows[0]?._id || null,
    };
  }
  async snapshot(user, options) {
    return (await this.recent(user, options)).events.map(
      ({ kind, action, title, occurredAt, id, area }) => ({
        kind,
        action,
        title,
        occurredAt,
        resourceId: id ? `${kind}:${id}` : `collection:${area}`,
      }),
    );
  }
}
// This records successful explicit changes, never note text, answers, key strokes or request bodies.
export function captureStudyActivity(service) {
  return (req, res, next) => {
    const original = res.json,
      requestPath = req.path;
    let recorded = false;
    res.once("finish", () => {
      const file = /^\/documents\/([a-f0-9]{24})\/file$/i.exec(requestPath),
        chat = /^\/chat\/([a-f0-9]{24})\/messages$/i.exec(requestPath);
      if (
        req.user &&
        ((file && res.statusCode === 302) || (chat && res.statusCode === 200))
      ) {
        void service
          .record(
            req.user._id,
            {
              kind: file ? "document" : "conversation",
              id: (file || chat)[1],
              action: file ? "viewed" : "asked",
            },
            { trusted: true },
          )
          .catch(() => {});
      }
    });
    res.json = function (body) {
      if (
        !recorded &&
        req.user &&
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        ["POST", "PATCH"].includes(req.method)
      ) {
        recorded = true;
        const path = requestPath;
        let event;
        const simple =
          /^\/(courses|books|notes|flashcards)(?:\/([a-f0-9]{24}))?$/i.exec(
            path,
          );
        if (simple) {
          const names = {
              courses: "course",
              books: "book",
              notes: "note",
              flashcards: "flashcard",
            },
            kind = names[simple[1]],
            row = body?.[kind];
          if (row?._id) {
            event = {
              kind,
              id: String(row._id),
              action: req.method === "POST" ? "created" : "updated",
            };
          }
        }
        let match;
        if (
          (match = /^\/documents\/([a-f0-9]{24})\/complete$/i.exec(path)) &&
          body?.document?.status === "uploaded"
        ) {
          event = { kind: "document", id: match[1], action: "uploaded" };
        }
        if (
          (match = /^\/learning\/attempts\/([a-f0-9]{24})\/answers\//i.exec(
            path,
          )) &&
          body?.attempt
        ) {
          event = { kind: "quiz", id: match[1], action: "answered" };
        }
        if (
          /^\/study-tools\/[a-f0-9]{24}\/actions$/i.test(path) &&
          body?.artifact?.status === "saved"
        ) {
          event = {
            kind: "study",
            id: String(body.artifact._id),
            action: "updated",
          };
        }
        if (/^\/handwriting\/[a-f0-9]{24}\/save$/i.test(path) && body?.noteId) {
          event = { kind: "note", id: body.noteId, action: "created" };
        }
        if (event) {
          void service
            .record(req.user._id, event, { trusted: true })
            .catch(() => {});
        }
      }
      return original.call(this, body);
    };
    next();
  };
}
