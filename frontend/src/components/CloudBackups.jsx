import { useState } from "react";
import { api, errorMessage } from "../lib/api";
import BackButton from "./BackButton";

export default function CloudBackups({ replacement, onImport }) {
  const [password, setPassword] = useState(""),
    [key, setKey] = useState(""),
    [schoolCode, setSchoolCode] = useState(""),
    [email, setEmail] = useState(""),
    [challengeId, setChallenge] = useState(""),
    [code, setCode] = useState(""),
    [token, setToken] = useState(""),
    [backups, setBackups] = useState([]),
    [selected, setSelected] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [view, setView] = useState("details");
  const [cloudStatus, setCloudStatus] = useState(null),
    [working, setWorking] = useState("");
  async function run(operation, payload = {}) {
    setBusy(true);
    setWorking(
      operation === "upload"
        ? "Encrypting, uploading and verifying the school archive..."
        : operation === "import"
          ? "Downloading and checking encrypted recovery archive..."
          : "Verifying school authorization and cloud operation...",
    );
    setError("");
    setMessage("");
    try {
      const { data } = await api.post(
        `/cloud-backups/${replacement ? "replacement" : "owner"}/${operation}`,
        { currentPassword: password, payload },
        { timeout: 0 },
      );
      if (operation === "status") setCloudStatus(data);
      if (operation === "key.revoke") {
        setKey("");
        setToken("");
        setBackups([]);
        setCloudStatus(null);
      }
      if (data.complete) {
        setMessage(
          "Encrypted archive verified and retained in durable cloud storage. Keep the recovery key and owner password separately.",
        );
      } else if (data.challengeId) {
        setView("verify");
        setChallenge(data.challengeId);
        setCode("");
        setToken("");
        setMessage(
          "Check the recovery email for a verification code. It expires in 10 minutes.",
        );
      } else if (data.recoveryKey) {
        setKey(data.recoveryKey);
        setMessage(
          "Save this recovery key separately now. It is shown only here. Registering a new key revokes the previous key.",
        );
      } else if (data.token) {
        setView("archives");
        setToken(data.token);
        setBackups(data.backups);
        setMessage(
          "Email verified. Select an archive and import it within 10 minutes.",
        );
      } else if (data.backup) {
        await onImport(data.backup);
        setMessage(
          "Encrypted archive imported. Use the recovery key as its archive passphrase below, together with the archived school owner's password, to inspect and stage restoration.",
        );
      } else {
        if (data.backups) setBackups(data.backups);
        setMessage(
          data.email
            ? `Verified recovery email: ${data.email}`
            : "Operation completed.",
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  const identity = { schoolCode, recoveryKey: key };
  return (
    <section className="panel profile-panel" aria-busy={busy}>
      <h2>
        {replacement ? "Recover from cloud by email" : "Optional cloud backup"}
      </h2>
      <p>
        {replacement
          ? "Use your permanent school code, saved recovery key and verified email. Importing prepares an encrypted archive; restoration still requires the archived owner's password."
          : "Cloud backup must be configured by the installation operator. Verify an email, save a recovery key, then upload an encrypted school archive. Keep the recovery key outside this computer."}
      </p>
      {busy && <p role="status">{working} Keep this page open.</p>}
      {cloudStatus && (
        <p>
          Paired school: {cloudStatus.schoolCode}. Storage:{" "}
          {cloudStatus.storage === "mongodb"
            ? "Durable MongoDB encrypted chunks"
            : "Checking"}
          . Recovery email: {cloudStatus.email || "Not verified"}. Recovery key:{" "}
          {cloudStatus.keyId ? "Registered" : "Not registered"}.
        </p>
      )}
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <label>
        Current {replacement ? "temporary installation owner" : "school owner"}{" "}
        password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {replacement && (
        <label>
          Permanent school code
          <input
            value={schoolCode}
            onChange={(e) => {
              setSchoolCode(e.target.value.trim().toUpperCase());
              setToken("");
              setBackups([]);
            }}
          />
        </label>
      )}
      <label>
        Recovery key
        <input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => {
            setKey(e.target.value.trim());
            setToken("");
            setBackups([]);
          }}
        />
      </label>
      {key && (
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => {
            navigator.clipboard
              .writeText(key)
              .then(() =>
                setMessage(
                  "Recovery key copied. Save it securely outside this computer.",
                ),
              )
              .catch(() =>
                setError(
                  "Clipboard unavailable. Select and copy the key from the input.",
                ),
              );
          }}
        >
          Copy recovery key
        </button>
      )}
      {!replacement && (
        <>
          <button
            className="btn secondary"
            disabled={busy || !password}
            onClick={() => run("status")}
          >
            Check cloud status
          </button>
          <label>
            Recovery email
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setChallenge("");
              }}
            />
          </label>
          <button
            className="btn secondary"
            disabled={busy || !password || !email}
            onClick={() => run("email.request", { email })}
          >
            Send email verification
          </button>
          <button
            className="btn secondary"
            disabled={busy || !password}
            onClick={() => run("key.add")}
          >
            Generate / replace recovery key
          </button>
          <button
            className="btn secondary"
            disabled={busy || !password || !key}
            onClick={() => run("upload", { recoveryKey: key })}
          >
            Back up school to cloud
          </button>
          <button
            className="btn danger"
            disabled={busy || !password}
            onClick={() => run("key.revoke")}
          >
            Revoke cloud recovery key
          </button>
        </>
      )}
      {replacement && (
        <button
          className="btn secondary"
          disabled={busy || !password || !key || !schoolCode}
          onClick={() => run("request", identity)}
        >
          Email recovery code
        </button>
      )}
      {challengeId && view === "details" && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => setView("verify")}
        >
          Continue verification
        </button>
      )}
      {challengeId && view === "verify" && (
        <>
          <BackButton disabled={busy} onBack={() => setView("details")} />
          {!replacement && (
            <p>
              Verification email: <strong>{email}</strong>
            </p>
          )}
          <label>
            Email verification code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <button
            className="btn secondary"
            disabled={busy || !password || !/^\d{6}$/.test(code)}
            onClick={() =>
              run(replacement ? "confirm" : "email.confirm", {
                ...(replacement ? identity : {}),
                challengeId,
                code,
              })
            }
          >
            Verify code
          </button>
        </>
      )}
      {token && view !== "archives" && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => setView("archives")}
        >
          Continue to archives
        </button>
      )}
      {backups.length > 0 && view === "archives" && (
        <BackButton disabled={busy} onBack={() => setView("verify")} />
      )}
      {backups.length > 0 && (view === "archives" || !replacement) && (
        <label>
          Cloud archives
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Choose archive</option>
            {backups.map((b) => (
              <option key={b._id} value={b._id}>
                {new Date(b.createdAt).toLocaleString("en-GB")} — {b.bytes}{" "}
                bytes — {b.status}
              </option>
            ))}
          </select>
        </label>
      )}
      {!replacement && selected && (
        <button
          className="btn secondary"
          disabled={busy || !password || !key}
          onClick={() =>
            run("upload", { recoveryKey: key, archiveId: selected })
          }
        >
          Resume selected cloud upload
        </button>
      )}
      {replacement && token && view === "archives" && (
        <button
          className="btn secondary"
          disabled={busy || !password || !selected || !key}
          onClick={() => run("import", { ...identity, token, id: selected })}
        >
          Import encrypted cloud archive
        </button>
      )}
    </section>
  );
}
