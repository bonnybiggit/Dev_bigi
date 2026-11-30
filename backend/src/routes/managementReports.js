import { Router } from "express";
import { z } from "zod";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import {
  reportInput,
  managementReport,
  reportCsv,
} from "../services/managementReports.js";
export function managementReportRoutes() {
  const router = Router();
  router.get("/context", async (req, res) => {
    z.object({}).strict().parse(req.query);
    const schoolId = req.user.schoolId;
    const [sessions, terms, classes] = await Promise.all([
      AcademicSession.find({ schoolId }).select("name status"),
      AcademicTerm.find({ schoolId }).select("name sessionId status"),
      SchoolClass.find({ schoolId }).select("name arms inactiveArms status"),
    ]);
    res.json({ sessions, terms, classes });
  });
  router.get("/", async (req, res) =>
    res.json(await managementReport(req, reportInput.parse(req.query))),
  );
  router.get("/export.csv", async (req, res) => {
    const report = await managementReport(req, reportInput.parse(req.query));
    res
      .set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="management-${report.kind}-${report.generatedAt.slice(0, 10)}.csv"`,
        "X-Content-Type-Options": "nosniff",
      })
      .send(reportCsv(report));
  });
  return router;
}
