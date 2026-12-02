import express from "express";
import { requireAuth } from "../http.mjs";
import { ChatError } from "../chat/policy.mjs";
import { DocumentError } from "../documents/errors.mjs";
import { exact } from "../learning/policy.mjs";
import { publicDigitization } from "../handwriting/service.mjs";
export function createHandwritingRouter(service) {
  const router = express.Router();
  router.use(requireAuth);
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/policy", async (_req, res) => res.json(await service.policy()));
  router.get("/", async (req, res) =>
    res.json(await service.list(req.user._id)),
  );
  router.post("/uploads", async (req, res) =>
    res.status(201).json(await service.begin(req.user._id, req.body)),
  );
  router.post("/from-document", async (req, res) =>
    res.status(201).json(await service.fromDocument(req.user._id, req.body)),
  );
  router.get("/:id", async (req, res) =>
    res.json({
      scan: publicDigitization(
        await service.owned(req.user._id, req.params.id),
      ),
    }),
  );
  router.get("/:id/file", async (req, res) =>
    res.redirect(302, await service.file(req.user._id, req.params.id)),
  );
  router.post("/:id/complete", async (req, res) => {
    exact(req.body, []);
    res.json({ scan: await service.complete(req.user._id, req.params.id) });
  });
  router.post("/:id/extract", async (req, res) => {
    exact(req.body, []);
    res.json({ scan: await service.extract(req.user._id, req.params.id) });
  });
  router.patch("/:id", async (req, res) =>
    res.json({
      scan: await service.edit(req.user._id, req.params.id, req.body),
    }),
  );
  router.post("/:id/save", async (req, res) =>
    res.json(await service.save(req.user._id, req.params.id, req.body)),
  );
  router.delete("/:id", async (req, res) => {
    await service.remove(req.user._id, req.params.id);
    res.status(204).end();
  });
  router.use((error, _req, res, next) => {
    if (!(error instanceof ChatError || error instanceof DocumentError)) {
      return next(error);
    }
    res.status(error.status).json({ error: error.message, code: error.code });
  });
  return router;
}
