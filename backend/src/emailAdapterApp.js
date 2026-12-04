import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { ZodError } from "zod";
import { sameSecret } from "./services/emailVerification.js";
import { ResendAdapter } from "./services/resendAdapter.js";

export function createEmailAdapterApp(
  config,
  { adapter = new ResendAdapter(config), healthy = () => true } = {},
) {
  if (
    typeof config.EMAIL_ADAPTER_TOKEN !== "string" ||
    config.EMAIL_ADAPTER_TOKEN.length < 32
  )
    throw new Error("Email adapter authentication must be configured.");
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet(), (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/health", (_req, res) =>
    res
      .status(healthy() ? 200 : 503)
      .json({ status: healthy() ? "ok" : "unavailable" }),
  );
  app.post(
    "/api/email/send",
    (req, res, next) => {
      if (
        !sameSecret(
          req.get("authorization"),
          `Bearer ${config.EMAIL_ADAPTER_TOKEN}`,
        )
      )
        return res
          .status(401)
          .json({ message: "Adapter authentication is required." });
      // Backend-only contract: no browser cookies, CORS or client credentials.
      if (req.get("origin"))
        return res
          .status(403)
          .json({ message: "Browser requests are not accepted." });
      if (!req.is("application/json"))
        return res.status(415).json({ message: "Use application/json." });
      next();
    },
    rateLimit({
      windowMs: 60000,
      limit: 120,
      keyGenerator: () => "adapter",
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
    express.json({ limit: "128kb" }),
    async (req, res) => res.json(await adapter.deliver(req.body)),
  );
  app.use((_req, res) =>
    res.status(404).json({ message: "Endpoint not found." }),
  );
  app.use((error, _req, res, _next) => {
    // Never log request bodies, provider errors, addresses, codes or credentials.
    if (error instanceof ZodError || error.type === "entity.parse.failed")
      return res.status(400).json({ message: "Invalid email request." });
    if (error.type === "entity.too.large")
      return res.status(413).json({ message: "Email request is too large." });
    if ([409, 503].includes(error.status)) {
      if (error.status === 503) res.set("Retry-After", "5");
      return res
        .status(error.status)
        .json({
          message: error.message,
          ...(error.code ? { code: error.code } : {}),
        });
    }
    res
      .status(503)
      .json({
        message: "Email delivery is unavailable. Retry the same request ID.",
      });
  });
  return app;
}
