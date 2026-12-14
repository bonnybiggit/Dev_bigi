// Intentionally excludes accounts, hashes, credentials, medical information,
// attachments and arbitrary nested snapshots. Owners must re-authorize each view.
const fields = {
  schools: [
    "name",
    "schoolCode",
    "address",
    "city",
    "country",
    "phone",
    "email",
  ],
  students: [
    "admissionNumber",
    "firstName",
    "middleName",
    "lastName",
    "arm",
    "status",
  ],
  staff: ["employeeId", "fullName", "category", "status"],
  academicsessions: ["name", "startDate", "endDate", "status"],
  academicterms: ["name", "startDate", "endDate", "status"],
  schoolclasses: ["name", "capacity", "status"],
  subjects: ["name", "code", "status"],
  invoices: [
    "reference",
    "studentName",
    "billedMinor",
    "paidMinor",
    "balanceMinor",
    "status",
  ],
  payments: ["reference", "studentName", "amountMinor", "paidOn", "status"],
  examinations: ["name", "className", "sessionName", "termName", "status"],
  timetableentries: ["className", "subjectName", "period", "day", "status"],
};
export function backupPreviewRecord(collection, row) {
  if (!fields[collection]) return null;
  return Object.fromEntries(
    fields[collection].flatMap((key) => {
      const value = row[key];
      if (value instanceof Date) return [[key, value.toISOString()]];
      if (typeof value === "string") return [[key, value.slice(0, 300)]];
      if (typeof value === "number" || typeof value === "boolean")
        return [[key, value]];
      if (value?._bsontype && typeof value.valueOf() === "number")
        return [[key, value.valueOf()]];
      return [];
    }),
  );
}
