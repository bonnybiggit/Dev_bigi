import mongoose from "mongoose";
import { z } from "zod";
import { Student } from "../models/Student.js";
import { Staff } from "../models/Staff.js";
import { Attendance } from "../models/Attendance.js";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Examination } from "../models/Examination.js";
import { ReportCard } from "../models/Result.js";
import { HomeworkAssignment, HomeworkSubmission } from "../models/Homework.js";
import { summarize } from "./attendance.js";
import { financialReport } from "./finance.js";
import { schoolBranding } from "./branding.js";
import { objectId } from "../validation/academic.js";
import { fail } from "./schoolConfiguration.js";
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(value);
    return (
      Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value
    );
  }, "Use a real YYYY-MM-DD calendar date");
export const reportInput = z
  .object({
    kind: z
      .enum([
        "students",
        "staff",
        "attendance",
        "finance",
        "results",
        "homework",
      ])
      .default("students"),
    sessionId: objectId.optional(),
    termId: objectId.optional(),
    classId: objectId.optional(),
    arm: z.string().trim().max(20).optional(),
    from: day.optional(),
    to: day.optional(),
    status: z
      .enum(["all", "active", "inactive", "archived", "paid", "outstanding"])
      .default("all"),
    attendanceKind: z.enum(["student", "staff"]).default("student"),
    staffCategory: z.enum(["all", "teaching", "non_teaching"]).default("all"),
    groupBy: z.enum(["class", "term", "category"]).default("class"),
  })
  .strict();
const oid = (value) => new mongoose.Types.ObjectId(value),
  same = (a, b) => String(a) === String(b);
const column = (key, label, type = "integer") => ({ key, label, type });
const groupColumn = column("group", "Group", "text");
const percent = (value, total) =>
  total ? Math.round((value / total) * 10000) / 100 : null;
const sortRows = (rows) =>
  rows.sort((a, b) => a.group.localeCompare(b.group, "en", { numeric: true }));
