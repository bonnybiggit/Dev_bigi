import { z } from "zod";
import { TimetableEntry, TimetableAudit } from "../models/Timetable.js";
import { AcademicSession } from "../models/AcademicSession.js";
import { AcademicTerm } from "../models/AcademicTerm.js";
import { SchoolClass } from "../models/SchoolClass.js";
import { Subject } from "../models/Subject.js";
import { Staff } from "../models/Staff.js";
import { TeacherAssignment } from "../models/TeacherAssignment.js";
import { objectId } from "../validation/academic.js";
import { fail, mutateConfiguration } from "./schoolConfiguration.js";
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const reasonInput = z.string().trim().min(3).max(500);
export const timetableInput = z
  .object({
    sessionId: objectId,
    termId: objectId,
    classId: objectId,
    arm: z.string().trim().max(20).default(""),
    kind: z.enum(["lesson", "break"]),
    day: z.number().int().min(1).max(7),
    period: z.string().trim().min(1).max(60),
    startTime: time,
    endTime: time,
    subjectId: objectId.nullable().default(null),
    staffId: objectId.nullable().default(null),
    status: z.enum(["active", "inactive"]).default("active"),
    reason: reasonInput,
  })
  .strict();
export const timetableFilters = z
  .object({ sessionId: objectId, termId: objectId })
  .strict();
