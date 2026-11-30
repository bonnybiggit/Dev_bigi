import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { useCloudAccess } from "../context/CloudAccessContext";
const localTime = (value) => {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
const filePayload = async (files) =>
  Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          if (file.size > 262144)
            return reject(
              new Error("Each attachment must be at most 256 KiB."),
            );
          const reader = new FileReader();
          reader.onerror = () => reject(new Error("Could not read file."));
          reader.onload = () =>
            resolve({
              name: file.name,
              contentType:
                file.type || (/\.txt$/i.test(file.name) ? "text/plain" : ""),
              data: String(reader.result).split(",")[1],
            });
          reader.readAsDataURL(file);
        }),
    ),
  );
function Files({ files = [], base, id }) {
  const [error, setError] = useState("");
  async function download(file) {
    setError("");
    try {
      const r = await api.get(`${base}/${id}/files/${file._id}`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(r.data),
        a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {files.map((f) => (
        <p key={f._id}>
          <button className="text-link" onClick={() => download(f)}>
            {f.name}
          </button>{" "}
          ({Math.ceil(f.bytes / 1024)} KiB)
        </p>
      ))}
    </>
  );
}
function Uploads({ retained, onRetained, files, onFiles }) {
  return (
    <>
      <p>
        Optional: up to three PNG/JPEG images or UTF-8 TXT files, each at most
        256 KiB. Images must be at most 1024×1024 pixels. PDF, Office, SVG,
        archives and executable files are not accepted.
      </p>
      {retained.map((f) => (
        <p key={f._id}>
          {f.name}{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => onRetained(retained.filter((v) => v._id !== f._id))}
          >
            Remove attachment
          </button>
        </p>
      ))}
      <label>
        New attachments
        <input
          type="file"
          multiple
          accept=".png,.jpg,.jpeg,.txt"
          onChange={(e) => onFiles([...e.target.files])}
        />
      </label>
      {files.length > 0 && <p>{files.length} new file(s) selected.</p>}
    </>
  );
}
function GradeRow({ submission, student, assignment, base, refresh }) {
  const [score, setScore] = useState(submission.score ?? ""),
    [feedback, setFeedback] = useState(submission.feedback || ""),
    [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function save(returned) {
    setBusy(true);
    setError("");
    try {
      await api.post(
        `${base}/${assignment._id}/submissions/${student._id}/${returned ? "return" : "grade"}`,
        {
          revision: submission.revision,
          feedback,
          reason,
          ...(!returned ? { score: Number(score) } : {}),
        },
      );
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel homework-submission">
      <h3>
        {student.firstName} {student.lastName} ({student.admissionNumber})
      </h3>
      <p>
        {submission.status} · {submission.late ? "Late" : "On time"} ·{" "}
        {new Date(submission.submittedAt).toLocaleString()} · assignment
        revision {submission.assignmentRevision}
      </p>
      <p className="homework-text">
        {submission.text || "Attachment submission"}
      </p>
      <Files files={submission.files} base={base} id={assignment._id} />
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <div className="timetable-filters">
        <label>
          Score / {assignment.maxScore}
          <input
            type="number"
            min={0}
            max={assignment.maxScore}
            step={1}
            value={score}
            onChange={(e) => setScore(e.target.value)}
          />
        </label>
        <label>
          Teacher feedback
          <textarea
            maxLength={4000}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
          />
        </label>
        <label>
          Reason
          <input
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </div>
      <button
        className="btn primary"
        disabled={busy || score === "" || reason.trim().length < 3}
        onClick={() => save(false)}
      >
        Save grade & feedback
      </button>{" "}
      <button
        className="btn secondary"
        disabled={
          busy ||
          assignment.status !== "published" ||
          !feedback.trim() ||
          reason.trim().length < 3
        }
        onClick={() => save(true)}
      >
        Return for resubmission
      </button>
    </section>
  );
}
export default function Homework({ role = "teacher" }) {
  const { readOnly } = useCloudAccess();
  const { homeworkId, childId } = useParams(),
    navigate = useNavigate(),
    teacher = role === "teacher",
    parent = role === "parent";
  const base = parent
      ? `/parent/children/${childId}/homework`
      : teacher
        ? "/teacher/homework"
        : "/student/homework",
    page = parent
      ? `/parent/children/${childId}/assignments`
      : teacher
        ? "/teacher/assignments"
        : "/student/assignments";
  const [context, setContext] = useState(null),
    [sessionId, setSession] = useState(""),
    [termId, setTerm] = useState(""),
    [data, setData] = useState(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState(null),
    [files, setFiles] = useState([]),
    [retained, setRetained] = useState([]),
    [text, setText] = useState(""),
    [reason, setReason] = useState("");
  useEffect(() => {
    let live = true;
    setContext(null);
    setError("");
    api
      .get(`${base}/context`)
      .then(({ data }) => {
        if (!live) return;
        setContext(data);
        const session =
          data.sessions.find((s) => s.status === "active") || data.sessions[0];
        setSession(session?._id || "");
        setTerm(
          data.terms.find(
            (t) => t.sessionId === session?._id && t.status === "active",
          )?._id ||
            data.terms.find((t) => t.sessionId === session?._id)?._id ||
            "",
        );
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [base]);
  const load = useCallback(async () => {
    if (!homeworkId && (!sessionId || !termId)) return null;
    return (
      await api.get(homeworkId ? `${base}/${homeworkId}` : base, {
        params: homeworkId ? {} : { sessionId, termId },
      })
    ).data;
  }, [base, homeworkId, sessionId, termId]);
  const refresh = useCallback(async () => {
    const value = await load();
    setData(value);
    if (!teacher) {
      setText(value?.submission?.text || "");
      setRetained(value?.submission?.files || []);
      setFiles([]);
    }
    return value;
  }, [load, teacher]);
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setForm(null);
    setFiles([]);
    setRetained([]);
    setNotice("");
    load()
      .then((value) => {
        if (live) {
          setData(value);
          setText(value?.submission?.text || "");
          setRetained(value?.submission?.files || []);
        }
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [load]);
  async function perform(work) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e.response ? errorMessage(e) : e.message);
    } finally {
      setBusy(false);
    }
  }
  const assignment = data?.assignment;
  function edit() {
    const row = assignment,
      choice = row
        ? context.choices.find((c) =>
            ["classId", "subjectId", "arm", "sessionId", "termId"].every(
              (k) => c[k] === row[k],
            ),
          )
        : context.choices.find(
            (c) => c.sessionId === sessionId && c.termId === termId,
          );
    setForm({
      choice: choice ? JSON.stringify(choice) : "",
      title: row?.title || "",
      instructions: row?.instructions || "",
      deadline: localTime(row?.deadline || Date.now() + 86400000),
      maxScore: row?.maxScore || 100,
      allowLate: row?.allowLate ?? true,
      reason: "",
      revision: row?.revision,
    });
    setRetained(row ? data.files : []);
    setFiles([]);
  }
  async function save(e) {
    e.preventDefault();
    await perform(async () => {
      if (!form.choice)
        throw new Error("Choose an assigned class and subject.");
      const scope = JSON.parse(form.choice),
        payload = {
          sessionId: scope.sessionId,
          termId: scope.termId,
          classId: scope.classId,
          subjectId: scope.subjectId,
          arm: scope.arm,
          title: form.title,
          instructions: form.instructions,
          deadline: new Date(form.deadline).toISOString(),
          maxScore: Number(form.maxScore),
          allowLate: form.allowLate,
          reason: form.reason,
          attachmentIds: retained.map((f) => f._id),
          files: await filePayload(files),
          ...(assignment ? { revision: form.revision } : {}),
        };
      const r = await api[assignment ? "put" : "post"](
        assignment ? `${base}/${assignment._id}` : base,
        payload,
      );
      setForm(null);
      setNotice("Assignment saved.");
      if (assignment) await refresh();
      else navigate(`${page}/${r.data.assignment._id}`);
    });
  }
  const update = (key, value) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  async function state(action) {
    await perform(async () => {
      await api.post(`${base}/${homeworkId}/state`, {
        action,
        revision: assignment.revision,
        reason,
      });
      setReason("");
      await refresh();
      setNotice(
        action === "publish"
          ? "Assignment published to its student recipients."
          : "Assignment closed for submissions.",
      );
    });
  }
  async function submit(e) {
    e.preventDefault();
    await perform(async () => {
      await api.post(`${base}/${homeworkId}/submission`, {
        revision: data.submission?.revision || 0,
        text,
        attachmentIds: retained.map((f) => f._id),
        files: await filePayload(files),
      });
      await refresh();
      setNotice("Submission saved on the school server.");
    });
  }
  const canSubmit =
    !readOnly &&
    assignment?.status === "published" &&
    data?.submission?.status !== "graded" &&
    (assignment.allowLate || new Date(assignment.deadline) >= new Date());
  return (
    <div className="teacher-workspace homework-workspace">
      <div className="page-heading">
        <div>
          <div className="eyebrow">HOMEWORK & ASSIGNMENTS</div>
          <h1>{assignment?.title || "Homework & Assignments"}</h1>
          <p>
            {teacher
              ? "Create work for your assigned classes and subjects, then publish and review submissions."
              : parent
                ? "Monitor this child's assigned work, submissions and teacher feedback."
                : "Read instructions, submit your work and check teacher feedback."}
          </p>
          <p>
            Works over the school LAN without internet. Saving requires the
            school server connection; failed writes are not queued.
          </p>
          {homeworkId && <Link to={page}>Return to assignments</Link>}
        </div>
        {teacher && context && (
          <button
            className="btn primary"
            disabled={
              busy || !context.choices.length || (homeworkId && !assignment)
            }
            onClick={edit}
          >
            {assignment ? "Edit assignment" : "New assignment"}
          </button>
        )}
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="alert success" role="status">
          {notice}
        </p>
      )}
      {!context && !error && <p role="status">Loading assignment options...</p>}
      {context && !homeworkId && (
        <section className="panel">
          <div className="timetable-filters">
            <label>
              Session
              <select
                value={sessionId}
                disabled={busy}
                onChange={(e) => {
                  setSession(e.target.value);
                  setTerm(
                    context.terms.find(
                      (t) =>
                        t.sessionId === e.target.value && t.status === "active",
                    )?._id ||
                      context.terms.find((t) => t.sessionId === e.target.value)
                        ?._id ||
                      "",
                  );
                }}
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
                value={termId}
                disabled={busy}
                onChange={(e) => setTerm(e.target.value)}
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
          </div>
          {!teacher && (
            <p>Only published work addressed to this child is shown.</p>
          )}
          {!termId && <p>No academic period is available.</p>}
          {data?.records.length === 0 && (
            <p>No assignments for this selection.</p>
          )}
          {data?.records.map((row) => (
            <article className="homework-list-item" key={row._id}>
              <h2>
                <Link to={`${page}/${row._id}`}>{row.title}</Link>
              </h2>
              <p>
                {row.className} {row.arm} · {row.subjectName} · {row.status}
              </p>
              <p>
                Due {new Date(row.deadline).toLocaleString()} ·{" "}
                {teacher
                  ? `${row.submitted}/${row.recipients} submitted; ${row.graded} graded`
                  : row.submissionStatus}
              </p>
              <p className="homework-text">{row.instructions}</p>
            </article>
          ))}
        </section>
      )}
      {form && (
        <section className="panel">
          <h2>{assignment ? "Edit work" : "New draft"}</h2>
          <form onSubmit={save}>
            <label>
              Assigned class / subject
              <select
                required
                disabled={
                  assignment?.status !== undefined &&
                  assignment.status !== "draft"
                }
                value={form.choice}
                onChange={(e) => update("choice", e.target.value)}
              >
                <option value="">Choose class, subject and period</option>
                {context.choices
                  .filter(
                    (c) =>
                      assignment ||
                      (c.sessionId === sessionId && c.termId === termId),
                  )
                  .map((c) => (
                    <option key={JSON.stringify(c)} value={JSON.stringify(c)}>
                      {
                        context.sessions.find((s) => s._id === c.sessionId)
                          ?.name
                      }{" "}
                      / {context.terms.find((t) => t._id === c.termId)?.name} —{" "}
                      {c.className} {c.arm} — {c.subjectName}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Title
              <input
                required
                minLength={2}
                maxLength={160}
                value={form.title}
                onChange={(e) => update("title", e.target.value)}
              />
            </label>
            <label>
              Instructions
              <textarea
                required
                maxLength={8000}
                rows={6}
                value={form.instructions}
                onChange={(e) => update("instructions", e.target.value)}
              />
            </label>
            <div className="timetable-filters">
              <label>
                Deadline (local time)
                <input
                  type="datetime-local"
                  required
                  value={form.deadline}
                  onChange={(e) => update("deadline", e.target.value)}
                />
              </label>
              <label>
                Maximum score
                <input
                  type="number"
                  min={1}
                  max={1000}
                  required
                  disabled={assignment && assignment.status !== "draft"}
                  value={form.maxScore}
                  onChange={(e) => update("maxScore", e.target.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={form.allowLate}
                  onChange={(e) => update("allowLate", e.target.checked)}
                />{" "}
                Accept late submissions
              </label>
            </div>
            <Uploads
              retained={retained}
              onRetained={setRetained}
              files={files}
              onFiles={setFiles}
            />
            <label>
              Reason
              <input
                required
                minLength={3}
                maxLength={500}
                value={form.reason}
                onChange={(e) => update("reason", e.target.value)}
              />
            </label>
            <button className="btn primary" disabled={busy}>
              Save draft / changes
            </button>{" "}
            <button
              className="btn secondary"
              disabled={busy}
              type="button"
              onClick={() => {
                setForm(null);
                setFiles([]);
              }}
            >
              Close editor
            </button>
          </form>
        </section>
      )}
      {assignment && (
        <>
          <section className="panel">
            <h2>Instructions</h2>
            <p>
              {assignment.className} {assignment.arm} · {assignment.subjectName}{" "}
              · {assignment.teacherName} · {assignment.status}
            </p>
            <p>
              Deadline: {new Date(assignment.deadline).toLocaleString()} ·
              Maximum score: {assignment.maxScore} ·{" "}
              {assignment.allowLate
                ? "Late work is accepted and labelled"
                : "Late work is not accepted"}
            </p>
            <p className="homework-text">{assignment.instructions}</p>
            <Files files={data.files} base={base} id={assignment._id} />
            {teacher && assignment.status !== "closed" && (
              <>
                <label>
                  Publication / closure reason
                  <input
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button
                  disabled={busy || reason.trim().length < 3}
                  className="btn primary"
                  onClick={() =>
                    state(assignment.status === "draft" ? "publish" : "close")
                  }
                >
                  {assignment.status === "draft"
                    ? "Publish to students"
                    : "Close submissions"}
                </button>
              </>
            )}
          </section>
          {teacher ? (
            <>
              <h2>Submissions</h2>
              {data.students.map((student) => {
                const submission = data.submissions.find(
                  (s) => s.studentId === student._id,
                );
                return submission ? (
                  <GradeRow
                    key={submission._id + submission.revision}
                    submission={submission}
                    student={student}
                    assignment={assignment}
                    base={base}
                    refresh={refresh}
                  />
                ) : (
                  <p key={student._id}>
                    {student.firstName} {student.lastName} (
                    {student.admissionNumber}) — Not submitted
                  </p>
                );
              })}
              <section className="panel">
                <h2>Assignment audit</h2>
                {data.audit.map((row) => (
                  <p key={row._id}>
                    {new Date(row.createdAt).toLocaleString()} — {row.action}:{" "}
                    {row.reason}
                  </p>
                ))}
              </section>
            </>
          ) : (
            <section className="panel">
              <h2>{parent ? "Child submission" : "My submission"}</h2>
              <p>
                Status: {data.submission?.status || "not_submitted"}
                {data.submission?.late ? " · Late" : ""}
              </p>
              {data.submission && (
                <>
                  <p className="homework-text">{data.submission.text}</p>
                  <Files
                    files={data.submission.files}
                    base={base}
                    id={assignment._id}
                  />
                  <p>
                    Score: {data.submission.score ?? "Not graded"} /{" "}
                    {assignment.maxScore}
                  </p>
                  <p className="homework-text">
                    Teacher feedback:{" "}
                    {data.submission.feedback || "No feedback yet"}
                  </p>
                </>
              )}
              {!parent && canSubmit && !form ? (
                <form onSubmit={submit}>
                  <label>
                    Submission text
                    <textarea
                      rows={6}
                      maxLength={12000}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </label>
                  <Uploads
                    retained={retained}
                    onRetained={setRetained}
                    files={files}
                    onFiles={setFiles}
                  />
                  <button
                    disabled={
                      busy ||
                      (!text.trim() && !retained.length && !files.length)
                    }
                    className="btn primary"
                  >
                    {data.submission ? "Resubmit work" : "Submit work"}
                  </button>
                </form>
              ) : (
                !parent && (
                  <p>
                    {readOnly
                      ? "Submit or update work on the school LAN. Remote homework is read-only."
                      : data.submission?.status === "graded"
                        ? "Graded work must be returned by the teacher before resubmission."
                        : "Submissions are closed or the deadline has passed."}
                  </p>
                )
              )}
            </section>
          )}
        </>
      )}
      {context && !data && termId && !error && (
        <p role="status">Loading assignments...</p>
      )}
    </div>
  );
}