async function context(schoolId, input) {
  if (Boolean(input.from) !== Boolean(input.to))
    fail(400, "Supply both From and To dates.");
  if (input.from && input.from > input.to)
    fail(400, "From must not follow To.");
  const academic =
    !["students", "staff"].includes(input.kind) &&
    !(input.kind === "attendance" && input.attendanceKind === "staff");
  if (!academic && input.termId)
    fail(400, "This report does not support a term filter.");
  if (
    input.kind === "staff" &&
    (input.sessionId || input.classId || input.arm !== undefined)
  )
    fail(
      400,
      "Staff reports use employment dates, category and status, not student academic placement.",
    );
  if (
    input.kind === "attendance" &&
    input.attendanceKind === "staff" &&
    (input.sessionId || input.classId || input.arm !== undefined)
  )
    fail(400, "Staff attendance does not use student placement filters.");
  if (input.kind !== "staff" && input.staffCategory !== "all")
    fail(400, "Staff category applies only to staff reports.");
  if (input.kind !== "attendance" && input.attendanceKind !== "student")
    fail(400, "Attendance kind applies only to attendance reports.");
  if (input.kind !== "finance" && input.groupBy !== "class")
    fail(400, "Grouping options apply only to finance reports.");
  if (input.kind === "finance" && (input.from || input.arm !== undefined))
    fail(
      400,
      "Finance summaries use invoice academic periods and classes; date/arm filters are not supported.",
    );
  const allowed =
    input.kind === "students"
      ? ["all", "active", "inactive", "archived"]
      : input.kind === "staff"
        ? ["all", "active", "inactive"]
        : input.kind === "finance"
          ? ["all", "paid", "outstanding"]
          : ["all"];
  if (!allowed.includes(input.status))
    fail(400, "Status is not supported for this report.");
  if (input.arm !== undefined && !input.classId)
    fail(400, "Select a class before filtering an arm.");
  const [session, term, schoolClass, classes] = await Promise.all([
    input.sessionId
      ? AcademicSession.findOne({ _id: input.sessionId, schoolId })
      : null,
    input.termId ? AcademicTerm.findOne({ _id: input.termId, schoolId }) : null,
    input.classId
      ? SchoolClass.findOne({ _id: input.classId, schoolId })
      : null,
    SchoolClass.find({ schoolId }).select("name"),
  ]);
  if (
    (input.sessionId && !session) ||
    (input.termId && !term) ||
    (input.classId && !schoolClass)
  )
    fail(404, "Report filter not found.");
  if (term && session && !same(term.sessionId, session._id))
    fail(400, "Term must belong to the selected session.");
  const effectiveSession =
    session ||
    (term
      ? await AcademicSession.findOne({ _id: term.sessionId, schoolId })
      : null);
  if (term && !effectiveSession) fail(404, "Academic session not found.");
  const filter = {
    schoolId: oid(schoolId),
    ...(effectiveSession ? { sessionId: effectiveSession._id } : {}),
    ...(schoolClass ? { classId: schoolClass._id } : {}),
    ...(input.arm !== undefined ? { arm: input.arm } : {}),
  };
  let from = input.from ? new Date(input.from) : null,
    to = input.to ? new Date(input.to) : null;
  if (term && input.kind === "attendance") {
    from = from && from > term.startDate ? from : term.startDate;
    to = to && to < term.endDate ? to : term.endDate;
  }
  const dateMatch = from
    ? { $gte: from, $lt: new Date(to.getTime() + 86400000) }
    : null;
  const emptyRange = Boolean(from && to && from > to);
  if (emptyRange) filter._id = null;
  const placement =
    input.kind !== "staff" &&
    !(input.kind === "attendance" && input.attendanceKind === "staff");
  return {
    filter,
    term,
    dateMatch,
    emptyRange,
    classes: new Map(classes.map((c) => [String(c._id), c.name])),
    labels: {
      session: placement
        ? effectiveSession?.name || "All sessions"
        : "Not applicable",
      term: academic ? term?.name || "All terms" : "Not applicable",
      class: placement ? schoolClass?.name || "All classes" : "Not applicable",
      arm:
        placement && input.kind !== "finance"
          ? input.arm === undefined
            ? "All arms"
            : input.arm || "No arm"
          : "Not applicable",
      from: emptyRange
        ? input.from || ""
        : from?.toISOString().slice(0, 10) || "",
      to: emptyRange ? input.to || "" : to?.toISOString().slice(0, 10) || "",
      status: input.status,
      groupBy: input.kind === "finance" ? input.groupBy : "Not applicable",
      staffCategory:
        input.kind === "staff" ? input.staffCategory : "Not applicable",
      attendanceKind:
        input.kind === "attendance" ? input.attendanceKind : "Not applicable",
    },
  };
}
const classLabel = (row, ctx) =>
  `${row.name || ctx.classes.get(String(row._id.classId)) || "Unavailable class"}${row._id.arm ? " / " + row._id.arm : ""}`;
const counts = (field, values) =>
  Object.fromEntries(
    values.map((value) => [
      value,
      { $sum: { $cond: [{ $eq: ["$" + field, value] }, 1, 0] } },
    ]),
  );
