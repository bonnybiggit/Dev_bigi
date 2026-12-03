import { useAuth } from "../context/AuthContext";
import { useWorkspaceLicense } from "../context/WorkspaceLicenseContext";
export default function LicenseNotice() {
  const { user } = useAuth();
  const status = useWorkspaceLicense();
  if (!status?.reminder) return null;
  return (
    <aside
      className={`alert ${status.readOnly ? "error" : "success"} no-print`}
      role="status"
    >
      {status.reminder}{" "}
      {status.state === "grace" &&
        `Read-only access starts ${new Date(status.graceEndsAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos" })} WAT.`}{" "}
      {user?.role === "school_admin" && (
        <a href="/school/license">Manage license</a>
      )}
    </aside>
  );
}
