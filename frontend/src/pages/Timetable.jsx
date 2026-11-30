import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import SchoolIdentity from "../components/SchoolIdentity";
const days = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const blank = {
  classId: "",
  arm: "",
  kind: "lesson",
  day: 1,
  period: "Period 1",
  startTime: "08:00",
  endTime: "08:40",
  subjectId: "",
  staffId: "",
  status: "active",
  reason: "",
};
export default function Timetable({ role = "admin" }) {
  const { childId } = useParams(),
    admin = role === "admin";
  const base =
    role === "parent"
      ? `/parent/children/${childId}/timetable`
      : role === "student"
        ? "/student/timetable"
        : role === "teacher"
          ? "/teacher/timetable"
          : "/school/timetable";
  const [context, setContext] = useState(null),
    [sessionId, setSession] = useState(""),
    [termId, setTerm] = useState(""),
    [classId, setClass] = useState(""),
    [arm, setArm] = useState(""),
    [staffId, setStaff] = useState(""),
    [showInactive, setInactive] = useState(false);
  const [data, setData] = useState(null),
    [form, setForm] = useState(null),
    [editing, setEditing] = useState(null),
    [audit, setAudit] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    setContext(null);
    setData(null);
    setError("");
    api
      .get(`${base}/context`)
      .then(({ data }) => {
        if (!live) return;
        setContext(data);
        const s =
          data.sessions.find((s) => s.status === "active") || data.sessions[0];
        setSession(s?._id || "");
        const t =
          data.terms.find(
            (t) => t.sessionId === s?._id && t.status === "active",
          ) || data.terms.find((t) => t.sessionId === s?._id);
        setTerm(t?._id || "");
        setClass("");
        setStaff("");
        setArm("");
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [base]);
  const load = useCallback(async () => {
    if (!sessionId || !termId) return null;
    return (
      await api.get(base, {
        params: {
          sessionId,
          termId,
          ...(admin
            ? {
                ...(classId ? { classId, arm } : {}),
                ...(staffId ? { staffId } : {}),
                status: showInactive ? "all" : "active",
              }
            : {}),
        },
      })
    ).data;
  }, [base, sessionId, termId, admin, classId, arm, staffId, showInactive]);
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    load()
      .then((data) => {
        if (live) setData(data);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [load]);
  function changeSession(value) {
    setSession(value);
    setTerm(
      context.terms.find((t) => t.sessionId === value && t.status === "active")
        ?._id ||
        context.terms.find((t) => t.sessionId === value)?._id ||
        "",
    );
    setForm(null);
    setAudit(null);
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        ...form,
        sessionId,
        termId,
        day: Number(form.day),
        subjectId: form.kind === "break" ? null : form.subjectId,
        staffId: form.kind === "break" ? null : form.staffId,
        ...(editing ? { revision: editing.revision } : {}),
      };
      if (editing) await api.put(`${base}/${editing._id}`, payload);
      else await api.post(base, payload);
      setForm(null);
      setEditing(null);
      setData(await load());
      setNotice("Timetable saved.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function edit(row) {
    setEditing(row);
    setForm(
      Object.fromEntries(
        Object.keys(blank).map((k) => [
          k,
          k === "reason" ? "" : (row[k] ?? blank[k]),
        ]),
      ),
    );
    setAudit(null);
  }
  async function cancel(row) {
    const reason = window.prompt("Reason for cancelling this timetable entry");
    if (!reason) return;
    setBusy(true);
    setError("");
    try {
      await api.delete(`${base}/${row._id}`, {
        data: { revision: row.revision, reason },
      });
      setData(await load());
      setNotice("Entry cancelled; history retained.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const selectedClass = context?.classes.find(
    (c) => c._id === (form?.classId || classId),
  );
  const records = data?.records || [],
    printRecords = records.filter((r) => r.status === "active");
  const field = (name, value) =>
    setForm((previous) => ({ ...previous, [name]: value }));
  return (
    <div className="timetable-workspace">
      <div className="page-heading no-print">
        <div>
          <div className="eyebrow">SCHOOL TIMETABLE</div>
          <h1>
            {admin
              ? "Timetable management"
              : role === "teacher"
                ? "My teaching timetable"
                : "Class timetable"}
          </h1>
          <p>
            {admin
              ? "Schedule lessons and breaks. Times use the school's local clock; overlapping classes and teachers are refused."
              : "Your authorized weekly schedule for the selected academic period."}
          </p>
        </div>
        <button
          className="btn primary"
          disabled={!data || !printRecords.length || busy}
          onClick={() => window.print()}
        >
          Print A4 / Save PDF
        </button>
      </div>
      {error && (
        <p className="alert error no-print" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert success no-print" role="status">
          {notice}
        </p>
      )}
      {context ? (
        <>
          <section className="panel no-print">
            <div className="timetable-filters">
              <label>
                Academic session
                <select
                  disabled={busy}
                  value={sessionId}
                  onChange={(e) => changeSession(e.target.value)}
                >
                  <option value="">Choose session</option>
                  {context.sessions.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Term
                <select
                  disabled={busy}
                  value={termId}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    setForm(null);
                    setAudit(null);
                  }}
                >
                  <option value="">Choose term</option>
                  {context.terms
                    .filter((t) => t.sessionId === sessionId)
                    .map((t) => (
                      <option key={t._id} value={t._id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              {admin && (
                <>
                  <label>
                    Class
                    <select
                      disabled={busy}
                      value={classId}
                      onChange={(e) => {
                        setClass(e.target.value);
                        setArm(
                          context.classes.find((c) => c._id === e.target.value)
                            ?.arms[0] || "",
                        );
                      }}
                    >
                      <option value="">All classes</option>
                      {context.classes.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {classId && (
                    <label>
                      Arm
                      <select
                        disabled={busy}
                        value={arm}
                        onChange={(e) => setArm(e.target.value)}
                      >
                        {(context.classes.find((c) => c._id === classId)?.arms
                          .length
                          ? context.classes.find((c) => c._id === classId).arms
                          : [""]
                        ).map((a) => (
                          <option key={a} value={a}>
                            {a || "No arm"}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Teacher
                    <select
                      disabled={busy}
                      value={staffId}
                      onChange={(e) => setStaff(e.target.value)}
                    >
                      <option value="">All teachers</option>
                      {context.staff.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(e) => setInactive(e.target.checked)}
                    />{" "}
                    Include cancelled entries
                  </label>
                  <button
                    className="btn secondary"
                    disabled={!termId || busy}
                    onClick={() => {
                      setEditing(null);
                      setForm({ ...blank, classId, arm });
                      setAudit(null);
                    }}
                  >
                    Add lesson / break
                  </button>
                </>
              )}
            </div>
          </section>
          {admin && form && (
            <section className="panel no-print">
              <h2>{editing ? "Edit entry" : "New entry"}</h2>
              <form onSubmit={save}>
                <div className="timetable-filters">
                  <label>
                    Class
                    <select
                      required
                      value={form.classId}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          classId: e.target.value,
                          arm:
                            context.classes.find(
                              (c) => c._id === e.target.value,
                            )?.arms[0] || "",
                          subjectId: "",
                          staffId: "",
                        })
                      }
                    >
                      <option value="">Choose class</option>
                      {context.classes
                        .filter((c) => c.status === "active")
                        .map((c) => (
                          <option key={c._id} value={c._id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Arm
                    <select
                      value={form.arm}
                      onChange={(e) => field("arm", e.target.value)}
                    >
                      {(selectedClass?.arms.length ? selectedClass.arms : [""])
                        .filter(
                          (a) => !selectedClass?.inactiveArms?.includes(a),
                        )
                        .map((a) => (
                          <option key={a} value={a}>
                            {a || "No arm"}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Kind
                    <select
                      value={form.kind}
                      onChange={(e) => field("kind", e.target.value)}
                    >
                      <option value="lesson">Lesson</option>
                      <option value="break">Break</option>
                    </select>
                  </label>
                  <label>
                    Day
                    <select
                      value={form.day}
                      onChange={(e) => field("day", Number(e.target.value))}
                    >
                      {days.map((d, i) => (
                        <option key={d} value={i + 1}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Period / break label
                    <input
                      required
                      maxLength={60}
                      value={form.period}
                      onChange={(e) => field("period", e.target.value)}
                    />
                  </label>
                  <label>
                    Start
                    <input
                      type="time"
                      required
                      value={form.startTime}
                      onChange={(e) => field("startTime", e.target.value)}
                    />
                  </label>
                  <label>
                    End
                    <input
                      type="time"
                      required
                      value={form.endTime}
                      onChange={(e) => field("endTime", e.target.value)}
                    />
                  </label>
                  {form.kind === "lesson" && (
                    <>
                      <label>
                        Subject
                        <select
                          required
                          value={form.subjectId}
                          onChange={(e) => field("subjectId", e.target.value)}
                        >
                          <option value="">Choose subject</option>
                          {context.subjects
                            .filter(
                              (s) =>
                                s.classId === form.classId &&
                                s.status === "active",
                            )
                            .map((s) => (
                              <option key={s._id} value={s._id}>
                                {s.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Assigned teacher
                        <select
                          required
                          value={form.staffId}
                          onChange={(e) => field("staffId", e.target.value)}
                        >
                          <option value="">Choose teacher</option>
                          {context.staff
                            .filter((s) => s.status === "active")
                            .map((s) => (
                              <option key={s._id} value={s._id}>
                                {s.fullName}
                              </option>
                            ))}
                        </select>
                      </label>
                    </>
                  )}
                  <label>
                    Status
                    <select
                      value={form.status}
                      onChange={(e) => field("status", e.target.value)}
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </label>
                  <label>
                    Reason
                    <input
                      required
                      minLength={3}
                      maxLength={500}
                      value={form.reason}
                      onChange={(e) => field("reason", e.target.value)}
                    />
                  </label>
                </div>
                <p>
                  Teachers must already have the matching class, subject, arm
                  and period assignment. Timetable entries do not grant teaching
                  permissions.
                </p>
                <button className="btn primary" disabled={busy}>
                  Save entry
                </button>{" "}
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => setForm(null)}
                >
                  Close editor
                </button>
              </form>
            </section>
          )}
          {!termId && (
            <p className="no-print">
              Choose an academic session and term to view the timetable.
            </p>
          )}
          {termId && !data && !error && (
            <p className="no-print" role="status">
              Loading timetable...
            </p>
          )}
          {data && (
            <article className="timetable-sheet">
              <header>
                <SchoolIdentity school={data.school} />
                <h2>
                  {context.teacherName
                    ? `${context.teacherName} — Teaching timetable`
                    : context.studentName
                      ? `${context.studentName} — Class timetable`
                      : classId
                        ? `${context.classes.find((c) => c._id === classId)?.name} ${arm} — Timetable`
                        : staffId
                          ? `${context.staff.find((s) => s._id === staffId)?.fullName} — Timetable`
                          : "School timetable"}
                </h2>
                <p>
                  {data.session.name} — {data.term.name} · Weekly schedule ·
                  School local time
                </p>
                {admin && classId && staffId && (
                  <p>
                    Teacher filter:{" "}
                    {context.staff.find((s) => s._id === staffId)?.fullName}
                  </p>
                )}
              </header>
              {records.length === 0 ? (
                <p>No scheduled lessons or breaks for this selection.</p>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Day</th>
                        <th>Period / time</th>
                        <th>Class / arm</th>
                        <th>Subject / break</th>
                        <th>Teacher</th>
                        {admin && <th className="no-print">Manage</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {records.map((r) => (
                        <tr
                          key={r._id}
                          className={`${r.kind === "break" ? "timetable-break" : ""} ${r.status !== "active" ? "timetable-inactive" : ""}`}
                        >
                          <td>{days[r.day - 1]}</td>
                          <td>
                            {r.period}
                            <br />
                            {r.startTime}–{r.endTime}
                          </td>
                          <td>
                            {r.className} {r.arm}
                          </td>
                          <td>
                            {r.kind === "break"
                              ? `Break — ${r.period}`
                              : r.subjectName}
                            {r.status !== "active" && (
                              <strong className="no-print"> (Inactive)</strong>
                            )}
                          </td>
                          <td>{r.kind === "break" ? "—" : r.staffName}</td>
                          {admin && (
                            <td className="no-print">
                              <button
                                disabled={busy}
                                className="text-link"
                                onClick={() => edit(r)}
                              >
                                Edit
                              </button>{" "}
                              {r.status === "active" && (
                                <button
                                  disabled={busy}
                                  className="text-link"
                                  onClick={() => cancel(r)}
                                >
                                  Cancel
                                </button>
                              )}{" "}
                              <button
                                disabled={busy}
                                className="text-link"
                                onClick={async () => {
                                  try {
                                    setAudit(
                                      (await api.get(`${base}/${r._id}/audit`))
                                        .data.records,
                                    );
                                  } catch (e) {
                                    setError(errorMessage(e));
                                  }
                                }}
                              >
                                History
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <footer>
                Timetable changes take effect when saved. Printed copies may
                become outdated.
              </footer>
            </article>
          )}
          {audit && (
            <section className="panel no-print">
              <h2>Entry history</h2>
              {audit.map((row) => (
                <p key={row._id}>
                  {new Date(row.createdAt).toLocaleString()} — {row.action}:{" "}
                  {row.reason}
                </p>
              ))}
            </section>
          )}
        </>
      ) : (
        !error && <p role="status">Loading timetable options...</p>
      )}
    </div>
  );
}