export async function managementReport(req, input) {
  const schoolId = req.user.schoolId,
    ctx = await context(schoolId, input),
    filter = ctx.filter;
  let rows = [],
    totals = {},
    columns = [],
    title = "",
    notes = [];
  if (input.kind === "students") {
    title = "Student enrolment";
    if (input.status !== "all") filter.status = input.status;
    if (ctx.dateMatch) filter.admissionDate = ctx.dateMatch;
    const groups = await Student.aggregate([
      { $match: filter },
      {
        $group: {
          _id: { classId: "$classId", arm: "$arm" },
          total: { $sum: 1 },
          ...counts("status", ["active", "inactive", "archived"]),
        },
      },
    ]);
    rows = groups.map((row) => ({
      group: classLabel(row, ctx),
      total: row.total,
      active: row.active,
      inactive: row.inactive,
      archived: row.archived,
    }));
    totals = { total: 0, active: 0, inactive: 0, archived: 0 };
    for (const row of rows)
      for (const key of Object.keys(totals)) totals[key] += row[key];
    columns = [
      groupColumn,
      column("total", "Students"),
      column("active", "Active"),
      column("inactive", "Inactive"),
      column("archived", "Archived"),
    ];
    notes = [
      "Current student placement/status. Date filters use admission date; this is not a historical enrolment census.",
    ];
  } else if (input.kind === "staff") {
    title = "Staff profile summary";
    if (input.status !== "all") filter.status = input.status;
    if (input.staffCategory !== "all") filter.category = input.staffCategory;
    if (ctx.dateMatch) filter.employmentDate = ctx.dateMatch;
    const groups = await Staff.aggregate([
      { $match: filter },
      {
        $group: {
          _id: { department: "$department", category: "$category" },
          total: { $sum: 1 },
          ...counts("status", ["active", "inactive"]),
        },
      },
    ]);
    rows = groups.map((r) => ({
      group: `${r._id.department} / ${r._id.category.replace("_", " ")}`,
      total: r.total,
      active: r.active,
      inactive: r.inactive,
    }));
    totals = { total: 0, active: 0, inactive: 0 };
    for (const row of rows)
      for (const key of Object.keys(totals)) totals[key] += row[key];
    columns = [
      groupColumn,
      column("total", "Staff"),
      column("active", "Active"),
      column("inactive", "Inactive"),
    ];
    notes = [
      "Current staff profiles, grouped by department/category. Dates use employment date; no contact or payroll details are exported.",
    ];
  } else if (input.kind === "attendance") {
    title =
      input.attendanceKind === "staff"
        ? "Staff attendance"
        : "Student attendance";
    filter.kind = input.attendanceKind;
    if (ctx.dateMatch) filter.date = ctx.dateMatch;
    const groups = await Attendance.aggregate([
      { $match: filter },
      { $sort: { date: -1 } },
      {
        $group: {
          _id:
            input.attendanceKind === "staff"
              ? { category: "$category" }
              : { classId: "$classId", arm: "$arm" },
          name: { $first: "$className" },
          ...counts("status", ["present", "absent", "late", "excused"]),
        },
      },
    ]);
    const all = { present: 0, absent: 0, late: 0, excused: 0 };
    rows = groups.map((r) => {
      for (const key of Object.keys(all)) all[key] += r[key];
      return {
        group:
          input.attendanceKind === "staff"
            ? r._id.category || "Unspecified category"
            : classLabel(r, ctx),
        ...summarize({
          present: r.present,
          absent: r.absent,
          late: r.late,
          excused: r.excused,
        }),
      };
    });
    totals = summarize(all);
    columns = [
      groupColumn,
      column("totalRecorded", "Recorded observations"),
      column("present", "Present"),
      column("absent", "Absent"),
      column("late", "Late"),
      column("excused", "Excused"),
      column("attendancePercentage", "Attendance %", "percent"),
    ];
    notes = [
      "Uses historical attendance placement and recorded observations only. Unmarked days are not absences; excused observations are excluded from the percentage denominator. Term and date ranges are intersected.",
    ];
  } else if (input.kind === "finance") {
    title = "Invoice finance summary";
    const report = await financialReport(schoolId, {
      sessionId: filter.sessionId ? String(filter.sessionId) : "",
      termId: input.termId || "",
      classId: input.classId || "",
      search: "",
      status: input.status === "all" ? "" : input.status,
      page: 1,
      limit: 1,
    });
    rows = report[
      { class: "byClass", term: "byTerm", category: "byCategory" }[
        input.groupBy
      ]
    ].map(({ id: _id, name, ...values }) => ({
      group: name || "Unnamed group",
      ...values,
    }));
    totals = report.totals;
    columns = [
      groupColumn,
      ...[
        "billedMinor",
        "discountMinor",
        "adjustmentMinor",
        "paidMinor",
        "balanceMinor",
      ].map((key, i) =>
        column(
          key,
          [
            "Billed (NGN)",
            "Discounts (NGN)",
            "Adjustments (NGN)",
            "Net paid (NGN)",
            "Balance (NGN)",
          ][i],
          "money",
        ),
      ),
    ];
    notes = [
      `Reuses the existing invoice financial report and exact minor-unit ledger totals (${report.total} invoices). Includes current net payments/reversals and adjustments, not cash collected during a calendar date range. Negative adjustments remain signed.`,
    ];
  } else if (input.kind === "results") {
    title = "Published academic results";
    const examFilter = { ...filter, status: "published" };
    delete examFilter.arm;
    if (ctx.term) examFilter.termId = ctx.term._id;
    const exams = await Examination.find(examFilter).select(
      "_id publicationNumber classId className",
    );
    const byExam = new Map(exams.map((e) => [String(e._id), e]));
    const cardFilter = {
      schoolId: oid(schoolId),
      $or: exams
        .map((e) => ({
          examinationId: e._id,
          publication: e.publicationNumber,
        }))
        .concat([{ _id: null }]),
      ...(input.arm !== undefined
        ? { "snapshot.arm": input.arm === "" ? { $in: ["", null] } : input.arm }
        : {}),
    };
    if (ctx.dateMatch) cardFilter.createdAt = ctx.dateMatch;
    const cards = await ReportCard.find(cardFilter).select(
      "examinationId snapshot.arm snapshot.className snapshot.overallAverageHundredths",
    );
    const groups = new Map();
    for (const card of cards) {
      const exam = byExam.get(String(card.examinationId));
      if (!exam) continue;
      const arm = card.snapshot.arm || "",
        key = String(exam.classId) + ":" + arm;
      const r = groups.get(key) || {
        group: `${card.snapshot.className || exam.className || ctx.classes.get(String(exam.classId)) || "Unavailable class"}${arm ? " / " + arm : ""}`,
        reports: 0,
        scoredReports: 0,
        sum: 0,
        highest: null,
        lowest: null,
      };
      r.reports++;
      const score = card.snapshot.overallAverageHundredths;
      if (Number.isFinite(score) && score >= 0 && score <= 10000) {
        r.scoredReports++;
        r.sum += score;
        r.highest = r.highest === null ? score : Math.max(r.highest, score);
        r.lowest = r.lowest === null ? score : Math.min(r.lowest, score);
      }
      groups.set(key, r);
    }
    const all = {
      reports: 0,
      scoredReports: 0,
      sum: 0,
      highest: null,
      lowest: null,
    };
    const finish = (r) => ({
      group: r.group,
      reports: r.reports,
      scoredReports: r.scoredReports,
      averagePercent: r.scoredReports
        ? Math.round(r.sum / r.scoredReports) / 100
        : null,
      highestPercent: r.highest === null ? null : r.highest / 100,
      lowestPercent: r.lowest === null ? null : r.lowest / 100,
    });
    for (const r of groups.values()) {
      all.reports += r.reports;
      all.scoredReports += r.scoredReports;
      all.sum += r.sum;
      if (r.highest !== null)
        all.highest =
          all.highest === null ? r.highest : Math.max(all.highest, r.highest);
      if (r.lowest !== null)
        all.lowest =
          all.lowest === null ? r.lowest : Math.min(all.lowest, r.lowest);
    }
    rows = [...groups.values()].map(finish);
    totals = finish(all);
    delete totals.group;
    columns = [
      groupColumn,
      column("reports", "Current report cards"),
      column("scoredReports", "Scored cards"),
      column("averagePercent", "Mean average %", "percent"),
      column("highestPercent", "Highest %", "percent"),
      column("lowestPercent", "Lowest %", "percent"),
    ];
    notes = [
      "Only each published examination's current publication is included. Dates use report-card publication timestamps. A student appearing in several examinations contributes several report cards; averages are over scored cards, not class means. No pass threshold is assumed.",
    ];
  } else {
    title = "Homework completion";
    if (ctx.term) filter.termId = ctx.term._id;
    if (ctx.dateMatch) filter.deadline = ctx.dateMatch;
    filter.status = { $in: ["published", "closed"] };
    const assignments = await HomeworkAssignment.find(filter).select(
      "_id classId arm className cohortIds",
    );
    const byId = new Map(assignments.map((a) => [String(a._id), a]));
    const groups = new Map();
    for (const a of assignments) {
      const key = String(a.classId) + ":" + a.arm;
      const r = groups.get(key) || {
        group: `${a.className || ctx.classes.get(String(a.classId)) || "Unavailable class"}${a.arm ? " / " + a.arm : ""}`,
        assignments: 0,
        expected: 0,
        submitted: 0,
        graded: 0,
        returned: 0,
        late: 0,
      };
      r.assignments++;
      r.expected += a.cohortIds.length;
      groups.set(key, r);
    }
    for (const s of await HomeworkSubmission.find({
      schoolId: oid(schoolId),
      homeworkId: { $in: assignments.map((a) => a._id) },
    }).select("homeworkId studentId status late")) {
      const a = byId.get(String(s.homeworkId));
      if (!a || !a.cohortIds.some((id) => same(id, s.studentId))) continue;
      const r = groups.get(String(a.classId) + ":" + a.arm);
      r.submitted++;
      if (s.status === "graded") r.graded++;
      if (s.status === "returned") r.returned++;
      if (s.late) r.late++;
    }
    totals = {
      assignments: 0,
      expected: 0,
      submitted: 0,
      graded: 0,
      returned: 0,
      late: 0,
    };
    for (const r of groups.values())
      for (const key of Object.keys(totals)) totals[key] += r[key];
    const finish = (r) => ({
      ...r,
      missing: Math.max(0, r.expected - r.submitted),
      completionPercentage: percent(r.submitted, r.expected),
    });
    rows = [...groups.values()].map(finish);
    totals = finish(totals);
    columns = [
      groupColumn,
      column("assignments", "Published/closed assignments"),
      column("expected", "Recipient-assignment pairs"),
      column("submitted", "Submissions"),
      column("missing", "Not submitted"),
      column("graded", "Graded"),
      column("returned", "Returned"),
      column("late", "Late"),
      column("completionPercentage", "Submission %", "percent"),
    ];
    notes = [
      "Dates filter assignment deadlines. Counts use publication recipient snapshots and each recipient's latest submission, including returned work; draft assignments are excluded. These are student-assignment pairs, not unique students.",
    ];
  }
  if (ctx.emptyRange)
    notes.push(
      "The selected dates do not overlap the selected term; no observations are included.",
    );
  if (rows.length > 10000)
    fail(
      422,
      "Too many report groups. Narrow the filters; results have not been truncated.",
    );
  return {
    kind: input.kind,
    title,
    school: {
      ...schoolBranding(req.school),
      schoolCode: req.school.schoolCode,
    },
    generatedAt: new Date().toISOString(),
    filters: ctx.labels,
    columns,
    rows: sortRows(rows),
    totals,
    notes,
    rowCount: rows.length,
  };
}
export function decimalMoney(value) {
  const amount = BigInt(value),
    absolute = amount < 0n ? -amount : amount;
  return `${amount < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}
function csvCell(value, type = "text") {
  let text =
    value == null ? "" : type === "money" ? decimalMoney(value) : String(value);
  if (type === "text") {
    let start = 0;
    while (
      start < text.length &&
      (text[start].trim() === "" || text.charCodeAt(start) < 32)
    )
      start++;
    if (/^[=+@-]/.test(text.slice(start))) text = "'" + text;
  }
  return '"' + text.replace(/"/g, '""') + '"';
}
export function reportCsv(report) {
  const metadata = [
    report.title,
    report.school.name,
    report.filters.session,
    report.filters.term,
    report.filters.class,
    report.filters.arm,
    report.filters.from,
    report.filters.to,
    report.filters.status,
    report.filters.staffCategory,
    report.filters.attendanceKind,
    report.filters.groupBy,
    report.generatedAt,
  ];
  const header = [
    "Report",
    "School",
    "Session filter",
    "Term filter",
    "Class filter",
    "Arm filter",
    "From",
    "To",
    "Status filter",
    "Staff category filter",
    "Attendance kind",
    "Finance grouping",
    "Generated at",
    ...report.columns.map((c) => c.label),
  ];
  return (
    "\ufeff" +
    [
      header.map((v) => csvCell(v)).join(","),
      ...report.rows.map((row) =>
        [
          ...metadata.map((v) => csvCell(v)),
          ...report.columns.map((c) => csvCell(row[c.key], c.type)),
        ].join(","),
      ),
    ].join("\r\n") +
    "\r\n"
  );
}
