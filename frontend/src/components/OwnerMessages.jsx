import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
import SelectionList from "./SelectionList";
export default function OwnerMessages({ schoolCode }) {
  const [data, setData] = useState({ records: [], recipients: [] }),
    [title, setTitle] = useState(""),
    [body, setBody] = useState(""),
    [recipientIds, setRecipients] = useState([]),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get("/owner-messages", { params: { schoolCode } })
      .then(({ data }) => {
        if (live) setData(data);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [schoolCode]);
  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.post("/owner-messages", {
        schoolCode,
        title,
        body,
        recipientIds,
        currentPassword: password,
      });
      setTitle("");
      setBody("");
      setRecipients([]);
      setNotice(
        "Private message saved. Paired Main Servers collect messages when connected; administrators receive them in their existing bell.",
      );
      const response = await api.get("/owner-messages", {
        params: { schoolCode },
      });
      setData(response.data);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  async function withdraw(row) {
    setBusy(true);
    setError("");
    try {
      await api.post(`/owner-messages/${row._id}/withdraw`, {
        schoolCode,
        currentPassword: password,
      });
      const result = await api.get("/owner-messages", {
        params: { schoolCode },
      });
      setData(result.data);
      setNotice(
        "Message withdrawn. Paired installations apply this on their next connected collection.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <section className="panel owner-messages">
      <h2>Private administrator messages</h2>
      <p>
        Visible only to administrators of this school. Leave recipients empty
        for all its administrators. Students, parents and teachers cannot read
        these messages.
      </p>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <form onSubmit={send}>
        <label>
          Title
          <input
            required
            minLength={2}
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Message
          <textarea
            required
            rows={4}
            maxLength={10000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        {data.recipients.length>0 && <SelectionList title="Administrators (optional)" hint="Leave empty to include all administrators of this school." options={data.recipients.map(u=>({value:u._id,label:u.name}))} values={recipientIds} onChange={setRecipients}/>}
        <label>
          Current owner password
          <input
            required
            type="password"
            autoComplete="current-password"
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="btn primary" disabled={busy}>
          Send private message
        </button>
      </form>
      <details>
        <summary>Sent messages ({data.records.length})</summary>
        {data.records.map((row) => (
          <article key={row._id}>
            <h3>{row.title}</h3>
            <p className="notice-body">{row.body}</p>
            <p>{row.status}</p>
            {row.status === "published" && (
              <button
                type="button"
                className="btn secondary"
                disabled={busy || !password}
                onClick={() => withdraw(row)}
              >
                Withdraw message
              </button>
            )}
          </article>
        ))}
      </details>
    </section>
  );
}
