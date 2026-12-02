import mongoose from "mongoose";
import { randomUUID, createHash } from "node:crypto";
import { Note, Book, Document } from "../db.mjs";
import { courseFields } from "../course-materials.mjs";
import { objectId } from "../retrieval/scope.mjs";
import { ChatError } from "../chat/policy.mjs";
import { exact, invalid } from "../learning/policy.mjs";
const digest = (value) =>
  createHash("sha256")
    .update(
      typeof value === "string" || Buffer.isBuffer(value)
        ? value
        : JSON.stringify(value),
    )
    .digest("hex");
const types = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, required: true },
    filename: String,
    mediaType: String,
    expectedBytes: Number,
    title: String,
    status: String,
    uploadKey: String,
    objectKey: String,
    uploadExpiresAt: Date,
    finalizeUntil: Date,
    byteCount: Number,
    sha256: String,
    pageCount: Number,
    courses: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    book: { type: mongoose.Schema.Types.ObjectId, default: null },
    pages: [mongoose.Schema.Types.Mixed],
    warnings: [String],
    revision: { type: Number, default: 0 },
    run: { type: mongoose.Schema.Types.Mixed, default: null },
    noteId: { type: mongoose.Schema.Types.ObjectId, required: true },
    accepted: mongoose.Schema.Types.Mixed,
    saveDigest: String,
    error: String,
    model: String,
    reconciledAt: Date,
  },
  { timestamps: true },
);
schema.index({ user: 1, createdAt: -1 });
export const Digitization = mongoose.model("Digitization", schema);
export function publicDigitization(row) {
  return {
    _id: String(row._id),
    title: row.title,
    filename: row.filename,
    mediaType: row.mediaType,
    status: row.status,
    revision: row.revision,
    pageCount: row.pageCount,
    courses: (row.courses || []).map(String),
    book: row.book ? String(row.book) : null,
    pages: row.pages || [],
    warnings: row.warnings || [],
    error: row.error,
    noteId: row.status === "saved" ? String(row.noteId) : null,
    createdAt: row.createdAt,
  };
}
export class HandwritingService {
  constructor({ client, storage, learning, clock = () => new Date() }) {
    Object.assign(this, { client, storage, learning, clock });
  }
  async policy() {
    return this.client.binary("handwriting-policy");
  }
  async owned(user, id) {
    if (!objectId(id)) {
      throw new ChatError(
        404,
        "scan_not_found",
        "Handwriting upload not found.",
      );
    }
    const row = await Digitization.findOne({
      _id: id,
      user,
      status: { $ne: "deleted" },
    }).lean();
    if (!row) {
      throw new ChatError(
        404,
        "scan_not_found",
        "Handwriting upload not found.",
      );
    }
    return row;
  }
  async list(user) {
    return {
      scans: (
        await Digitization.find({ user, status: { $ne: "deleted" } })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean()
      ).map(publicDigitization),
    };
  }
  async fromDocument(user, body) {
    exact(body, ["documentId"]);
    if (!objectId(body.documentId)) {
      invalid("Choose one of your uploaded PDFs.");
    }
    const document = await Document.findOne({
      _id: body.documentId,
      user,
      status: "uploaded",
    }).lean();
    if (!document?.objectKey) {
      throw new ChatError(404, "document_not_found", "Document not found.");
    }
    const data = await this.storage.download(document.objectKey, {
      maxBytes: document.byteCount,
      expectedBytes: document.byteCount,
    });
    if (digest(data) !== document.sha256) {
      throw new ChatError(
        409,
        "source_changed",
        "The original PDF changed. Upload it again.",
      );
    }
    if (
      !(await Document.exists({
        _id: document._id,
        user,
        status: "uploaded",
        sourceVersion: document.sourceVersion,
        objectKey: document.objectKey,
      }))
    ) {
      throw new ChatError(
        409,
        "source_changed",
        "This PDF was removed or changed. Choose a current document.",
      );
    }
    const id = new mongoose.Types.ObjectId(),
      objectKey = `handwriting/originals/${user}/${id}/${randomUUID()}`,
      now = this.clock();
    // Reserve the owned record before writing R2. An ambiguous database acknowledgement
    // must never cause a committed original to be deleted.
    const run = {
      id: randomUUID(),
      leaseUntil: new Date(now.getTime() + 120000),
    };
    const reserved = await Digitization.create({
      _id: id,
      user,
      filename: document.filename,
      title: document.title,
      mediaType: "application/pdf",
      expectedBytes: document.byteCount,
      byteCount: document.byteCount,
      sha256: document.sha256,
      pageCount: document.pageCount,
      courses: document.courses || [],
      book: document.book || null,
      objectKey,
      uploadKey: objectKey,
      uploadExpiresAt: now,
      finalizeUntil: new Date(now.getTime() + 1200000),
      status: "validating",
      run,
      noteId: new mongoose.Types.ObjectId(),
    });
    await this.storage.putValidated(objectKey, data, "application/pdf");
    const row = await Digitization.findOneAndUpdate(
      {
        _id: reserved._id,
        user,
        status: "validating",
        "run.id": run.id,
        "run.leaseUntil": { $gt: this.clock() },
      },
      { $set: { status: "uploaded", run: null }, $inc: { revision: 1 } },
      { new: true },
    ).lean();
    if (!row) {
      throw new ChatError(
        409,
        "scan_changed",
        "This original changed during preparation. Reload your handwriting uploads.",
      );
    }
    return { scan: publicDigitization(row) };
  }
  async begin(user, body) {
    exact(body, ["filename", "byteCount"]);
    const filename = body.filename,
      ext =
        typeof filename === "string"
          ? filename.split(".").at(-1).toLowerCase()
          : "";
    if (
      !types[ext] ||
      filename.length > 255 ||
      /[/\\\p{Cc}]/u.test(filename) ||
      !Number.isSafeInteger(body.byteCount) ||
      body.byteCount < 1
    ) {
      invalid("Choose a PDF, JPEG, PNG or WebP file with a simple filename.");
    }
    const policy = await this.policy();
    if (body.byteCount > policy.maxBytes) {
      throw new ChatError(
        413,
        "file_too_large",
        "The file exceeds the upload limit.",
      );
    }
    const id = new mongoose.Types.ObjectId(),
      uploadKey = `handwriting/pending/${user}/${id}/${randomUUID()}.${ext}`,
      mediaType = types[ext],
      now = this.clock();
    const uploadExpiresAt = new Date(now.getTime() + 300000);
    const url = await this.storage.signUpload(
      uploadKey,
      body.byteCount,
      300,
      mediaType,
    );
    const row = await Digitization.create({
      _id: id,
      user,
      filename,
      title: filename.replace(/\.[^.]+$/, ""),
      mediaType,
      expectedBytes: body.byteCount,
      uploadKey,
      uploadExpiresAt,
      finalizeUntil: new Date(now.getTime() + 1200000),
      status: "awaiting_upload",
      noteId: new mongoose.Types.ObjectId(),
    });
    return {
      scan: publicDigitization(row),
      upload: {
        url,
        headers: { "Content-Type": mediaType },
        expiresAt: uploadExpiresAt,
      },
      policy,
    };
  }
  async claim(user, row, status, milliseconds = 120000) {
    const now = this.clock(),
      run = {
        id: randomUUID(),
        leaseUntil: new Date(now.getTime() + milliseconds),
      };
    const result = await Digitization.findOneAndUpdate(
      {
        _id: row._id,
        user,
        status: row.status,
        revision: row.revision,
        $or: [{ run: null }, { "run.leaseUntil": { $lte: now } }],
      },
      { $set: { run, status, error: null } },
      { new: true },
    ).lean();
    if (!result) {
      throw new ChatError(
        409,
        "scan_busy",
        "This handwriting upload is already being processed. Check again shortly.",
      );
    }
    return { row: result, run };
  }
  async complete(user, id) {
    const old = await this.owned(user, id);
    if (
      ["uploaded", "draft", "saved", "saving", "extracting"].includes(
        old.status,
      )
    ) {
      return publicDigitization(old);
    }
    if (new Date(old.finalizeUntil) < this.clock()) {
      throw new ChatError(
        410,
        "upload_expired",
        "This upload expired. Start a new upload.",
      );
    }
    const { row, run } = await this.claim(user, old, "validating");
    const objectKey = `handwriting/originals/${user}/${id}/${run.id}`;
    let written = false;
    try {
      const policy = await this.policy(),
        data = await this.storage.download(row.uploadKey, {
          maxBytes: policy.maxBytes,
          expectedBytes: row.expectedBytes,
        });
      const result = await this.client.binary(
        "inspect-handwriting",
        data,
        row.mediaType,
      );
      if (
        result.sha256 !== digest(data) ||
        result.byte_count !== data.length ||
        !Number.isInteger(result.page_count) ||
        result.page_count < 1 ||
        result.page_count > policy.maxPages
      ) {
        throw new ChatError(
          503,
          "inspection_invalid",
          "This file could not be validated.",
        );
      }
      await this.storage.putValidated(objectKey, data, row.mediaType);
      written = true;
      const saved = await Digitization.findOneAndUpdate(
        {
          _id: id,
          user,
          "run.id": run.id,
          "run.leaseUntil": { $gt: this.clock() },
        },
        {
          $set: {
            objectKey,
            sha256: result.sha256,
            byteCount: data.length,
            pageCount: result.page_count,
            status: "uploaded",
            run: null,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      ).lean();
      if (!saved) {
        await this.storage.remove(objectKey).catch(() => {});
        throw new ChatError(
          409,
          "scan_changed",
          "This upload changed. Reload before continuing.",
        );
      }
      await this.storage.remove(row.uploadKey).catch(() => {});
      return publicDigitization(saved);
    } catch (e) {
      if (!written) {
        await Digitization.updateOne(
          { _id: id, user, "run.id": run.id },
          {
            $set: {
              status: "awaiting_upload",
              run: null,
              error:
                "Upload validation was interrupted. Retry or choose another file.",
            },
          },
        );
      }
      throw e;
    }
  }
  async extract(user, id) {
    const old = await this.owned(user, id);
    if (["draft", "saved", "saving"].includes(old.status)) {
      return publicDigitization(old);
    }
    if (!["uploaded", "extracting"].includes(old.status)) {
      invalid("Finish uploading the original first.");
    }
    const { row, run } = await this.claim(user, old, "extracting");
    try {
      await this.learning.enrichment.quota(user);
      const data = await this.storage.download(row.objectKey, {
        maxBytes: row.byteCount,
        expectedBytes: row.byteCount,
      });
      if (digest(data) !== row.sha256) {
        throw new Error("snapshot_changed");
      }
      const result = await this.client.binary(
        "transcribe",
        data,
        row.mediaType,
      );
      if (
        result.sha256 !== row.sha256 ||
        result.page_count !== row.pageCount ||
        !Array.isArray(result.pages) ||
        result.pages.length !== row.pageCount ||
        typeof result.title !== "string" ||
        !result.title.trim() ||
        result.title.length > 200 ||
        result.pages.some(
          (p, i) =>
            p.number !== i + 1 ||
            typeof p.text !== "string" ||
            p.text.length > 12000 ||
            !Array.isArray(p.uncertain) ||
            p.uncertain.length > 30 ||
            p.uncertain.some((v) => typeof v !== "string" || v.length > 1000),
        ) ||
        !result.pages.some((p) => p.text.trim()) ||
        !Array.isArray(result.warnings) ||
        result.warnings.length > 5 ||
        result.warnings.some((v) => typeof v !== "string" || v.length > 1000)
      ) {
        throw new Error("invalid_transcription");
      }
      const saved = await Digitization.findOneAndUpdate(
        {
          _id: id,
          user,
          "run.id": run.id,
          "run.leaseUntil": { $gt: this.clock() },
        },
        {
          $set: {
            status: "draft",
            title: result.title,
            pages: result.pages.map((p) => ({
              number: p.number,
              text: p.text,
              uncertain: p.uncertain,
            })),
            warnings: result.warnings,
            model: String(result.model || "").slice(0, 100),
            run: null,
          },
          $inc: { revision: 1 },
        },
        { new: true },
      ).lean();
      if (!saved) {
        throw new ChatError(
          409,
          "scan_changed",
          "This upload changed. Reload to continue.",
        );
      }
      return publicDigitization(saved);
    } catch (e) {
      await Digitization.updateOne(
        { _id: id, user, "run.id": run.id },
        {
          $set: {
            status: "uploaded",
            run: null,
            error:
              "Transcription could not finish. Your original is kept. Try again when ready.",
          },
        },
      );
      throw e;
    }
  }
  async edit(user, id, body) {
    exact(body, ["revision", "title", "pages", "courses", "book"]);
    const old = await this.owned(user, id);
    if (old.status !== "draft" || old.revision !== body.revision) {
      throw new ChatError(
        409,
        "scan_changed",
        "This draft changed. Reload before editing.",
      );
    }
    this.reviewFields(body, old);
    const associations = await courseFields(body, user, true);
    if (Object.hasOwn(body, "book")) {
      if (
        body.book !== null &&
        (!objectId(body.book) || !(await Book.exists({ _id: body.book, user })))
      ) {
        invalid("Choose a book from your own library.");
      }
      associations.book = body.book;
    }
    const saved = await Digitization.findOneAndUpdate(
      { _id: id, user, status: "draft", revision: old.revision },
      {
        $set: {
          title: body.title.trim(),
          ...associations,
          pages: body.pages.map((p, i) => ({
            number: i + 1,
            text: p.text,
            uncertain: old.pages[i].uncertain,
          })),
        },
        $inc: { revision: 1 },
      },
      { new: true },
    ).lean();
    if (!saved) {
      throw new ChatError(
        409,
        "scan_changed",
        "This draft changed. Reload before editing.",
      );
    }
    return publicDigitization(saved);
  }
  reviewFields(body, row) {
    if (
      typeof body.title !== "string" ||
      !body.title.trim() ||
      body.title.length > 200 ||
      !Array.isArray(body.pages) ||
      body.pages.length !== row.pageCount ||
      body.pages.some(
        (p, i) =>
          !p ||
          p.number !== i + 1 ||
          typeof p.text !== "string" ||
          p.text.length > 12000,
      ) ||
      !body.pages.some((p) => p.text.trim())
    ) {
      invalid("Review the title and text of each page.");
    }
  }
  async save(user, id, body) {
    if (body?.resume === true) {
      exact(body, ["resume", "confirmed"]);
      const row = await this.owned(user, id);
      if (
        body.confirmed !== true ||
        !row.saveDigest ||
        !["saving", "saved"].includes(row.status)
      ) {
        invalid("Review and confirm the note first.");
      }
      return this.finishNote(user, row);
    }
    exact(body, ["revision", "confirmed", "title", "pages", "courses", "book"]);
    const old = await this.owned(user, id);
    if (body.confirmed !== true) {
      invalid("Review the extracted text and explicitly confirm saving it.");
    }
    this.reviewFields(body, old);
    const saveDigest = digest(body);
    if (old.status === "saved") {
      if (old.saveDigest !== saveDigest) {
        throw new ChatError(
          409,
          "scan_changed",
          "This transcription is already saved. Edit its digital note instead.",
        );
      }
      return { noteId: String(old.noteId), duplicate: true };
    }
    if (
      (old.status === "saving" && old.saveDigest !== saveDigest) ||
      !["draft", "saving"].includes(old.status) ||
      old.revision !== body.revision
    ) {
      throw new ChatError(
        409,
        "scan_changed",
        "This draft changed. Review it before saving.",
      );
    }
    const associations = await courseFields(body, user);
    if (
      body.book !== null &&
      body.book !== undefined &&
      (!objectId(body.book) || !(await Book.exists({ _id: body.book, user })))
    ) {
      invalid("Choose a book from your own library.");
    }
    const fields = {
      title: body.title.trim(),
      content: body.pages
        .map((p) => `Page ${p.number}\n\n${p.text.trim()}`)
        .join("\n\n"),
      contentHtml: null,
      courses: associations.courses,
      book: body.book || null,
    };
    const accepted = await Digitization.findOneAndUpdate(
      {
        _id: id,
        user,
        revision: body.revision,
        status: { $in: ["draft", "saving"] },
        $or: [{ saveDigest: { $exists: false } }, { saveDigest }],
      },
      { $set: { status: "saving", accepted: fields, saveDigest } },
      { new: true },
    ).lean();
    if (!accepted) {
      throw new ChatError(
        409,
        "scan_changed",
        "This draft changed. Review it again.",
      );
    }
    return this.finishNote(user, accepted);
  }
  async finishNote(user, accepted) {
    if (accepted.status === "saved") {
      return { noteId: String(accepted.noteId), duplicate: true };
    }
    if (
      !(await Digitization.exists({
        _id: accepted._id,
        user,
        status: "saving",
        saveDigest: accepted.saveDigest,
      }))
    ) {
      throw new ChatError(
        409,
        "scan_changed",
        "This original was removed before the note could be saved.",
      );
    }
    try {
      await Note.create({
        _id: accepted.noteId,
        user,
        digitizationId: accepted._id,
        ...accepted.accepted,
      });
    } catch (e) {
      if (
        e.code !== 11000 ||
        !(await Note.exists({ _id: accepted.noteId, user }))
      ) {
        throw e;
      }
    }
    await Digitization.updateOne(
      {
        _id: accepted._id,
        user,
        status: "saving",
        saveDigest: accepted.saveDigest,
      },
      { $set: { status: "saved", accepted: null } },
    );
    return { noteId: String(accepted.noteId) };
  }
  async file(user, id) {
    const row = await this.owned(user, id);
    if (!row.objectKey) {
      invalid("Finish uploading this original first.");
    }
    return this.storage.signDownload(row.objectKey, 60);
  }
  async remove(user, id) {
    const row = await this.owned(user, id);
    await Digitization.updateOne(
      { _id: id, user },
      { $set: { status: "deleting", run: null } },
    );
    for (const key of new Set([row.uploadKey, row.objectKey].filter(Boolean))) {
      await this.storage.remove(key);
    }
    await Digitization.updateOne(
      { _id: id, user, status: "deleting" },
      { $set: { status: "deleted", pages: [], warnings: [], accepted: null } },
    );
  }
}

// Called by the existing indexing worker maintenance cycle. Never scans other bucket prefixes.
export async function maintainHandwriting(storage, now = new Date()) {
  let removed = 0;
  await Digitization.updateMany(
    {
      status: { $in: ["awaiting_upload", "validating"] },
      finalizeUntil: { $lt: now },
      $or: [{ run: null }, { "run.leaseUntil": { $lte: now } }],
    },
    { $set: { status: "deleting", run: null } },
  );
  const rows = await Digitization.find({
    status: { $in: ["uploaded", "draft", "saved", "deleting", "deleted"] },
    $or: [
      { reconciledAt: null },
      { reconciledAt: { $lt: new Date(now - 3600000) } },
    ],
  })
    .sort({ reconciledAt: 1 })
    .limit(5)
    .lean();
  for (const row of rows) {
    if (new Date(row.uploadExpiresAt) > new Date(now - 30000)) {
      continue;
    }
    const deleting = ["deleting", "deleted"].includes(row.status);
    try {
      const keys = new Set(
        [
          ...(deleting
            ? [row.uploadKey, row.objectKey]
            : [row.uploadKey !== row.objectKey ? row.uploadKey : null]),
        ].filter(Boolean),
      );
      if (storage.list) {
        for (const prefix of [
          `handwriting/pending/${row.user}/${row._id}/`,
          `handwriting/originals/${row.user}/${row._id}/`,
        ]) {
          for (const object of await storage.list(prefix)) {
            if (
              (deleting || object.key !== row.objectKey) &&
              object.modifiedAt < new Date(now - 240000)
            ) {
              keys.add(object.key);
            }
          }
        }
      }
      for (const key of keys) {
        await storage.remove(key);
        removed++;
      }
      await Digitization.updateOne(
        { _id: row._id, status: row.status },
        {
          $set: {
            reconciledAt: now,
            ...(deleting && {
              status: "deleted",
              pages: [],
              warnings: [],
              accepted: null,
            }),
          },
        },
      );
    } catch {
      /* A storage outage leaves the owned cleanup record retryable. */
    }
  }
  return removed;
}
