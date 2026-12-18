import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Eye, EyeOff, ArrowRight } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCloudAccess } from "../context/CloudAccessContext";
import { ThemeControl } from "../context/ThemeContext";
import LoginSchoolPicker from "../components/LoginSchoolPicker";
import InstallApp from "../components/InstallApp";
import useLoginSchool from "../hooks/useLoginSchool";
import { brand, productIcon } from "../lib/branding";
import { roles, recovery } from "../lib/accountHelp";
import { ChatLink, SupportFooter } from "../components/PublicSupport";
import "./Landing.css";

function loginError(status) {
  switch (status) {
    case 400:
    case 401:
    case 422:
      return "Check your role, school ID and sign-in details, then try again.";
    case 403:
      return "Sign-in is unavailable for this account. If you have a temporary password, use the school network. Otherwise, contact your school.";
    case 429:
      return "Too many sign-in attempts. Please try again in 15 minutes.";
    default:
      return "Unable to sign in right now. Check your connection and try again.";
  }
}

function Campus() {
  return (
    <svg
      className="campus"
      viewBox="0 0 400 220"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="285" cy="105" r="85" fill="#ffffff0d" stroke="none" />
      <path d="M200 62V13l45 8-45 10" fill="#e6b74a" />
      <path d="M20 197h360M48 197v-84h85m134 0h85v84M38 113l23-22h86m106 0h86l23 22M133 197v-87h134v87M119 110l81-48 81 48z" />
      <circle cx="200" cy="90" r="9" />
      <path d="M200 84v6l4 2M175 197v-33a25 25 0 0 1 50 0v33M200 139v58M150 125v60m100 0v-60" />
      {[65, 100, 286, 321].map((x) => (
        <path
          key={x}
          d={`M${x} 129h14v19h-14z m0 35h14v19h-14z`}
          fill="#e6b74a"
          stroke="none"
        />
      ))}
      <path d="M72 47q9-2 15 6 5-9 15-9M105 31q7 0 11 6 4-7 11-7" />
    </svg>
  );
}

export default function Landing() {
  const { login } = useAuth();
  const { readOnly } = useCloudAccess();
  const school = useLoginSchool();
  const [selection, setSelection] = useState("school_admin");
  const available = Object.keys(roles).filter(
    (key) => !readOnly || ["parent", "student"].includes(key),
  );
  const role = available.includes(selection) ? selection : available[0];
  const student = role === "student";
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef(null);
  async function submit(event) {
    event.preventDefault();
    if (busy || school.detecting) return;
    const form = new FormData(event.currentTarget);
    const id = school.schoolId;
    const identifier = form.get("identifier").trim();
    if (!identifier)
      return setError(
        student ? "Enter your admission number." : "Enter your email address.",
      );
    if (student && !/^[a-f\d]{24}$/i.test(id))
      return setError(
        "Enter your school ID or wait for the school code to resolve.",
      );
    const credentials = student
      ? { schoolId: id, admissionNumber: identifier }
      : { email: identifier };
    if (!student && id) {
      if (/^sch-/i.test(id)) credentials.schoolCode = id.toUpperCase();
      else credentials.schoolId = id;
    }
    setError("");
    setBusy(true);
    try {
      await login(
        { ...credentials, password: form.get("password") },
        role === "school_admin",
        role === "teacher",
        student,
        role === "parent",
      );
    } catch (err) {
      setError(loginError(err.response?.status));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page landing">
      <header className="auth-topbar">
        <strong>
          <img src={productIcon} alt="" width="38" height="38" />
          {brand.productName}
        </strong>
        <InstallApp />
        <ThemeControl />
      </header>
      <main className="auth-main">
        <div className="landing-panel">
          <section className="landing-intro">
            <span>School portal</span>
            <h1>
              Welcome to <b>{brand.productName}</b>
            </h1>
            <p>
              Sign in to manage your school, teach your classes or follow a
              student’s progress.
            </p>
            <Campus />
          </section>
          <section className="auth-card">
            <h2>Sign in</h2>
            {school.school && (
              <p className="landing-school">{school.school.name}</p>
            )}
            <form className="auth-form" onSubmit={submit}>
              <label>
                Role
                <select
                  name="role"
                  value={role}
                  disabled={busy}
                  onChange={(e) => {
                    setSelection(e.target.value);
                    setVisible(false);
                    setError("");
                  }}
                >
                  {available.map((key) => (
                    <option key={key} value={key}>
                      {roles[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {student ? "Admission Number" : "Email address"}
                <input
                  key={role}
                  name="identifier"
                  type={student ? "text" : "email"}
                  autoComplete="username"
                  required
                  maxLength={student ? 40 : 254}
                  placeholder={
                    student ? "Your admission number" : "you@school.com"
                  }
                />
              </label>
              <label htmlFor="landing-password">Password</label>
              <div className="input-icon">
                <input
                  key={role}
                  id="landing-password"
                  name="password"
                  type={visible ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  maxLength={72}
                  placeholder="Enter your password"
                />
                <button
                  className="password-toggle"
                  type="button"
                  aria-label={visible ? "Hide password" : "Show password"}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              <LoginSchoolPicker {...school} required={student} />
              {error && (
                <div className="alert error" role="alert">
                  {error}
                </div>
              )}
              <button
                type="button"
                className="landing-link"
                onClick={() => dialog.current.showModal()}
              >
                Forgot Password?
              </button>
              <button
                className="btn primary auth-submit"
                disabled={busy || school.detecting}
              >
                {busy ? "Signing in…" : "Sign In"}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </form>
            <p className="landing-register">
              Don’t have a school account?{" "}
              <Link to="/register">Register Your School</Link>
            </p>
          </section>
        </div>
      </main>
      <SupportFooter />
      <dialog ref={dialog} aria-labelledby="guide-title">
        <h2 id="guide-title">Forgot Password?</h2>
        <strong>{roles[role]}</strong>
        <p>{recovery[role]}</p>
        <p>Never share your password or verification codes with support.</p>
        <div>
          <ChatLink />
          <button className="btn" onClick={() => dialog.current.close()}>
            Back to sign in
          </button>
        </div>
      </dialog>
    </div>
  );
}