const same = (a, b) => String(a) === String(b);
const minutes = (value) =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const clock = (value) =>
  `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
export const timetableView = (row) => ({
  _id: row._id,
  sessionId: row.sessionId,
  termId: row.termId,
  classId: row.classId,
  arm: row.arm,
  kind: row.kind,
  day: row.day,
  period: row.period,
  startTime: clock(row.startMinute),
  endTime: clock(row.endMinute),
  subjectId: row.subjectId,
  staffId: row.staffId,
  className: row.className,
  subjectName: row.subjectName,
  staffName: row.staffName,
  status: row.status,
  revision: row.revision,
});
export async function timetablePeriod(schoolId, input, transaction = null) {
  const [session, term] = await Promise.all([
    AcademicSession.findOne({ _id: input.sessionId, schoolId }).session(
      transaction,
    ),
    AcademicTerm.findOne({
      _id: input.termId,
      schoolId,
      sessionId: input.sessionId,
    }).session(transaction),
  ]);
  if (!session || !term) fail(404, "Academic session/term not found.");
  return { session, term };
}
async function assignmentMatches(staff, row, transaction) {
  if (staff.assignmentMode !== "explicit")
    return (
      staff.classIds.some((id) => same(id, row.classId)) &&
      staff.subjectIds.some((id) => same(id, row.subjectId))
    );
  return Boolean(
    await TeacherAssignment.exists({
      schoolId: row.schoolId,
      staffId: staff._id,
      sessionId: row.sessionId,
      $or: [{ termId: null }, { termId: row.termId }],
      classId: row.classId,
      arm: row.arm,
      kind: "teaching",
      subjectId: row.subjectId,
      status: "active",
    }).session(transaction),
  );
}
export async function timetableResources(row, transaction = null) {
  const schoolClass = await SchoolClass.findOne({
    _id: row.classId,
    schoolId: row.schoolId,
    status: "active",
  }).session(transaction);
  if (
    !schoolClass ||
    (schoolClass.arms.length
      ? !schoolClass.arms.includes(row.arm)
      : Boolean(row.arm)) ||
    schoolClass.inactiveArms.includes(row.arm)
  )
    return null;
  if (row.kind === "break")
    return { className: schoolClass.name, staffName: "", subjectName: "" };
  const [subject, staff] = await Promise.all([
    Subject.findOne({
      _id: row.subjectId,
      schoolId: row.schoolId,
      classId: row.classId,
      status: "active",
    }).session(transaction),
    Staff.findOne({
      _id: row.staffId,
      schoolId: row.schoolId,
      category: "teaching",
      status: "active",
    }).session(transaction),
  ]);
  if (!subject || !staff || !(await assignmentMatches(staff, row, transaction)))
    return null;
  return {
    className: schoolClass.name,
    subjectName: subject.name,
    staffName: staff.fullName,
  };
}
export async function saveTimetable(schoolId, actorId, input, id = null) {
  const startMinute = minutes(input.startTime),
    endMinute = minutes(input.endTime);
  if (startMinute >= endMinute)
    fail(400, "End time must be later than start time.");
  if (
    input.kind === "lesson"
      ? !input.subjectId || !input.staffId
      : input.subjectId || input.staffId
  )
    fail(
      400,
      "Lessons require a subject and teacher; breaks must not specify either.",
    );
  return mutateConfiguration(schoolId, async (transaction) => {
    const existing = id
      ? await TimetableEntry.findOne({ _id: id, schoolId }).session(transaction)
      : null;
    if (id && !existing) fail(404, "Timetable entry not found.");
    if (existing && existing.revision !== input.revision)
      fail(409, "Timetable changed. Reload before editing.");
    if (
      existing &&
      (!same(existing.sessionId, input.sessionId) ||
        !same(existing.termId, input.termId))
    )
      fail(
        400,
        "An entry cannot move to another academic period. Create a new entry instead.",
      );
    const { term } = await timetablePeriod(schoolId, input, transaction);
    const row = {
      schoolId,
      sessionId: input.sessionId,
      termId: input.termId,
      classId: input.classId,
      arm: input.arm,
      kind: input.kind,
      day: input.day,
      period: input.period,
      startMinute,
      endMinute,
      subjectId: input.subjectId,
      staffId: input.staffId,
      status: input.status,
    };
    const names = await timetableResources(row, transaction);
    if (!names)
      fail(
        400,
        "Choose an active class/arm, its active subject, and an active teacher assigned to that subject and academic period.",
      );
    if (row.status === "active") {
      // The school transaction serializes overlap checks across processes, including creates and reactivations.
      const overlappingTerms = await AcademicTerm.find({
        schoolId,
        startDate: { $lte: term.endDate },
        endDate: { $gte: term.startDate },
      })
        .select("_id")
        .session(transaction);
      const conflict = await TimetableEntry.findOne({
        schoolId,
        termId: { $in: overlappingTerms.map((t) => t._id) },
        ...(id ? { _id: { $ne: id } } : {}),
        day: row.day,
        status: "active",
        startMinute: { $lt: endMinute },
        endMinute: { $gt: startMinute },
        $or: [
          { classId: row.classId, arm: row.arm },
          ...(row.staffId ? [{ staffId: row.staffId }] : []),
        ],
      }).session(transaction);
      if (conflict)
        fail(
          409,
          same(conflict.classId, row.classId) && conflict.arm === row.arm
            ? "This class/arm already has a lesson or break during that time."
            : "This teacher is already scheduled during that time.",
          "TIMETABLE_CONFLICT",
        );
    }
    const before = existing ? timetableView(existing) : null;
    const saved = existing
      ? await existing
          .set({
            ...row,
            ...names,
            updatedBy: actorId,
            revision: existing.revision + 1,
          })
          .save({ session: transaction })
      : (
          await TimetableEntry.create(
            [{ ...row, ...names, createdBy: actorId, updatedBy: actorId }],
            { session: transaction },
          )
        )[0];
    await TimetableAudit.create(
      [
        {
          schoolId,
          timetableId: saved._id,
          sessionId: saved.sessionId,
          termId: saved.termId,
          actorId,
          action: existing ? "updated" : "created",
          reason: input.reason,
          before,
          after: timetableView(saved),
        },
      ],
      { session: transaction },
    );
    return timetableView(saved);
  });
}
export async function cancelTimetable(schoolId, actorId, id, input) {
  return mutateConfiguration(schoolId, async (transaction) => {
    const row = await TimetableEntry.findOne({ _id: id, schoolId }).session(
      transaction,
    );
    if (!row) fail(404, "Timetable entry not found.");
    if (row.revision !== input.revision)
      fail(409, "Timetable changed. Reload before cancelling.");
    const before = timetableView(row);
    row.status = "inactive";
    row.revision++;
    row.updatedBy = actorId;
    await row.save({ session: transaction });
    await TimetableAudit.create(
      [
        {
          schoolId,
          timetableId: row._id,
          sessionId: row.sessionId,
          termId: row.termId,
          actorId,
          action: "cancelled",
          reason: input.reason,
          before,
          after: timetableView(row),
        },
      ],
      { session: transaction },
    );
    return timetableView(row);
  });
}
export async function visibleTimetable(filter, { staffId = null } = {}) {
  const rows = await TimetableEntry.find({
    ...filter,
    status: "active",
    ...(staffId ? { staffId } : {}),
  }).sort({ day: 1, startMinute: 1, _id: 1 });
  const visible = [];
  for (const row of rows) {
    const names = await timetableResources(row);
    if (names) visible.push({ ...timetableView(row), ...names });
  }
  if (staffId && visible.length) {
    const groups = [
      ...new Map(
        visible.map((row) => [
          `${row.classId}:${row.arm}:${row.day}`,
          { classId: row.classId, arm: row.arm, day: row.day },
        ]),
      ).values(),
    ];
    for (const row of await TimetableEntry.find({
      ...filter,
      status: "active",
      kind: "break",
      $or: groups,
    })) {
      const names = await timetableResources(row);
      if (names) visible.push({ ...timetableView(row), ...names });
    }
  }
  return visible.sort(
    (a, b) =>
      a.day - b.day ||
      a.startTime.localeCompare(b.startTime) ||
      String(a._id).localeCompare(String(b._id)),
  );
}
