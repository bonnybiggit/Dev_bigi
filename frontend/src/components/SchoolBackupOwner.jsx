import { useEffect, useState } from "react";
import { api, errorMessage } from "../lib/api";
export default function SchoolBackupOwner({ school, onUpdate }) {
  const [admins, setAdmins] = useState([]),
    [ownerId, setOwner] = useState(school.backupOwnerId || ""),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    api
      .get(`/schools/${school._id}/administrators`)
      .then(({ data }) => setAdmins(data.administrators))
      .catch((e) => setError(errorMessage(e)));
  }, [school._id]);
  async function assign(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data } = await api.put(`/schools/${school._id}/backup-owner`, {
        ownerId,
        currentPassword: password,
      });
      onUpdate(data.school);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h3>School backup owner</h3>
      <p>
        Permanent code:{" "}
        <strong>{school.schoolCode || "Available after server upgrade"}</strong>
      </p>
      <p>
        Only the designated administrator can export and restore this school's
        encrypted records. Assign an active administrator after they have
        completed password setup.
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <form onSubmit={assign}>
        <label>
          Backup owner
          <select
            value={ownerId}
            onChange={(e) => setOwner(e.target.value)}
            required
          >
            <option value="">Choose administrator</option>
            {admins
              .filter((a) => a.isActive && !a.mustChangePassword)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.email})
                </option>
              ))}
          </select>
        </label>
        <label>
          Your Super Admin password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button className="btn primary" disabled={busy}>
          Assign backup owner
        </button>
      </form>
    </section>
  );
}
