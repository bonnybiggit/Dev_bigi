import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { money } from "../lib/finance";
import SchoolIdentity from "../components/SchoolIdentity";
const kinds = {
  students: "Student enrolment",
  staff: "Staff profiles",
  attendance: "Attendance",
  finance: "Finance",
  results: "Published results",
  homework: "Homework completion",
};
const defaults = (kind) => ({
  kind,
  sessionId: "",
  termId: "",
  classId: "",
  arm: "*",
  from: "",
  to: "",
  status: "all",
  attendanceKind: "student",
  staffCategory: "all",
  groupBy: "class",
});
const params = (values) =>
  Object.fromEntries(
    Object.entries(values).filter(
      ([key, value]) =>
        (value !== "" || key === "arm") &&
        !(key === "arm" && value === "*") &&
        !(key === "attendanceKind" && values.kind !== "attendance") &&
        !(key === "staffCategory" && values.kind !== "staff") &&
        !(key === "groupBy" && values.kind !== "finance"),
    ),
  );
const display = (value, type) =>
  value === null || value === undefined
    ? "—"
    : type === "money"
      ? money(value)
      : type === "percent"
        ? `${Number(value).toFixed(2)}%`
        : Number.isFinite(value)
          ? value.toLocaleString()
          : String(value);
export default function ManagementReports() {
  const [context, setContext] = useState(null),
    [filters, setFilters] = useState(defaults("students")),
    [data, setData] = useState(null),
    [loaded, setLoaded] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get("/school/reports/context")
      .then((r) => {
        if (live) setContext(r.data);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, []);
  const update = (key, value) =>
    setFilters((previous) => ({ ...previous, [key]: value }));
  async function run(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setData(null);
    try {
      const query = params(filters);
      const r = await api.get("/school/reports", { params: query });
      setData(r.data);
      setLoaded(query);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function csv() {
    setBusy(true);
    setError("");
    try {
      const r = await api.get("/school/reports/export.csv", {
        params: loaded,
        responseType: "blob",
      });
      const url = URL.createObjectURL(r.data),
        a = document.createElement("a");
      a.href = url;
      a.download = `management-${data.kind}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const staffOnly =
      filters.kind === "staff" ||
      (filters.kind === "attendance" && filters.attendanceKind === "staff"),
    academic = !staffOnly,
    hasTerm = academic && filters.kind !== "students",
    hasDates = filters.kind !== "finance",
    hasArm = academic && filters.kind !== "finance";
  return (
    <div className="management-workspace">
      <div className="page-heading no-print">
        <div>
          <div className="eyebrow">SCHOOL MANAGEMENT</div>
          <h1>Reports & Analytics</h1>
          <p>
            School Administrator summaries from existing records. Apply filters
            before printing or exporting.
          </p>
        </div>
        <div className="parent-child-nav">
          <button
            className="btn primary"
            disabled={!data || busy}
            onClick={() => window.print()}
          >
            Print A4 / Save PDF
          </button>
          <button
            className="btn secondary"
            disabled={!data || busy}
            onClick={csv}
          >
            Export all groups CSV
          </button>
        </div>
      </div>
      {error && (
        <p className="alert error no-print" role="alert">
          {error}
        </p>
      )}
      {!context && !error && <p role="status">Loading report filters...</p>}
      {context && (
        <section className="panel no-print">
          <form onSubmit={run}>
            <div className="timetable-filters">
              <label>
                Report
                <select
                  disabled={busy}
                  value={filters.kind}
                  onChange={(e) => {
                    setFilters(defaults(e.target.value));
                  }}
                >
                  {Object.entries(kinds).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {filters.kind === "attendance" && (
                <label>
                  Attendance records
                  <select
                    value={filters.attendanceKind}
                    disabled={busy}
                    onChange={(e) =>
                      setFilters({
                        ...defaults("attendance"),
                        attendanceKind: e.target.value,
                      })
                    }
                  >
                    <option value="student">Students</option>
                    <option value="staff">Staff</option>
                  </select>
                </label>
              )}
              {academic && (
                <>
                  <label>
                    Academic session
                    <select
                      disabled={busy}
                      value={filters.sessionId}
                      onChange={(e) =>
                        setFilters({
                          ...filters,
                          sessionId: e.target.value,
                          termId: "",
                        })
                      }
                    >
                      <option value="">All sessions</option>
                      {context.sessions.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {hasTerm && (
                    <label>
                      Term
                      <select
                        disabled={busy}
                        value={filters.termId}
                        onChange={(e) => update("termId", e.target.value)}
                      >
                        <option value="">All terms</option>
                        {context.terms
                          .filter(
                            (t) =>
                              !filters.sessionId ||
                              t.sessionId === filters.sessionId,
                          )
                          .map((t) => (
                            <option key={t._id} value={t._id}>
                              {
                                context.sessions.find(
                                  (s) => s._id === t.sessionId,
                                )?.name
                              }{" "}
                              / {t.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Class
                    <select
                      disabled={busy}
                      value={filters.classId}
                      onChange={(e) =>
                        setFilters({
                          ...filters,
                          classId: e.target.value,
                          arm: "*",
                        })
                      }
                    >
                      <option value="">All classes</option>
                      {context.classes.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {hasArm && filters.classId && (
                    <label>
                      Arm
                      <select
                        disabled={busy}
                        value={filters.arm}
                        onChange={(e) => update("arm", e.target.value)}
                      >
                        <option value="*">All arms</option>
                        {(context.classes.find((c) => c._id === filters.classId)
                          ?.arms.length
                          ? context.classes.find(
                              (c) => c._id === filters.classId,
                            ).arms
                          : [""]
                        ).map((a) => (
                          <option key={a} value={a}>
                            {a || "No arm"}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
              {["students", "staff", "finance"].includes(filters.kind) && (
                <label>
                  Status
                  <select
                    disabled={busy}
                    value={filters.status}
                    onChange={(e) => update("status", e.target.value)}
                  >
                    {(filters.kind === "finance"
                      ? ["all", "paid", "outstanding"]
                      : filters.kind === "staff"
                        ? ["all", "active", "inactive"]
                        : ["all", "active", "inactive", "archived"]
                    ).map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                </label>
              )}
              {filters.kind === "staff" && (
                <label>
                  Staff category
                  <select
                    disabled={busy}
                    value={filters.staffCategory}
                    onChange={(e) => update("staffCategory", e.target.value)}
                  >
                    <option value="all">All categories</option>
                    <option value="teaching">Teaching</option>
                    <option value="non_teaching">Non-teaching</option>
                  </select>
                </label>
              )}
              {filters.kind === "finance" && (
                <label>
                  Group finance by
                  <select
                    disabled={busy}
                    value={filters.groupBy}
                    onChange={(e) => update("groupBy", e.target.value)}
                  >
                    <option value="class">Class</option>
                    <option value="term">Term</option>
                    <option value="category">Fee category</option>
                  </select>
                </label>
              )}
              {hasDates && (
                <>
                  <label>
                    From
                    <input
                      type="date"
                      disabled={busy}
                      value={filters.from}
                      onChange={(e) => update("from", e.target.value)}
                    />
                  </label>
                  <label>
                    To
                    <input
                      type="date"
                      disabled={busy}
                      value={filters.to}
                      onChange={(e) => update("to", e.target.value)}
                    />
                  </label>
                </>
              )}
            </div>
            <p>
              {filters.kind === "finance"
                ? "Finance filters use invoice periods and current net ledger balances; calendar-date/arm filters are intentionally unavailable."
                : filters.kind === "students"
                  ? "Dates refer to admission dates; student placement and status are current."
                  : filters.kind === "staff"
                    ? "Dates refer to employment dates; staff profile status is current."
                    : filters.kind === "results"
                      ? "Dates refer to report-card publication timestamps; only current published results are included."
                      : filters.kind === "homework"
                        ? "Dates refer to assignment deadlines. Counts use published recipient snapshots and latest submissions."
                        : "Dates refer to recorded attendance days; selected term dates constrain the range."}
            </p>
            <button disabled={busy} className="btn primary">
              {busy ? "Generating report..." : "Generate report"}
            </button>
          </form>
        </section>
      )}
      {data && (
        <article className="management-report-sheet">
          <header>
            <SchoolIdentity school={data.school} />
            <h2>{data.title}</h2>
            <p>School code: {data.school.schoolCode}</p>
            <p>
              Generated{" "}
              {new Date(data.generatedAt).toLocaleString("en-GB", {
                timeZone: "Africa/Lagos",
              })}{" "}
              WAT
            </p>
            <p>
              {data.filters.session} · {data.filters.term} ·{" "}
              {data.filters.class} · {data.filters.arm}
            </p>
            <p>
              {data.filters.from
                ? `${data.filters.from} to ${data.filters.to}`
                : data.kind === "finance"
                  ? "Invoice periods; no calendar date filter"
                  : "All recorded dates"}{" "}
              · Status: {data.filters.status}
              {data.kind === "finance"
                ? ` · Grouping: ${data.filters.groupBy}`
                : ""}
              {data.kind === "staff"
                ? ` · Category: ${data.filters.staffCategory}`
                : ""}
            </p>
          </header>
          <p className="no-print">
            Showing the last generated filters above. CSV exports recompute all
            groups with those same applied filters; printing uses this displayed
            snapshot.
          </p>
          <div className="report-metrics">
            {data.columns
              .filter(
                (c) => c.key !== "group" && data.totals[c.key] !== undefined,
              )
              .map((c) => (
                <section className="stat-card" key={c.key}>
                  <h3>{c.label}</h3>
                  <strong>{display(data.totals[c.key], c.type)}</strong>
                </section>
              ))}
          </div>
          <h3>Grouped detail ({data.rowCount} groups)</h3>
          {!data.rows.length ? (
            <p>No records match the applied filters.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {data.columns.map((c) => (
                      <th key={c.key}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr key={i}>
                      {data.columns.map((c) => (
                        <td key={c.key}>{display(row[c.key], c.type)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    {data.columns.map((c) => (
                      <td key={c.key}>
                        <strong>
                          {c.key === "group"
                            ? "Total / overall"
                            : display(data.totals[c.key], c.type)}
                        </strong>
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <footer>
            {data.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </footer>
        </article>
      )}
    </div>
  );
}
