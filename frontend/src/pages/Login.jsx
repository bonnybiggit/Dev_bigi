import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { useCloudAccess } from "../context/CloudAccessContext";
import AuthFrame from "../components/AuthFrame";
import LoginSchoolPicker from "../components/LoginSchoolPicker";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { dashboardPath } from "../lib/navigation";
import useLoginSchool from "../hooks/useLoginSchool";
export default function Login({
  schoolLogin = false,
  teacherLogin = false,
  parentLogin = false,
}) {
  const { user, loading, login } = useAuth();
  const { readOnly } = useCloudAccess();
  const schoolPortal = schoolLogin || teacherLogin || parentLogin;
  const context = useLoginSchool(schoolPortal);
  const [ownerAccess, setOwnerAccess] = useState(null),
    [visible, setVisible] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (schoolPortal) return;
    let live = true;
    api
      .get("/auth/installation")
      .then(({ data }) => {
        if (live) setOwnerAccess(data.ownerAccess);
      })
      .catch(() => {
        if (live) setOwnerAccess(false);
      });
    return () => {
      live = false;
    };
  }, [schoolPortal]);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const schoolId = context.schoolId;
      await login(
        {
          email: form.get("email").trim(),
          password: form.get("password"),
          ...(schoolPortal && schoolId
            ? schoolId.toUpperCase().startsWith("SCH-")
              ? { schoolCode: schoolId.toUpperCase() }
              : { schoolId }
            : {}),
        },
        schoolLogin,
        teacherLogin,
        false,
        parentLogin,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (readOnly && (schoolLogin || teacherLogin))
    return <Navigate to="/portals" replace />;
  if (!schoolPortal && ownerAccess === false)
    return <Navigate to="/portals" replace />;
  if (loading || (!schoolPortal && ownerAccess === null))
    return <div className="screen-loading">Opening your workspace...</div>;
  if (user) return <Navigate to={dashboardPath(user)} replace />;
  const title = schoolLogin
    ? "School Administrator"
    : teacherLogin
      ? "Teacher"
      : parentLogin
        ? "Parent"
        : "Platform Administrator";
  return (
    <AuthFrame school={context.school} schoolQuery={context.schoolQuery}>
      <div className="auth-heading">
        <div className="eyebrow">{title} PORTAL</div>
        <h1>Welcome back</h1>
        <p>
          {parentLogin
            ? "View your verified children's school records."
            : teacherLogin
              ? "Access your assigned classes and teaching records."
              : schoolLogin
                ? "Sign in to manage your school."
                : "Sign in to your platform workspace."}
        </p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        {schoolPortal && <LoginSchoolPicker {...context} />}
        <label htmlFor="email">Email address</label>
        <div className="input-icon">
          <Mail size={18} aria-hidden="true" />
          <input
            id="email"
            name="email"
            type="email"
            placeholder="you@school.com"
            autoComplete="username"
            required
            maxLength={254}
          />
        </div>
        <label htmlFor="password">Password</label>
        <div className="input-icon">
          <LockKeyhole size={18} aria-hidden="true" />
          <input
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            placeholder="Enter your password"
            autoComplete="current-password"
            required
            maxLength={72}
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
        <ShieldCheck size={15} aria-hidden="true" />
        Use the account provided by your school.
      </p>
      {schoolLogin && (
        <Link className="auth-register" to="/register">
          Register a school
        </Link>
      )}
    </AuthFrame>
  );
}
