import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
export default function SchoolBackupSchedule({ base }) {
  const [schedule, setSchedule] = useState(null),
    [enabled, setEnabled] = useState(false),
    [cloud, setCloud] = useState(false),
    [time, setTime] = useState("02:00"),
    [password, setPassword] = useState(""),
    [passphrase, setPassphrase] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get(base + "/schedule")
      .then(({ data }) => {
        if (live) {
          setSchedule(data.schedule);
          setEnabled(data.schedule.enabled);
          setCloud(data.schedule.cloud);
          setTime(data.schedule.time);
        }
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [base]);
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await api.post(base + "/schedule", {
        currentPassword: password,
        enabled,
        time,
        cloud,
        ...(enabled ? { passphrase } : {}),
      });
      setSchedule(data.schedule);
      setMessage(
        enabled
          ? "Encrypted daily backup scheduled. Keep the Main Server running; missed backups run after startup when due."
          : "Daily backup schedule disabled and its stored secret removed.",
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      setPassword("");
      setPassphrase("");
    }
  }
  return (
    <section className="panel profile-panel" aria-busy={busy}>
      <h2>Scheduled encrypted school backups</h2>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {schedule?.available === false ? (
        <p>Configure this school's schedule on the Main Server desktop.</p>
      ) : (
        schedule && (
          <>
            <p>
              Daily at the selected time in Africa/Lagos. The passphrase is
              protected for this Windows account. Keep an independent copy; it
              is never returned by the server.
            </p>
            <p>
              Last local backup: {schedule.lastLocalDate || "Not run"}. Last
              cloud backup: {schedule.lastCloudDate || "Not run"}.
            </p>
            {schedule.lastError && <p role="alert">{schedule.lastError}</p>}
            <form onSubmit={save}>
              <fieldset disabled={busy}>
                <label>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />{" "}
                  Enable daily backup
                </label>
                <label>
                  Time (Africa/Lagos)
                  <input
                    type="time"
                    value={time}
                    required
                    onChange={(e) => setTime(e.target.value)}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={cloud}
                    disabled={!enabled}
                    onChange={(e) => setCloud(e.target.checked)}
                  />{" "}
                  Also upload to the school's paired cloud vault
                </label>
                <p>
                  For cloud schedules, verify the recovery email and register a
                  recovery key first. Use that key as the passphrase. If the
                  internet is unavailable, the local encrypted archive is kept
                  and cloud upload retries.
                </p>
                <label>
                  Current school owner password
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                {enabled && (
                  <label>
                    {cloud
                      ? "Registered school cloud recovery key"
                      : "Archive recovery passphrase"}
                    <input
                      type="password"
                      autoComplete="off"
                      required
                      minLength={16}
                      maxLength={256}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                    />
                  </label>
                )}
                <button className="btn primary" disabled={busy}>
                  {busy ? "Saving protected schedule..." : "Save schedule"}
                </button>
              </fieldset>
            </form>
          </>
        )
      )}
    </section>
  );
}
