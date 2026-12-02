import { randomUUID } from "node:crypto";
import { DiscoverySession } from "./enrichment.mjs";
import { Book, Course, Note, Document, StudyArtifact } from "../db.mjs";
import {
  DISCOVERY_COOLDOWN_MS,
  DISCOVERY_NEW_ACTIVITY_COUNT,
  DISCOVERY_MAX_SETS_PER_DAY,
  DISCOVERY_RETRY_MS,
  DISCOVERY_VIEW_DWELL_MS,
  DISCOVERY_POLL_MS,
} from "./discovery-policy.mjs";
const empty = () => ({
  library: false,
  notes: [],
  documents: [],
  books: [],
  courses: [],
});
const policy = {
  cooldownMs: DISCOVERY_COOLDOWN_MS,
  requiredActivities: DISCOVERY_NEW_ACTIVITY_COUNT,
  dwellMs: DISCOVERY_VIEW_DWELL_MS,
  pollMs: DISCOVERY_POLL_MS,
};
export class AutomaticDiscovery {
  constructor({ enrichment, activity, learning }) {
    Object.assign(this, { enrichment, activity, learning });
  }
  async state(user) {
    const now = this.learning.repository.clock();
    const latest = await DiscoverySession.findOne({ user })
      .sort({ createdAt: -1, _id: -1 })
      .lean();
    const ready =
      latest?.status === "ready"
        ? latest
        : await DiscoverySession.findOne({ user, status: "ready" })
            .sort({ createdAt: -1, _id: -1 })
            .lean();
    let status = "waiting_for_activity",
      eligible = false,
      nextAt = null;
    const after = ready?.completed
      ? ready.completedAt || ready.updatedAt
      : undefined;
    const activity = await this.activity.recent(user, {
      after,
      cursor: ready?.completed ? ready.completionCursor : undefined,
    });
    if (latest?.status === "generating" && new Date(latest.leaseUntil) > now) {
      status = "generating";
    } else if (ready && !ready.completed) {
      status = "current";
    } else {
      const day = new Date(now);
      day.setUTCHours(0, 0, 0, 0);
      const used = await DiscoverySession.countDocuments({
        user,
        automatic: true,
        createdAt: { $gte: day },
      });
      const completedAt = ready
        ? new Date(ready.completedAt || ready.updatedAt)
        : null;
      const cooldown = completedAt
        ? new Date(completedAt.getTime() + DISCOVERY_COOLDOWN_MS)
        : null;
      const retry =
        latest?.status === "failed"
          ? new Date(new Date(latest.createdAt).getTime() + DISCOVERY_RETRY_MS)
          : null;
      if (
        used >= DISCOVERY_MAX_SETS_PER_DAY ||
        (latest?.errorCode === "daily_limit" &&
          new Date(latest.createdAt) >= day)
      ) {
        status = "daily_limit";
        nextAt = new Date(day.getTime() + 86400000);
      } else if (retry && retry > now) {
        status = "retry_later";
        nextAt = retry;
      } else if (cooldown && cooldown > now) {
        status = "cooldown";
        nextAt = cooldown;
      } else if (
        latest?.status === "failed" &&
        String(latest.activityCursor || "") === String(activity.cursor || "")
      ) {
        status = "retry_later";
        nextAt = retry;
      } else if (activity.count >= (ready ? DISCOVERY_NEW_ACTIVITY_COUNT : 1)) {
        eligible = true;
        status = "eligible";
      }
    }
    return {
      latest,
      ready,
      activity,
      refresh: {
        ...policy,
        status,
        eligible,
        nextAt: nextAt?.toISOString() || null,
        newActivities: activity.count,
      },
    };
  }
  async display(user, state) {
    let result = { session: null };
    try {
      result = await this.enrichment.showSession(
        user,
        state.latest?.status === "generating" &&
          new Date(state.latest.leaseUntil) > this.learning.repository.clock()
          ? state.latest
          : state.ready,
      );
    } catch (error) {
      if (state.ready && [404, 409, 422].includes(error.status)) {
        await DiscoverySession.updateOne(
          { _id: state.ready._id, user, status: "ready" },
          { $set: { status: "stale" } },
        );
      }
      state.refresh = {
        ...state.refresh,
        status: "waiting_for_materials",
        eligible: false,
      };
    }
    return { ...result, refresh: state.refresh };
  }
  async read(user) {
    return this.display(user, await this.state(user));
  }
  async scope(user, events) {
    const selected = empty();
    const add = (s) => {
      if (!s) {
        return;
      }
      for (const group of ["notes", "documents", "books", "courses"]) {
        for (const id of s[group] || []) {
          if (
            !selected[group].includes(String(id)) &&
            selected[group].length < 12
          ) {
            selected[group].push(String(id));
          }
        }
      }
    };
    for (const event of events) {
      const group = {
        course: "courses",
        book: "books",
        note: "notes",
        document: "documents",
      }[event.kind];
      if (group) {
        add({ [group]: [event.id] });
      } else if (event.kind === "flashcard") {
        add({ books: event.record.tags, courses: event.record.courses });
      } else {
        add(event.record?.selection || event.record?.request?.selection);
      }
    }
    let remaining = 40;
    for (const [group, model] of [
      ["notes", Note],
      ["documents", Document],
      ["books", Book],
      ["courses", Course],
    ]) {
      const rows = await model
        .find({
          user,
          _id: { $in: selected[group] },
          ...(group === "documents" && { status: "uploaded" }),
        })
        .select("_id")
        .lean();
      const allowed = new Set(rows.map((r) => String(r._id)));
      selected[group] = selected[group]
        .filter((id) => allowed.has(id))
        .slice(0, remaining);
      remaining -= selected[group].length;
    }
    selected.library = !Object.values(selected).some(
      (v) => Array.isArray(v) && v.length,
    );
    return selected;
  }
  async refresh(user, { retry = false } = {}) {
    const state = await this.state(user);
    if (
      !state.refresh.eligible &&
      !(
        retry &&
        state.refresh.status === "retry_later" &&
        state.refresh.nextAt &&
        new Date(state.refresh.nextAt) <= this.learning.repository.clock()
      )
    ) {
      return this.display(user, state);
    }
    const selection = await this.scope(user, state.activity.events);
    try {
      const resolved = await this.enrichment.studyTools.search.resolver.resolve(
        user,
        selection,
      );
      if (!resolved.sources.length) {
        return {
          ...(await this.display(user, state)),
          refresh: {
            ...state.refresh,
            status: "waiting_for_materials",
            eligible: false,
          },
        };
      }
    } catch {
      return {
        ...(await this.display(user, state)),
        refresh: {
          ...state.refresh,
          status: "waiting_for_materials",
          eligible: false,
        },
      };
    }
    const history = await DiscoverySession.find({ user, status: "ready" })
      .sort({ createdAt: -1, _id: -1 })
      .limit(3)
      .select("artifactId")
      .lean();
    const artifacts = await StudyArtifact.find({
      user,
      _id: { $in: history.map((s) => s.artifactId) },
      status: { $ne: "deleted" },
    })
      .select("draft.cards.front content.cards.front")
      .lean();
    const previousQuestions = artifacts
      .flatMap((a) => (a.draft || a.content)?.cards?.map((c) => c.front) || [])
      .slice(0, 9);
    const activity = state.activity.events.map(
      ({ kind, action, title, occurredAt, id, area }) => ({
        kind,
        action,
        title,
        occurredAt,
        resourceId: id ? `${kind}:${id}` : `collection:${area}`,
      }),
    );
    try {
      await this.enrichment.discover(
        user,
        { requestId: randomUUID(), selection, interests: "" },
        {
          automatic: true,
          activity,
          previousQuestions,
          activityCursor: state.activity.cursor,
        },
      );
      return this.read(user);
    } catch (error) {
      const result = await this.read(user);
      return {
        ...result,
        refresh: {
          ...result.refresh,
          status:
            error.code === "discovery_busy"
              ? "generating"
              : error.code === "daily_limit"
                ? "daily_limit"
                : "retry_later",
          eligible: false,
          nextAt: new Date(
            this.learning.repository.clock().getTime() + DISCOVERY_RETRY_MS,
          ).toISOString(),
        },
      };
    }
  }
}
