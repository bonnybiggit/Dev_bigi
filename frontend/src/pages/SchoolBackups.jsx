import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import BackupInspection, { backupSize } from "../components/BackupInspection";
import SchoolBackupSchedule from "../components/SchoolBackupSchedule";
import CloudBackups from "../components/CloudBackups";
import BackButton from "../components/BackButton";
export default function SchoolBackups({ replacement = false }) {
  const { user } = useAuth(),
    base = `/school-backups/${replacement ? "replacement" : user.schoolId}`;
  const [rows, setRows] = useState([]),
    [selected, setSelected] = useState(""),
    [schoolCode, setCode] = useState(""),
    [password, setPassword] = useState(""),
    [passphrase, setPhrase] = useState(""),
    [archiveOwnerPassword, setArchivePassword] = useState(""),
    [file, setFile] = useState(null),
    [confirmation, setConfirmation] = useState(""),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [stage, setStage] = useState(null);
  const [reviewStage, setReviewStage] = useState(true);
  const [inspection, setInspection] = useState(null),
    [operation, setOperation] = useState(""),
    [progress, setProgress] = useState(null);
  async function load() {
    const { data } = await api.get(base);
    setRows(data.backups);
  }
  useEffect(() => {
    let live = true;
    api
      .get(base)
      .then(({ data }) => {
        if (live) setRows(data.backups);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [base]);
  const credentials = () => ({
    currentPassword: password,
    passphrase,
    ...(replacement ? { archiveOwnerPassword } : {}),
  });
  async function perform(
    work,
    label = "Verifying encrypted archive and authorization...",
  ) {
    setBusy(true);
    setOperation(label);
    setProgress(null);
    setError("");
    setNotice("");
    try {
      const refresh = await work();
      if (refresh !== false) {
        try {
          await load();
        } catch {
          setError(
            "Operation completed, but the archive list could not refresh. Refresh the list to continue.",
          );
        }
      }
    } catch (e) {
      if (e.response?.data instanceof Blob) {
        try {
          setError(
            JSON.parse(await e.response.data.text()).message ||
              "Download failed. Your encrypted archive is retained.",
          );
        } catch {
          setError(
            "Download failed. Your encrypted archive is retained; retry when connected.",
          );
        }
      } else setError(errorMessage(e));
    } finally {
      setBusy(false);
      setOperation("");
      setProgress(null);
      setPassword("");
      setPhrase("");
      setArchivePassword("");
    }
  }
  async function download() {
    await perform(async () => {
      const response = await api.post(
        `${base}/${selected}/download`,
        { currentPassword: password },
        {
          responseType: "blob",
          timeout: 0,
          onDownloadProgress: (e) =>
            setProgress(
              e.total ? Math.round((e.loaded / e.total) * 100) : null,
            ),
        },
      );
      const url = URL.createObjectURL(response.data),
        a = document.createElement("a");
      a.href = url;
      a.download = `${schoolCode || "School"}-${selected}.schooltenant`;
      a.click();
      setNotice(
        "Encrypted archive sent to your browser. Confirm the saved file in Downloads and keep its recovery passphrase separately.",
      );
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "Checking integrity and downloading encrypted archive...");
  }
  return (
    <div className="backup-workspace" aria-busy={busy}>
      <BackButton disabled={busy} />
      <div className="page-heading">
        <div>
          <h1>
            {replacement
              ? "Recover a school archive"
              : "School Backup & Recovery"}
          </h1>
          <p>
            {replacement
              ? "Use an empty replacement installation. Your archive, recovery passphrase and archived school owner's password are required."
              : "Designated school owner only. Exports include all school records and school account hashes; keep the archive and recovery passphrase separately."}
          </p>
        </div>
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
      {busy && (
        <div className="backup-progress" role="status">
          <p>{operation} Keep this page open.</p>
          <progress
            max="100"
            value={progress ?? undefined}
            aria-label={operation}
          />
          {progress !== null && <span>{progress}%</span>}
        </div>
      )}
      {!replacement && <SchoolBackupSchedule base={base} />}
      <CloudBackups
        replacement={replacement}
        onImport={async (backup) => {
          await load();
          setSelected(backup.id);
          setInspection(null);
          setStage(null);
        }}
      />
      <section className="panel profile-panel">
        <h2>Authorize an operation</h2>
        <p>
          Re-enter credentials for each operation. Passwords are not stored in
          your browser.
        </p>
        <label>
          Your current{" "}
          {replacement ? "temporary installation owner" : "school owner"}{" "}
          password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label>
          Archive recovery passphrase (at least 16 characters)
          <input
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(e) => setPhrase(e.target.value)}
          />
        </label>
        {replacement && (
          <label>
            Archived school owner's password
            <input
              type="password"
              autoComplete="off"
              value={archiveOwnerPassword}
              onChange={(e) => setArchivePassword(e.target.value)}
            />
          </label>
        )}
        {!replacement && (
          <button
            className="btn primary"
            disabled={busy || !password || passphrase.length < 16}
            onClick={() =>
              perform(async () => {
                setOperation(
                  "Creating and verifying encrypted school archive...",
                );
                const { data } = await api.post(base, credentials(), {
                  timeout: 0,
                });
                setInspection(null);
                setStage(null);
                setSelected(data.backup.id);
                setCode(data.backup.schoolCode);
                setNotice(
                  "Encrypted school archive created. Download it and retain its passphrase separately.",
                );
              })
            }
          >
            Create school archive
          </button>
        )}
      </section>
      <section className="panel profile-panel">
        <h2>Encrypted archives</h2>
        <button
          className="btn secondary"
          disabled={busy}
          onClick={() => perform(async () => {}, "Refreshing archive list...")}
        >
          Refresh archives
        </button>
        {selected && (
          <p>
            {rows.find((r) => r.id === selected)?.schoolName ||
              "Selected archive"}{" "}
            - {backupSize(rows.find((r) => r.id === selected)?.bytes)} -{" "}
            {rows.find((r) => r.id === selected)?.totalRecords ?? "Inspect for"}{" "}
            records
          </p>
        )}
        <label>
          Import a school archive
          <input
            type="file"
            accept=".schooltenant"
            onChange={(e) => setFile(e.target.files[0] || null)}
          />
        </label>
        <button
          className="btn secondary"
          disabled={busy || !file}
          onClick={() =>
            perform(async () => {
              setOperation("Uploading encrypted school archive...");
              const { data } = await api.post(`${base}/upload`, file, {
                headers: { "Content-Type": "application/octet-stream" },
                onUploadProgress: (e) =>
                  setProgress(
                    e.total ? Math.round((e.loaded / e.total) * 100) : null,
                  ),
                timeout: 0,
              });
              setSelected(data.backup.id);
              setStage(null);
              setNotice(
                "Uploaded. Inspect the archive before staging recovery.",
              );
            })
          }
        >
          Upload encrypted archive
        </button>
        <label>
          Select archive
          <select
            value={selected}
            disabled={busy}
            onChange={(e) => {
              setInspection(null);
              setSelected(e.target.value);
              setStage(null);
              setCode(
                rows.find((r) => r.id === e.target.value)?.schoolCode || "",
              );
            }}
          >
            <option value="">Choose archive</option>
            {rows.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.createdAt).toLocaleString("en-GB")} —{" "}
                {r.schoolCode || "Imported archive"} — {r.status}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn secondary"
          disabled={busy || !selected || !password}
          onClick={download}
        >
          Download encrypted archive
        </button>
        <button
          className="btn secondary"
          disabled={busy || !selected || !password || !passphrase}
          onClick={() =>
            perform(async () => {
              const { data } = await api.post(
                `${base}/${selected}/inspect`,
                { ...credentials(), preview: true },
                { timeout: 0 },
              );
              setInspection(data.manifest);
              setCode(data.manifest.schoolCode);
              setNotice(
                `Verified ${data.manifest.schoolCode}: ${data.manifest.collections.reduce((sum, c) => sum + c.count, 0)} records. No live records changed.`,
              );
            })
          }
        >
          Inspect archive
        </button>
      </section>
      <BackupInspection manifest={inspection} />
      <section className="panel profile-panel">
        <h2>Staged restoration</h2>
        <label>
          Permanent school code
          <input
            value={schoolCode}
            onChange={(e) => setCode(e.target.value.trim().toUpperCase())}
          />
        </label>
        <button
          className="btn secondary"
          disabled={
            busy || !selected || !password || !passphrase || !schoolCode
          }
          onClick={() =>
            perform(async () => {
              setOperation(
                "Verifying and staging an isolated recovery copy...",
              );
              const { data } = await api.post(
                `${base}/${selected}/stage`,
                { ...credentials(), schoolCode },
                { timeout: 0 },
              );
              setStage(data.stage);
              setReviewStage(true);
              setNotice(
                "School archive verified in an inactive stage. Live records have not changed.",
              );
            })
          }
        >
          Create verified stage
        </button>
        {stage && !reviewStage && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setReviewStage(true)}
          >
            Continue to restoration review
          </button>
        )}
        {stage && reviewStage && (
          <>
            <BackButton disabled={busy} onBack={() => setReviewStage(false)} />
            <p>
              Verified stage for <strong>{stage.schoolCode}</strong>. Activation
              replaces only this school's records and revokes its sessions.{" "}
              {replacement
                ? "The temporary installation owner is retained."
                : "An encrypted pre-restore school archive is retained automatically."}{" "}
              Review unsaved work before continuing.
            </p>
            <label>
              Reason
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label>
              Type RESTORE SCHOOL
              <input
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
              />
            </label>
            <button
              className="btn danger"
              disabled={
                busy ||
                confirmation !== "RESTORE SCHOOL" ||
                reason.trim().length < 3 ||
                !password ||
                !passphrase
              }
              onClick={() =>
                perform(async () => {
                  setOperation(
                    "Saving a pre-restore copy and activating this school restoration...",
                  );
                  await api.post(
                    `${base}/${selected}/activate`,
                    { ...credentials(), schoolCode, confirmation, reason },
                    { timeout: 0 },
                  );
                  setStage(null);
                  setNotice(
                    "School restored. Sign out and sign in at School Login using the archived school account passwords. Keep the archive and pre-restore copy.",
                  );
                  // The restored school's sessions have just been revoked.
                  return false;
                })
              }
            >
              Activate school restoration
            </button>
          </>
        )}
      </section>
    </div>
  );
}
