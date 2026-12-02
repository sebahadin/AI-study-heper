import express from "express";
import { Book, Course } from "../db.mjs";
import { requireAuth } from "../http.mjs";
import { courseFields } from "../course-materials.mjs";
import { BookCatalog } from "../integrations/book-catalog.mjs";
import { ChatError } from "../chat/policy.mjs";
import { exact, invalid } from "../learning/policy.mjs";
export function createBookDiscoveryRouter(
  catalog = new BookCatalog(),
  learning,
) {
  const router = express.Router();
  router.use(requireAuth);
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/suggestions", async (req, res) => {
    const course = req.query.course;
    if (
      course !== undefined &&
      (typeof course !== "string" || !/^[a-f0-9]{24}$/i.test(course))
    ) {
      invalid("Choose a course from your workspace.");
    }
    const selectedCourse = course
      ? await Course.findOne({ _id: course, user: req.user._id })
          .select("title")
          .lean()
      : null;
    if (course && !selectedCourse) {
      throw new ChatError(404, "course_not_found", "Course not found.");
    }
    const context = learning
      ? await learning.context(
          req.user._id,
          course ? { courses: [course] } : { library: true },
        )
      : null;
    const candidates = [
      ...(selectedCourse
        ? [{ label: selectedCourse.title, reason: "Your selected course" }]
        : []),
      ...(context?.interestTopics || []).map((label) => ({
        label,
        reason: "An interest you chose",
      })),
      ...(context?.attempts || []).flatMap((a) =>
        a.misses
          .slice(0, 1)
          .map((m) => ({
            label: m.topic,
            reason: "An idea to revisit from practice",
          })),
      ),
      ...(context?.chatTopics || [])
        .slice(0, 2)
        .map((label) => ({
          label,
          reason: "A recent study question or topic",
        })),
      ...(context?.resources || [])
        .filter((r) => r.type === "course")
        .slice(0, 3)
        .map((r) => ({ label: r.title, reason: "One of your courses" })),
    ];
    const unique = new Map(
      candidates
        .map((t) => ({ ...t, label: t.label.trim().slice(0, 160) }))
        .filter((t) => t.label)
        .map((t) => [t.label.toLowerCase(), t]),
    );
    res.json({
      topics: [...unique.values()].slice(0, 8),
      selectedCourse: selectedCourse?.title || null,
    });
  });
  router.get("/", async (req, res) =>
    res.json(await catalog.search(req.query.q)),
  );
  router.post("/save", async (req, res) => {
    exact(req.body, ["query", "key", "confirmed", "courses"]);
    if (req.body.confirmed !== true) {
      invalid("Review the book details before adding it to your library.");
    }
    const found = await catalog.search(req.body.query),
      selected = found.books.find((b) => b.key === req.body.key);
    if (!selected) {
      throw new ChatError(
        409,
        "catalog_changed",
        "Search again and review a current catalog result.",
      );
    }
    const fields = await courseFields(req.body, req.user._id);
    const existing = await Book.findOne({
      user: req.user._id,
      catalogKey: selected.key,
    }).lean();
    if (existing) {
      return res.json({ book: existing, duplicate: true });
    }
    try {
      const book = await Book.create({
        user: req.user._id,
        catalogKey: selected.key,
        title: selected.title,
        author: selected.authors.join(", "),
        category: "Reading",
        description: selected.reason,
        url: selected.href,
        ...fields,
      });
      res.status(201).json({ book });
    } catch (e) {
      if (e.code !== 11000) {
        throw e;
      }
      res.json({
        book: await Book.findOne({
          user: req.user._id,
          catalogKey: selected.key,
        }).lean(),
        duplicate: true,
      });
    }
  });
  router.use((error, _req, res, next) => {
    if (!(error instanceof ChatError)) {
      return next(error);
    }
    res.status(error.status).json({ error: error.message, code: error.code });
  });
  return router;
}
