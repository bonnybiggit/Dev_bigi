import { Student } from "../models/Student.js";
import { Staff } from "../models/Staff.js";
import { Guardian } from "../models/Guardian.js";
import { StudentGuardian } from "../models/StudentGuardian.js";
import { Payment } from "../models/Finance.js";
import { assignmentStudentScope } from "./teacherAccess.js";

const fullName = (row) =>
  [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ");
export async function searchRecords(
  req,
  query,
  models = { Student, Staff, Guardian, StudentGuardian, Payment },
) {
  const { role, schoolId } = req.user;
  if (
    !schoolId ||
    !["school_admin", "teacher", "parent", "student"].includes(role)
  )
    return [];
  const words = query
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const matching = (fields) => ({
    $and: words.map((word) => ({
      $or: fields.map((field) => ({
        [field]: { $regex: word, $options: "i" },
      })),
    })),
  });
  const find = (model, scope, fields, select) =>
    model
      .find({ $and: [{ schoolId }, scope, matching(fields)] })
      .select(select)
      .sort({ _id: 1 })
      .limit(5)
      .lean();
  let scope = {};
  if (role === "teacher")
    scope = req.teacherAccess
      ? { status: "active", ...assignmentStudentScope(req.teacherAccess) }
      : { classId: { $in: req.teacher.classIds } };
  if (role === "parent") {
    const links = await models.StudentGuardian.find({
      schoolId,
      guardianId: req.guardian._id,
      isActive: true,
      portalVerified: true,
    })
      .select("studentId")
      .lean();
    scope = {
      _id: { $in: links.map((row) => row.studentId) },
      status: "active",
    };
  }
  if (role === "student") scope = { _id: req.user.studentId, status: "active" };
  const tasks = [
    find(
      models.Student,
      scope,
      ["firstName", "middleName", "lastName", "admissionNumber"],
      "firstName middleName lastName admissionNumber",
    ).then((rows) =>
      rows.map((row) => ({
        id: String(row._id),
        type: "Student",
        label: fullName(row),
        detail: row.admissionNumber,
        path:
          role === "school_admin"
            ? `/school/students/${row._id}`
            : role === "teacher"
              ? `/teacher/students/${row._id}`
              : role === "parent"
                ? `/parent/children/${row._id}/profile`
                : "/student/profile",
      })),
    ),
  ];
  if (role === "school_admin") {
    tasks.push(
      find(
        models.Staff,
        {},
        ["fullName", "employeeId", "email"],
        "fullName employeeId category",
      ).then((rows) =>
        rows.map((row) => ({
          id: String(row._id),
          type: row.category === "teaching" ? "Teacher" : "Staff",
          label: row.fullName,
          detail: row.employeeId,
          path: `/school/staff?record=${row._id}`,
        })),
      ),
    );
    tasks.push(
      find(
        models.Guardian,
        {},
        ["fullName", "email", "primaryPhone"],
        "fullName",
      ).then((rows) =>
        rows.map((row) => ({
          id: String(row._id),
          type: "Parent",
          label: row.fullName,
          detail: "Parent / guardian",
          path: `/school/guardians/${row._id}`,
        })),
      ),
    );
  }
  if (
    role === "school_admin" ||
    role === "parent" ||
    (role === "student" && req.school.studentFinanceEnabled === true)
  ) {
    let receiptScope = { status: "posted" };
    if (role !== "school_admin") {
      // Resolve active, verified students again for financial scope; never accept client IDs.
      const children = await models.Student.find({ schoolId, ...scope })
        .select("_id")
        .lean();
      receiptScope.studentId = { $in: children.map((row) => row._id) };
    }
    tasks.push(
      find(
        models.Payment,
        receiptScope,
        ["reference", "studentName", "admissionNumber"],
        "reference studentId",
      ).then((rows) =>
        rows.map((row) => ({
          id: String(row._id),
          type: "Receipt",
          label: row.reference,
          detail: "Receipt",
          path:
            role === "school_admin"
              ? `/school/finance/receipts/${row._id}`
              : role === "parent"
                ? `/parent/children/${row.studentId}/fees/receipts/${row._id}`
                : `/student/fees/receipts/${row._id}`,
        })),
      ),
    );
  }
  return (await Promise.all(tasks)).flat();
}
