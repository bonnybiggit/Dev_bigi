import { FeeClearance } from "../models/ParentPortal.js";
import { Invoice } from "../models/Finance.js";
// Compute from the current ledger on every read: payments unlock and reversals relock.
export async function feeClearance(schoolId, studentId, sessionId, termId) {
  const policy = await FeeClearance.findOne({
    schoolId,
    studentId,
    sessionId,
    termId,
  });
  if (!policy?.enabled) return { allowed: true, status: "not_required" };
  if (policy.exempt) return { allowed: true, status: "exempt" };
  const invoices = await Invoice.find({
    schoolId,
    studentId,
    sessionId,
    termId,
  }).select("balanceMinor");
  const balanceMinor = invoices.reduce((sum, row) => sum + row.balanceMinor, 0);
  const allowed =
    invoices.length > 0 && invoices.every((row) => row.balanceMinor <= 0);
  return {
    allowed,
    status: allowed
      ? "cleared"
      : invoices.length
        ? "outstanding"
        : "awaiting_invoice",
    balanceMinor,
  };
}
