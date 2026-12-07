import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import BackButton from "../components/BackButton";
export default function Licenses() {
  const [status, setStatus] = useState(null),
    [schoolCode, setSchoolCode] = useState(""),
    [password, setPassword] = useState(""),
    [token, setToken] = useState(""),
    [activationCode, setActivationCode] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const { data } = await api.get("/licenses/status");
    setStatus(data);
    if (data.schoolCode) setSchoolCode(data.schoolCode);
  }, []);
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);
  async function perform(work) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      await load();
      window.dispatchEvent(new Event("school-license-updated"));
      setMessage("License activated. Access status refreshed.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <div className="backup-workspace" aria-busy={busy}>
      <BackButton disabled={busy} />
      <div className="page-heading">
        <div>
          <h1>Licenses and subscriptions</h1>
          <p>
            Signed licenses work offline. Send the platform owner your permanent
            school code and installation ID.
          </p>
        </div>
        {status?.canIssue && (
          <Link className="btn primary" to="/owner">
            Open private Owner Console
          </Link>
        )}
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="alert success" role="status">
          {message}
        </p>
      )}
      <section className="panel profile-panel">
        <h2>Installation license</h2>
        <p>
          Status: <strong>{status?.state || "Loading"}</strong>
        </p>
        <p>
          Installation ID:{" "}
          <code>{status?.installationId || "Licensing is not configured"}</code>
        </p>
        {status?.license && (
          <p>
            {status.license.package.name} / {status.license.term} / Expires{" "}
            {new Date(status.license.expiresAt).toLocaleString("en-GB", {
              timeZone: "Africa/Lagos",
            })}{" "}
            WAT / Grace ends{" "}
            {new Date(status.graceEndsAt).toLocaleString("en-GB", {
              timeZone: "Africa/Lagos",
            })}{" "}
            WAT
          </p>
        )}
        {status?.reminder && <p>{status.reminder}</p>}
        <label>
          Current password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label>
          Permanent school code
          <input
            value={schoolCode}
            readOnly={Boolean(status?.schoolCode)}
            onChange={(e) => setSchoolCode(e.target.value.trim().toUpperCase())}
          />
        </label>
        {status?.schoolCode && status.onlineActivation && (
          <>
            <h3>Online activation</h3>
            <p>
              Enter the activation code supplied privately by the platform
              owner. Internet is required to contact a remote issuer.
            </p>
            <label>
              Activation code
              <input
                autoComplete="off"
                value={activationCode}
                onChange={(e) => setActivationCode(e.target.value.trim())}
              />
            </label>
            <button
              className="btn primary"
              disabled={busy || !password || !activationCode}
              onClick={() =>
                perform(async () => {
                  await api.post("/licenses/activate", {
                    currentPassword: password,
                    activationCode,
                  });
                  setActivationCode("");
                })
              }
            >
              Activate online
            </button>
          </>
        )}
        <h3>Offline license import</h3>
        <label>
          License file
          <input
            type="file"
            accept=".schoollicense,.txt"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 12000) {
                setError("License file is too large.");
                return;
              }
              try {
                setToken((await file.text()).trim());
              } catch {
                setError("Could not read license file.");
              }
            }}
          />
        </label>
        <label>
          Signed license
          <textarea
            rows={4}
            value={token}
            onChange={(e) => setToken(e.target.value.trim())}
          />
        </label>
        <button
          className="btn primary"
          disabled={busy || !password || !token || !schoolCode}
          onClick={() =>
            perform(() =>
              api.post("/licenses/import", {
                currentPassword: password,
                schoolCode,
                token,
              }),
            )
          }
        >
          Import license / transfer file
        </button>
        <p>
          A transfer file activates its named replacement installation and
          retires the old installation when imported there. Apply it to both
          computers.
        </p>
      </section>
    </div>
  );
}
