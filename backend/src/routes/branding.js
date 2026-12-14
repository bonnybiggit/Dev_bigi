import { Router } from "express";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { School } from "../models/School.js";
import { SchoolLogo } from "../models/SchoolLogo.js";
import { objectId } from "../validation/academic.js";
import { schoolBranding } from "../services/branding.js";
import { fail } from "../services/schoolConfiguration.js";
import { assertReplicaFresh } from "../services/cloudSync.js";
import { schoolCodeInput } from "../services/licenseProtocol.js";

export function brandingRoutes(config = {}) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  router.use((req, _res, next) => {
    z.object({}).strict().parse(req.query);
    next();
  });
  // Deliberately public identity only: required before authentication on school login pages.
  router.get("/installation", async (_req, res) => {
    // Never choose a tenant for a shared issuer or cloud receiver.
    if (
      config.CLOUD_SYNC_MODE === "receiver" ||
      config.LICENSE_MODE === "issuer" ||
      (config.LICENSE_MODE !== "verifier" && config.DESKTOP_MODE !== true)
    )
      return res.json({ school: null, schoolId: null });
    const installation = await School.db.db
      .collection("_desktopInstallation")
      .findOne({ _id: "installation" });
    let school;
    if (installation?.schoolId)
      school = await School.findOne({
        _id: installation.schoolId,
        status: "active",
      });
    else {
      const candidates = await School.find({ status: "active" }).limit(2);
      if (candidates.length === 1) school = candidates[0];
    }
    res.json({
      school: schoolBranding(school),
      schoolId: school ? String(school._id) : null,
    });
  });
  router.get("/schools/:schoolId", async (req, res) => {
    const identity = z
      .union([objectId, schoolCodeInput])
      .parse(req.params.schoolId);
    const school = await School.findOne({
      ...(identity.startsWith("SCH-")
        ? { schoolCode: identity }
        : { _id: identity }),
      status: "active",
    });
    if (!school) fail(404, "School branding not found.");
    await assertReplicaFresh(config, String(school._id));
    res.json({ school: schoolBranding(school), schoolId: String(school._id) });
  });
  router.get("/schools/:schoolId/logos/:logoId", async (req, res) => {
    const schoolId = objectId.parse(req.params.schoolId),
      logoId = objectId.parse(req.params.logoId);
    await assertReplicaFresh(config, schoolId);
    if (!(await School.exists({ _id: schoolId, status: "active" })))
      fail(404, "Logo not found.");
    const logo = await SchoolLogo.findOne({ _id: logoId, schoolId }).select(
      "+data",
    );
    if (!logo) fail(404, "Logo not found.");
    res
      .set({
        "Content-Type": logo.contentType,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "cross-origin",
      })
      .send(logo.data);
  });
  return router;
}
