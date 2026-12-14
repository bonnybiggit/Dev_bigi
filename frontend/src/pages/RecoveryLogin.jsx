import { useState } from "react";
import { Navigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import AuthFrame from "../components/AuthFrame";
import { useAuth } from "../context/AuthContext";
import { errorMessage } from "../lib/api";
export default function RecoveryLogin() {
  const { user, recoveryLogin } = useAuth();
  const [busy, setBusy] = useState(false),
    [visible, setVisible] = useState(false),
    [error, setError] = useState("");
  if (user?.recoveryOnly) return <Navigate to="/school-recovery" replace />;
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await recoveryLogin({
        email: form.get("email").trim(),
        password: form.get("password"),
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthFrame>
      <div className="auth-heading">
        <h1>Resume school recovery</h1>
        <p>
          Sign in with the temporary recovery account on an empty Main Server
          installation. This account can only inspect and recover school
          archives.
        </p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <label>
          Email
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            maxLength={254}
          />
        </label>
        <label>Password</label>
        <div className="input-icon">
          <input
            name="password"
            type={visible ? "text" : "password"}
            required
            autoComplete="current-password"
            maxLength={72}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={visible ? "Hide password" : "Show password"}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? "Verifying local recovery access..." : "Resume recovery"}
        </button>
      </form>
    </AuthFrame>
  );
}
