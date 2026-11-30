import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
export default function ParentPortalAccount({ guardian }) {
  const [data, setData] = useState(null),
    [email, setEmail] = useState(guardian.email || ""),
    [reason, setReason] = useState(""),
    [secret, setSecret] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const base = `/school/guardians/${guardian._id}`;
  const load = useCallback(async () => {
    const r = await api.get(`${base}/portal-account`);
    setData(r.data);
  }, [base]);
  useEffect(() => {
    load().catch((e) => setError(errorMessage(e)));
  }, [load]);
  async function perform(work) {
    setBusy(true);
    setError("");
    setSecret("");
    try {
      await work();
      setReason("");
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  function account(action) {
    return perform(async () => {
      const r = await api.post(`${base}/portal-account`, {
        action,
        reason,
        ...(action === "create" ? { email } : {}),
      });
      setSecret(r.data.temporaryPassword || "");
    });
  }
  return (
    <section className="panel profile-panel">
      <h2>Parent Portal account & verified children</h2>
      <p>
        Verify the guardian's identity and authority for each child before
        granting access. Shared names, phone numbers or email addresses do not
        establish authority.
      </p>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {secret && (
        <p role="status">
          Temporary password (shown only now): <code>{secret}</code>. Deliver
          privately. The parent must change it on first login.{" "}
          <button type="button" onClick={() => setSecret("")}>
            Dismiss
          </button>
        </p>
      )}
      {data && (
        <>
          <p>
            {data.account
              ? `${data.account.email}: ${data.account.isActive ? "Active" : "Disabled"}${data.account.mustChangePassword ? " — password change required" : ""}`
              : "No parent login has been provisioned."}
          </p>
          <p>
            Sign in at <a href="/parent-login">Parent Login</a>.
          </p>
          {!data.account && (
            <label>
              Verified login email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="off"
              />
            </label>
          )}
          <label>
            Reason / verification evidence (no passwords)
            <input
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="parent-child-nav">
            {(data.account
              ? [data.account.isActive ? "deactivate" : "activate", "reset"]
              : ["create"]
            ).map((action) => (
              <button
                className="btn secondary"
                disabled={
                  busy ||
                  reason.trim().length < 3 ||
                  (action === "create" && !email)
                }
                key={action}
                onClick={() => account(action)}
              >
                {
                  {
                    create: "Create parent account",
                    activate: "Activate account",
                    deactivate: "Disable account",
                    reset: "Reset password",
                  }[action]
                }
              </button>
            ))}
          </div>
          <h3>Child access</h3>
          {data.links.length === 0 && (
            <p>
              Add a guardian-child relationship below, then verify it here.
              Reload this profile after adding links.
            </p>
          )}
          {data.links.map(
            (link) =>
              link.studentId && (
                <p key={link._id}>
                  {link.studentId.firstName} {link.studentId.lastName} (
                  {link.studentId.admissionNumber}) —{" "}
                  {link.portalVerified ? "Verified" : "Not verified"}{" "}
                  <button
                    className="btn secondary"
                    disabled={busy || reason.trim().length < 3}
                    onClick={() =>
                      perform(() =>
                        api.put(`${base}/portal-links/${link.studentId._id}`, {
                          verified: !link.portalVerified,
                          reason,
                        }),
                      )
                    }
                  >
                    {link.portalVerified
                      ? "Revoke access"
                      : "Verify child access"}
                  </button>
                </p>
              ),
          )}
          <h3>Recent account / link audit</h3>
          {data.audit.map((row) => (
            <p key={row._id}>
              {new Date(row.createdAt).toLocaleString()} — {row.action}:{" "}
              {row.reason}
            </p>
          ))}
        </>
      )}
    </section>
  );
}
