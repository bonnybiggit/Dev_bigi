import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
export default function CloudSync() {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .get("/cloud-sync/status")
        .then((r) => {
          if (live) {
            setData(r.data);
            setError("");
          }
        })
        .catch((e) => {
          if (live) setError(errorMessage(e));
        });
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener("online", load);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("online", load);
      window.removeEventListener("focus", load);
    };
  }, []);
  async function act(toggle) {
    setBusy(true);
    setError("");
    try {
      const result = await api.post(
        toggle ? "/cloud-sync/settings" : "/cloud-sync/push",
        toggle ? { enabled: !data.enabled, currentPassword: password } : {},
        { timeout: 0 },
      );
      setData(result.data);
      setPassword("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <div>
      <div className="page-heading">
        <div>
          <h1>Secure Remote Portal Access</h1>
          <p>
            Keep the school LAN as the source of truth and publish a read-only
            parent/student portal copy.
          </p>
        </div>
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <section className="panel">
        <h2>Designated administrator control</h2>
        <p>
          Cloud access starts disabled. An operator must provision a separate
          HTTPS receiver and pair this school's permanent identity and secret
          before you enable it. No cloud account or deployment is created here.
        </p>
        <p>
          Portal account password hashes and the minimum school data needed by
          existing portal views are sent in encrypted snapshots. Administrator
          credentials, medical/admission files and backup secrets stay on the
          LAN.
        </p>
        {data && (
          <>
            <label>
              School remote portal address
              <input
                readOnly
                value={data.portalUrl || ""}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <p>
              Pairing:{" "}
              {data.paired
                ? "Configured for " + data.schoolCode
                : "Not configured"}
              . Once enabled, encrypted snapshots sync automatically about every
              minute; connection failures are queued on the Main Server and
              retried with backoff.
            </p>
            {data.refreshDue && (
              <p role="status">
                The acknowledged copy is old. A fresh snapshot is due; remote
                access pauses once the five-minute freshness limit is reached.
              </p>
            )}
            <dl>
              <dt>Cloud endpoint</dt>
              <dd>{data.endpoint}</dd>
              <dt>Synchronization</dt>
              <dd>
                {data.enabled ? "Enabled" : "Disabled"} · {data.status}
              </dd>
              <dt>Accepted revision</dt>
              <dd>{data.revision}</dd>
              <dt>Last issue</dt>
              <dd>{data.lastError || "None"}</dd>
              <dt>Pending retry</dt>
              <dd>
                {data.pending ? "Yes" : "No"} · attempts {data.attempts}
              </dd>
              <dt>Last school capture</dt>
              <dd>
                {data.lastCapturedAt
                  ? new Date(data.lastCapturedAt).toLocaleString("en-NG", {
                      timeZone: "Africa/Lagos",
                    })
                  : "Not yet synchronized"}
              </dd>
              <dt>Remote copy expires</dt>
              <dd>
                {data.expiresAt
                  ? new Date(data.expiresAt).toLocaleString("en-NG", {
                      timeZone: "Africa/Lagos",
                    })
                  : "No acknowledged copy"}
              </dd>
              <dt>Last acknowledgement</dt>
              <dd>
                {data.lastSuccess
                  ? new Date(data.lastSuccess).toLocaleString()
                  : "None"}
              </dd>
              <dt>Next attempt</dt>
              <dd>
                {data.nextAttempt
                  ? new Date(data.nextAttempt).toLocaleString()
                  : "None"}
              </dd>
            </dl>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act(true);
              }}
            >
              <label>
                Current administrator password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  maxLength={72}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="btn primary" disabled={busy || !password}>
                {data.enabled
                  ? "Disable cloud synchronization"
                  : "Enable cloud synchronization"}
              </button>
            </form>
            <button
              className="btn secondary"
              disabled={
                busy ||
                !data.enabled ||
                ["conflict", "blocked"].includes(data.status)
              }
              onClick={() => act(false)}
            >
              Synchronize now / retry pending batch
            </button>
          </>
        )}
        <p>
          Disabling stops new sends; an already delivered remote copy expires
          within five minutes of its capture. Offline LAN use continues. Cloud
          conflicts stop automatic sends and need operator reconciliation; no
          conflicting data is silently overwritten.
        </p>
      </section>
    </div>
  );
}
