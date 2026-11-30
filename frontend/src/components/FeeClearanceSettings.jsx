import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
export default function FeeClearanceSettings({ student }) {
  const [terms, setTerms] = useState([]),
    [termId, setTerm] = useState(""),
    [data, setData] = useState(null),
    [enabled, setEnabled] = useState(false),
    [exempt, setExempt] = useState(false),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get("/school/terms")
      .then((r) => setTerms(r.data.records))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  const base = `/school/students/${student._id}/fee-clearance/${termId}`;
  useEffect(() => {
    let live = true;
    setData(null);
    setReason("");
    setError("");
    if (termId)
      api
        .get(base)
        .then((r) => {
          if (live) {
            setData(r.data);
            setEnabled(r.data.policy?.enabled || false);
            setExempt(r.data.policy?.exempt || false);
          }
        })
        .catch((e) => {
          if (live) setError(errorMessage(e));
        });
    return () => {
      live = false;
    };
  }, [base, termId]);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.put(base, { enabled, exempt, reason });
      const r = await api.get(base);
      setData(r.data);
      setReason("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel profile-panel">
      <h2>Result fee clearance</h2>
      <p>
        Optional for this child and term only. When enabled, a fully settled
        term invoice or an audited exemption is required for parent/student
        result viewing and printing. Attendance, balances and receipts stay
        available.
      </p>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      <label>
        Term
        <select
          disabled={busy}
          value={termId}
          onChange={(e) => setTerm(e.target.value)}
        >
          <option value="">Choose term</option>
          {terms.map((t) => (
            <option key={t._id} value={t._id}>
              {t.name} ({t.startDate?.slice(0, 10)})
            </option>
          ))}
        </select>
      </label>
      {data && (
        <form onSubmit={save}>
          <p>Current clearance: {data.clearance.status}</p>
          <label>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />{" "}
            Require fee clearance
          </label>
          <label>
            <input
              type="checkbox"
              checked={exempt}
              onChange={(e) => setExempt(e.target.checked)}
            />{" "}
            Grant exemption for this child and term
          </label>
          <label>
            Reason (required for every change)
            <input
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={3}
            />
          </label>
          <button
            className="btn primary"
            disabled={busy || reason.trim().length < 3}
          >
            Save clearance policy
          </button>
          <h3>Policy audit</h3>
          {data.audit.map((row) => (
            <p key={row._id}>
              {new Date(row.createdAt).toLocaleString()} — {row.reason} —
              required: {String(row.details?.after?.enabled)}, exempt:{" "}
              {String(row.details?.after?.exempt)}
            </p>
          ))}
        </form>
      )}
    </section>
  );
}
