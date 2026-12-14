import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import Pagination from "../components/Pagination";
import ChoiceField from "../components/ChoiceField";
import SelectionList from "../components/SelectionList";
import { useCloudAccess } from "../context/CloudAccessContext";
const dateInput = (value) => {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
export default function Announcements({ role = "student" }) {
  const { readOnly } = useCloudAccess();
  const { childId } = useParams(),
    manager = ["teacher", "school_admin"].includes(role),
    admin = role === "school_admin";
  const base =
    role === "parent"
      ? `/parent/children/${childId}/announcements`
      : role === "teacher"
        ? "/teacher/announcements"
        : admin
          ? "/school/announcements"
          : "/student/announcements";
  const [mode, setMode] = useState("feed"),
    [context, setContext] = useState(null),
    [data, setData] = useState(null),
    [page, setPage] = useState(1),
    [unread, setUnread] = useState(false),
    [form, setForm] = useState(null),
    [editing, setEditing] = useState(null),
    [audit, setAudit] = useState([]),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setContext(null);
    if (manager)
      api
        .get(`${base}/context`)
        .then((r) => {
          if (live) setContext(r.data);
        })
        .catch((e) => {
          if (live) setError(errorMessage(e));
        });
    return () => {
      live = false;
    };
  }, [base, manager]);
  const load = useCallback(
    async () =>
      (
        await api.get(mode === "manage" ? `${base}/manage` : base, {
          params: {
            page,
            limit: 25,
            ...(mode === "feed" ? { unread: String(unread) } : {}),
          },
        })
      ).data,
    [base, mode, page, unread],
  );
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setForm(null);
    setEditing(null);
    setNotice("");
    load()
      .then((value) => {
        if (live) setData(value);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [load]);
  useEffect(() => {
    if (mode !== "feed") return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const value = await load();
        if (live) {
          setData(value);
          setError("");
        }
      } catch (e) {
        if (live) {
          setData(null);
          setError(errorMessage(e));
        }
      }
    }, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load, mode]);
  async function perform(work) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setData(await load());
      window.dispatchEvent(new Event("notices-changed"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function edit(row = null) {
    setError("");
    setNotice("");
    let value = row;
    if (row) {
      try {
        const r = await api.get(`${base}/manage/${row._id}`);
        value = r.data.notice;
        setAudit(r.data.audit);
      } catch (e) {
        setError(errorMessage(e));
        return;
      }
    } else setAudit([]);
    setEditing(value);
    setForm({
      title: value?.title || "",
      body: value?.body || "",
      priority: value?.priority || "normal",
      scope: value?.scope || (admin ? "school" : "class"),
      recipientRoles: value?.recipientRoles || ["student", "parent"],
      targetClassIds: value?.targetClassIds || [],
      recipientIds: value?.recipientIds || [],
      sessionId: value?.sessionId || context?.sessions?.[0]?._id || "",
      termId: value?.termId || "",
      classId: value?.classId || "",
      subjectId: value?.subjectId || "",
      arm: value?.arm ?? "*",
      choice:
        !admin && value
          ? JSON.stringify(
              context.choices.find((c) =>
                ["sessionId", "termId", "classId", "subjectId", "arm"].every(
                  (k) => c[k] === value[k],
                ),
              ),
            )
          : "",
      publishAt: dateInput(value?.publishAt || Date.now()),
      expiresAt: value?.expiresAt ? dateInput(value.expiresAt) : "",
      revision: value?.revision,
      reason: "",
    });
  }
  const update = (key, value) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  async function save(e) {
    e.preventDefault();
    await perform(async () => {
      const scoped = form.scope === "class",
        choice = !admin ? JSON.parse(form.choice || "null") : null;
      if (!admin && !choice)
        throw new Error("Select an assigned class and subject.");
      const payload = {
        title: form.title,
        body: form.body,
        priority: form.priority,
        scope: form.scope,
        recipientRoles: form.recipientRoles,
        ...(admin
          ? {
              targetClassIds:
                form.scope === "school" ? form.targetClassIds : [],
              recipientIds: form.recipientIds,
            }
          : {}),
        publishAt: new Date(form.publishAt).toISOString(),
        expiresAt: form.expiresAt
          ? new Date(form.expiresAt).toISOString()
          : null,
        reason: form.reason,
        sessionId: scoped ? choice?.sessionId || form.sessionId : null,
        termId: scoped ? choice?.termId || form.termId : null,
        classId: scoped ? choice?.classId || form.classId : null,
        subjectId: scoped ? choice?.subjectId || form.subjectId || null : null,
        arm: scoped
          ? choice
            ? choice.arm
            : form.arm === "*"
              ? null
              : form.arm
          : null,
        ...(editing ? { revision: form.revision } : {}),
      };
      if (editing) await api.put(`${base}/manage/${editing._id}`, payload);
      else await api.post(`${base}/manage`, payload);
      setForm(null);
      setEditing(null);
      setNotice("Notice saved. Publish it when ready.");
    });
  }
  async function state(row, action) {
    const reason = window.prompt(
      action === "publish"
        ? "Reason for publishing this notice"
        : "Reason for withdrawing this notice",
    );
    if (!reason) return;
    await perform(async () => {
      await api.post(`${base}/manage/${row._id}/state`, {
        action,
        revision: row.revision,
        reason,
      });
      setNotice(
        action === "publish"
          ? "Notice published. Scheduled dates and recipient permissions apply."
          : "Notice withdrawn.",
      );
    });
  }
  const now = Date.now();
  return (
    <div className="teacher-workspace announcements-workspace">
      <div className="page-heading">
        <div>
          <div className="eyebrow">ANNOUNCEMENTS & NOTICES</div>
          <h1>Announcements & Notices</h1>
          <p>
            {manager
              ? "Read current notices or manage publications within your permissions."
              : role === "parent"
                ? "Current notices for this child. Read status is separate for each child."
                : "Current notices addressed to your school role and class."}
          </p>
        </div>
        {manager && context && mode === "manage" && (
          <button
            className="btn primary"
            disabled={busy || (!admin && !context.choices.length)}
            onClick={() => edit()}
          >
            New notice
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
      <section className="panel no-print">
        <div className="parent-child-nav">
          {manager && (
            <>
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setMode("feed");
                  setPage(1);
                }}
              >
                My notices
              </button>
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => {
                  setMode("manage");
                  setPage(1);
                }}
              >
                Manage notices
              </button>
            </>
          )}
          {mode === "feed" && (
            <label>
              <input
                type="checkbox"
                checked={unread}
                onChange={(e) => {
                  setUnread(e.target.checked);
                  setPage(1);
                }}
              />{" "}
              Unread only
            </label>
          )}
          <button
            className="btn secondary"
            disabled={busy}
            onClick={() => perform(async () => {})}
          >
            Refresh notices
          </button>
        </div>
      </section>
      {form && context && (
        <section className="panel">
          <h2>{editing ? "Edit notice" : "New draft notice"}</h2>
          <form onSubmit={save}>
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
              Notice text
              <textarea
                required
                maxLength={10000}
                rows={6}
                value={form.body}
                onChange={(e) => update("body", e.target.value)}
              />
            </label>
            <div className="timetable-filters">
              <label>
                Priority
                <select
                  value={form.priority}
                  onChange={(e) => update("priority", e.target.value)}
                >
                  {["low", "normal", "high", "urgent"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label>
                Scope
                <select
                  value={form.scope}
                  disabled={!admin || editing?.authorRole === "teacher"}
                  onChange={(e) => update("scope", e.target.value)}
                >
                  {admin && <option value="school">School-wide</option>}
                  <option value="class">Class-specific</option>
                </select>
              </label>
              {form.scope === "class" &&
                (!admin ? (
                  <label>
                    Assigned class / subject
                    <select
                      required
                      value={form.choice}
                      onChange={(e) => update("choice", e.target.value)}
                    >
                      <option value="">Choose teaching scope</option>
                      {context.choices.map((c) => (
                        <option
                          key={JSON.stringify(c)}
                          value={JSON.stringify(c)}
                        >
                          {c.sessionName} / {c.termName} — {c.className} {c.arm}{" "}
                          — {c.subjectName}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label>
                      Session
                      <select
                        required
                        value={form.sessionId}
                        onChange={(e) => {
                          update("sessionId", e.target.value);
                          update("termId", "");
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
                        required
                        value={form.termId}
                        onChange={(e) => update("termId", e.target.value)}
                      >
                        <option value="">Choose term</option>
                        {context.terms
                          .filter((t) => t.sessionId === form.sessionId)
                          .map((t) => (
                            <option key={t._id} value={t._id}>
                              {t.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Class
                      <select
                        required
                        value={form.classId}
                        onChange={(e) => {
                          update("classId", e.target.value);
                          update("subjectId", "");
                          update("arm", "*");
                        }}
                      >
                        <option value="">Choose class</option>
                        {context.classes.map((c) => (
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
                        onChange={(e) => update("arm", e.target.value)}
                      >
                        <option value="*">All arms</option>
                        {(context.classes.find((c) => c._id === form.classId)
                          ?.arms.length
                          ? context.classes.find((c) => c._id === form.classId)
                              .arms
                          : [""]
                        ).map((a) => (
                          <option key={a} value={a}>
                            {a || "No arm"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Subject (optional)
                      <select
                        value={form.subjectId}
                        onChange={(e) => update("subjectId", e.target.value)}
                      >
                        <option value="">All class subjects</option>
                        {context.subjects
                          .filter((s) => s.classId === form.classId)
                          .map((s) => (
                            <option key={s._id} value={s._id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  </>
                ))}
              <label>
                Publishing date (local time)
                <input
                  type="datetime-local"
                  required
                  value={form.publishAt}
                  onChange={(e) => update("publishAt", e.target.value)}
                />
              </label>
              <label>
                Expiry (optional)
                <input
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) => update("expiresAt", e.target.value)}
                />
              </label>
            </div>
            <fieldset className="recipient-roles"><legend>Recipient roles</legend><div className="choice-grid">
              {context.roles.filter(r=>editing?.authorRole!=="teacher"||["student","parent"].includes(r)).map(r=><ChoiceField key={r} checked={form.recipientRoles.includes(r)} onChange={e=>update("recipientRoles",e.target.checked?[...form.recipientRoles,r]:form.recipientRoles.filter(v=>v!==r))}>{r.replace("_"," ")}</ChoiceField>)}
            </div></fieldset>
            {admin && editing?.authorRole!=="teacher" && <>
              {form.scope==="school" && <SelectionList title="Classes (optional)" hint="Leave empty for all classes. Selected classes narrow the recipient roles." options={context.classes.map(c=>({value:c._id,label:c.name}))} values={form.targetClassIds} onChange={v=>update("targetClassIds",v)} limit={100}/>}
              <SelectionList title="Individuals (optional)" hint="Leave empty for everyone matching the roles and classes. Selected people must also match that scope." options={(context.recipients||[]).filter(u=>form.recipientRoles.includes(u.role)||form.recipientIds.includes(u._id)).map(u=>({value:u._id,label:u.name,description:u.role.replace("_"," ")}))} values={form.recipientIds} onChange={v=>update("recipientIds",v)}/>
            </>}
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
            <button
              className="btn primary"
              disabled={busy || !form.recipientRoles.length}
            >
              Save notice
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
          {audit.length > 0 && (
            <>
              <h3>Publication history</h3>
              {audit.map((a) => (
                <p key={a._id}>
                  {new Date(a.createdAt).toLocaleString()} — {a.action}:{" "}
                  {a.reason}
                </p>
              ))}
            </>
          )}
        </section>
      )}
      {!data && !error && <p role="status">Loading notices...</p>}
      {data?.records.length === 0 && <p>No notices for this selection.</p>}
      {data?.records.map((row) => (
        <article
          key={row._id}
          className={`panel notice-card ${row.read === false ? "notice-unread" : ""}`}
        >
          <div className="notice-heading">
            <h2>{row.title}</h2>
            <strong className={`notice-priority notice-${row.priority}`}>
              {row.priority}
            </strong>
          </div>
          <p>
            {row.authorName} ·{" "}
            {row.scope === "school"
              ? "School-wide"
              : `${row.className} ${row.arm ?? "(all arms)"} · ${row.sessionName} / ${row.termName}`}
          </p>
          <p>
            Published from {new Date(row.publishAt).toLocaleString()}
            {row.expiresAt
              ? ` · Expires ${new Date(row.expiresAt).toLocaleString()}`
              : " · No expiry"}
          </p>
          <p className="homework-text">{row.body}</p>
          {mode === "manage" ? (
            <>
              <p>
                Status: {row.status}
                {row.status === "published"
                  ? new Date(row.publishAt) > now
                    ? " (scheduled)"
                    : row.expiresAt && new Date(row.expiresAt) <= now
                      ? " (expired)"
                      : " (current)"
                  : ""}{" "}
                · recipients: {row.recipientRoles.join(", ")}
              </p>
              <div className="parent-child-nav">
                <button
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => edit(row)}
                >
                  Edit notice
                </button>
                <button
                  className="btn secondary"
                  disabled={busy || Boolean(form)}
                  onClick={() =>
                    state(
                      row,
                      row.status === "published" ? "withdraw" : "publish",
                    )
                  }
                >
                  {row.status === "published"
                    ? "Withdraw notice"
                    : "Publish notice"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p>{row.read ? "Read" : "Unread"}</p>
              <button
                className="btn secondary"
                disabled={busy || readOnly}
                onClick={() =>
                  perform(async () => {
                    await api.post(`${base}/${row._id}/read`, {
                      read: !row.read,
                      version: row.revision,
                    });
                  })
                }
              >
                {row.read ? "Mark unread" : "Mark read"}
              </button>
            </>
          )}
        </article>
      ))}
      {data && (
        <Pagination
          page={page}
          total={data.total}
          limit={25}
          onPage={setPage}
        />
      )}
    </div>
  );
}
