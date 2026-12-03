import { Router } from "express";
import { z } from "zod";
import { authenticate, requirePasswordChanged } from "../middleware/auth.js";
import { searchRecords } from "../services/globalSearch.js";
export function searchRoutes(config) {
  const router = Router();
  router.use(authenticate(config), requirePasswordChanged);
  router.get("/", async (req, res) => {
    const { q } = z
      .object({ q: z.string().trim().min(2).max(80) })
      .strict()
      .parse(req.query);
    res.json({ results: await searchRecords(req, q) });
  });
  return router;
}
