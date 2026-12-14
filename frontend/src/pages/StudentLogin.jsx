import { useState } from "react";
import { Navigate } from "react-router-dom";
import { Eye, EyeOff, LockKeyhole, GraduationCap } from "lucide-react";
import AuthFrame from "../components/AuthFrame";
import LoginSchoolPicker from "../components/LoginSchoolPicker";
import { useAuth } from "../context/AuthContext";
import { dashboardPath } from "../lib/navigation";
import { errorMessage } from "../lib/api";
import useLoginSchool from "../hooks/useLoginSchool";
export default function StudentLogin() {
  const { user, loading, login } = useAuth(),
    context = useLoginSchool();
  const [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (loading)
    return <div className="screen-loading">Opening your workspace...</div>;
  if (user) return <Navigate to={dashboardPath(user)} replace />;
  async function submit(event) {
    event.preventDefault();
    setError("");
    if (!/^[a-f\d]{24}$/i.test(context.schoolId))
      return setError(
        "Choose your school and wait for its details to load before signing in.",
      );
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await login(
        {
          schoolId: context.schoolId,
          admissionNumber: form.get("admissionNumber").trim(),
          password: form.get("password"),
        },
        false,
        false,
        true,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthFrame school={context.school} schoolQuery={context.schoolQuery}>
      <div className="auth-heading">
        <div className="eyebrow">STUDENT PORTAL</div>
        <h1>Student sign in</h1>
        <p>Use the admission number and password provided by your school.</p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <LoginSchoolPicker {...context} required />
        <label htmlFor="admissionNumber">Admission number</label>
        <div className="input-icon">
          <GraduationCap size={18} aria-hidden="true" />
          <input
            id="admissionNumber"
            name="admissionNumber"
            required
            maxLength={40}
            autoComplete="username"
            placeholder="Your admission number"
          />
        </div>
        <label htmlFor="password">Password</label>
        <div className="input-icon">
          <LockKeyhole size={18} aria-hidden="true" />
          <input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            required
            maxLength={72}
            autoComplete="current-password"
            placeholder="Enter your password"
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <button
          className="btn primary auth-submit"
          disabled={busy || context.detecting}
        >
          {busy ? "Signing in..." : "Sign in"}
        </button>
      </form>
      <p className="auth-help">
        Forgot your password? Ask your school administrator for help.
      </p>
    </AuthFrame>
  );
}
