import { lazy, Suspense, useEffect, useState } from "react";
import "./Register.css";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
const LocationFields = lazy(() => import("../components/LocationFields"));
function detailsError(account, school) {
  for (const [label, value] of [
    ["administrator name", account.adminName],
    ["school name", school.name],
    ["country", school.country],
    ["town or city", school.city],
  ]) {
    if (value.trim().length < 2)
      return "Enter at least two characters for the " + label + ".";
  }
  if (
    account.password.length < 12 ||
    new TextEncoder().encode(account.password).length > 72
  )
    return "Use 12 to 72 characters for your password. Some characters take more than one byte, and the limit is 72 bytes.";
  if (account.password !== account.confirmation)
    return "Passwords do not match. Enter the same password in both fields.";
  const phone = school.phone.trim();
  if (
    phone &&
    (!/^\+?[\d ()-]{7,30}$/.test(phone) || phone.replace(/\D/g, "").length < 7)
  )
    return "Enter a school phone number with at least seven digits, or leave it blank.";
}

function registrationError(error, verifying = false) {
  const response = error.response;
  if (response?.data?.code === "REGISTRATION_EMAIL_IN_USE")
    return "This email is already registered. Sign in to your existing account or use another administrator email.";
  if (response?.status === 429)
    return "Too many requests. Wait before trying again. Repeated requests may require a ten-minute wait.";
  if (verifying && [400, 403, 422].includes(response?.status))
    return "We could not verify that code. Check the latest six-digit code or request another after the countdown.";
  if ([400, 403, 409, 422].includes(response?.status))
    return "Registration was not accepted. Check the administrator email and school details. If the school already exists, sign in or contact your provider.";
  return verifying
    ? "We could not confirm registration. Keep this page open and retry with the same code. Contact your provider if this continues."
    : "Unable to reach the registration service. Check your connection and try again.";
}

export default function Register({ onComplete, onBack, onBusyChange }) {
  const [availability, setAvailability] = useState(null),
    [pending, setPending] = useState(null);
  const [school, setSchool] = useState({
    name: "",
    address: "",
    city: "",
    country: "Nigeria",
    state: "",
    lga: "",
    town: "",
    phone: "",
    schoolType: "Primary",
  });
  const [choice, setChoice] = useState("trial"),
    [code, setCode] = useState("");
  const [account, setAccount] = useState({
    adminName: "",
    email: "",
    password: "",
    confirmation: "",
  });
  const [recipient, setRecipient] = useState("");
  const [expired, setExpired] = useState(false);
  const [verification, setVerification] = useState("idle");
  const [screen, setScreen] = useState("details"),
    [delivery, setDelivery] = useState("queued"),
    [retryAt, setRetryAt] = useState(0),
    [clock, setClock] = useState(Date.now());
  const remaining = Math.max(0, Math.ceil((retryAt - clock) / 1000));
  const [done, setDone] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    api
      .get("/registration")
      .then((r) => setAvailability(r.data))
      .catch(() => setAvailability({ unavailable: true }));
  }, []);
  useEffect(() => {
    if (!pending || done || expired || verification === "submitting") return;
    let active = true;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    const refresh = async () => {
      try {
        const { data } = await api.post("/registration/status", pending);
        if (!active) return;
        setDelivery(data.delivery);
        setRecipient(data.email);
        setRetryAt(Date.now() + data.retryAfterSeconds * 1000);
      } catch (e) {
        if (active) {
          setDelivery("unknown");
          if (e.response?.status === 403) {
            // Status also returns 403 for completed registrations. Keep the
            // original proof available for the existing verify/complete retry.
            if (verification === "interrupted") {
              setDelivery("unconfirmed");
              return;
            }
            setExpired(true);
            setScreen("details");
            setError("");
          }
        }
      }
    };
    refresh();
    const poll = setInterval(refresh, 15000);
    return () => {
      active = false;
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [pending, done, expired, verification]);
  async function resend() {
    if (busy || remaining) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/registration/challenge", pending);
      setVerification("idle");
      setPending(data);
      setCode("");
      setDelivery("queued");
      setRetryAt(Date.now() + 60000);
      setClock(Date.now());
    } catch (e) {
      setError(registrationError(e));
      if (e.response?.status === 429) setRetryAt(Date.now() + 60000);
    } finally {
      setBusy(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const verifying = pending && screen === "verify";
    const validation = verifying
      ? !/^\d{6}$/.test(code) &&
        "Enter the six digits from your verification email."
      : detailsError(account, school);
    if (validation) return setError(validation);
    setError("");
    setBusy(true);
    try {
      if (verifying) {
        setVerification("submitting");
        const body = {
          registrationId: pending.registrationId,
          challengeId: pending.challengeId,
          code,
        };
        let response;
        try {
          response = await api.post("/registration/verify", body);
        } catch (e) {
          if (e.response?.status === 403)
            response = await api.post("/registration/complete", body);
          else throw e;
        }
        setDone(response.data);
        setCode("");
        setAccount((previous) => ({
          ...previous,
          password: "",
          confirmation: "",
        }));
      } else {
        const details = {
          account: {
            name: account.adminName,
            email: account.email,
            password: account.password,
          },
          school,
          licenseChoice: choice,
        };
        const response =
          pending && !expired
            ? await api.post("/registration/challenge", { ...pending, details })
            : await api.post("/registration", details);
        setPending(response.data);
        setVerification("idle");
        setExpired(false);
        setRecipient(account.email);
        setScreen("verify");
        setCode("");
        setDelivery("queued");
        setRetryAt(Date.now() + 60000);
        setClock(Date.now());
      }
    } catch (e) {
      if (verifying) {
        const status = e.response?.status;
        if (!status || status >= 500 || status === 408)
          setVerification("interrupted");
        else setVerification(status === 403 ? "idle" : verification);
      }
      setError(registrationError(e, verifying));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={onComplete ? "login-page" : "auth-page registration-page"}>
      <section className={onComplete ? "login-card" : "auth-card"}>
        <h1>{done ? "School registered" : "Register your school"}</h1>
        {done ? (
          <>
            <p>
              Your email is verified. Keep your permanent school code:{" "}
              <code>{done.schoolCode}</code>.
            </p>
            <p>
              Installation ID: <code>{done.installationId}</code>
            </p>
            <p>
              {done.expiresAt
                ? "Your trial ends " +
                  new Date(done.expiresAt).toLocaleString() +
                  "."
                : "Sign in and open Licenses to enter your owner-issued activation code or import your signed license file. School changes remain locked until activation."}
            </p>
            {onComplete ? (
              <button className="btn primary" onClick={() => onComplete(done)}>
                School administrator sign in
              </button>
            ) : (
              <Link to={"/?school=" + encodeURIComponent(done.schoolId)}>
                Sign in as School Administrator
              </Link>
            )}
          </>
        ) : availability?.enabled ? (
          <form onSubmit={submit}>
            <fieldset disabled={busy}>
              {screen === "verify" && pending ? (
                <>
                  <h2>Step 2 of 2 &middot; Verify your email</h2>
                  <p>
                    Enter the six-digit code for <strong>{recipient}</strong>.
                    Codes expire after ten minutes. If provisioning was
                    interrupted, retry the same code.
                  </p>
                  <p role="status" aria-live="polite">
                    {delivery === "unconfirmed"
                      ? "Your school may already be registered. Retry the same code to confirm completion before requesting another."
                      : delivery === "sent"
                        ? "Your email was accepted by the email provider. Check your inbox and spam folder."
                        : delivery === "queued"
                          ? "Your email is queued for sending. This can take a minute."
                          : "We cannot confirm email delivery yet. Check the address and spam folder. Wait for the countdown, then resend. If this continues, contact your provider; do not share your code or password."}
                  </p>
                  <label>
                    Email verification code
                    <input
                      required
                      name="code"
                      title="Enter the six digits from your verification email"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setScreen("details");
                      setError("");
                    }}
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setScreen("details");
                      setError("");
                    }}
                  >
                    Change email address
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || remaining > 0}
                    onClick={resend}
                  >
                    {remaining
                      ? `Resend verification code in ${remaining}s`
                      : "Resend verification code"}
                  </button>
                </>
              ) : (
                <>
                  <h2>Step 1 of 2 &middot; Administrator and school details</h2>
                  <p>
                    Use an email you can open now. We will send a six-digit code
                    to verify it. Your seven-day trial starts after
                    verification, or you can choose an owner-issued license and
                    activate it after sign-in.
                  </p>
                  <p>
                    Enter your name, email, password, school name, country and
                    town or city. Phone and street address are optional.
                  </p>
                  {[
                    ["adminName", "Administrator name", "text"],
                    ["email", "Administrator email", "email"],
                    ["password", "Password (12-72 characters)", "password"],
                    ["confirmation", "Confirm password", "password"],
                  ].map(([name, label, type]) => (
                    <label key={name}>
                      {label}
                      <input
                        name={name}
                        value={account[name]}
                        onChange={(e) =>
                          setAccount({ ...account, [name]: e.target.value })
                        }
                        type={type}
                        required
                        minLength={type === "password" ? 12 : 2}
                        maxLength={
                          type === "password"
                            ? 72
                            : type === "email"
                              ? 254
                              : 120
                        }
                        autoComplete={
                          type === "password"
                            ? "new-password"
                            : name === "email"
                              ? "email"
                              : "name"
                        }
                      />
                    </label>
                  ))}
                  <label>
                    School name
                    <input
                      required
                      minLength={2}
                      maxLength={160}
                      value={school.name}
                      onChange={(e) =>
                        setSchool({ ...school, name: e.target.value })
                      }
                    />
                  </label>
                  <Suspense fallback={<p>Loading address fields...</p>}>
                    <LocationFields value={school} onChange={setSchool} />
                  </Suspense>
                  <label>
                    School phone (optional)
                    <input
                      name="phone"
                      type="tel"
                      maxLength={30}
                      value={school.phone}
                      onChange={(e) =>
                        setSchool({ ...school, phone: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    School type
                    <select
                      value={school.schoolType}
                      onChange={(e) =>
                        setSchool({ ...school, schoolType: e.target.value })
                      }
                    >
                      {[
                        "Nursery",
                        "Primary",
                        "Nursery and Primary",
                        "Secondary",
                        "Other",
                      ].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    License
                    <select
                      value={choice}
                      onChange={(e) => setChoice(e.target.value)}
                    >
                      <option value="trial">
                        Start a seven-day trial after verification
                      </option>
                      <option value="owner">Use an owner-issued license</option>
                    </select>
                  </label>
                  {availability.installationId && (
                    <p>
                      Installation ID:{" "}
                      <code>{availability.installationId}</code>
                    </p>
                  )}
                  {pending && !expired && (
                    <p>
                      Saving changes sends a new code and invalidates all
                      previous codes.{" "}
                      {remaining > 0 &&
                        `Please wait ${remaining}s before continuing.`}
                    </p>
                  )}
                  {pending && !expired && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setScreen("verify")}
                    >
                      Back to verification
                    </button>
                  )}
                  {expired && (
                    <p>
                      Your previous registration is no longer active. Your
                      details are retained. Send a new code to continue.
                    </p>
                  )}
                  {!pending && onBack && (
                    <button type="button" className="btn" onClick={onBack}>
                      Back
                    </button>
                  )}
                </>
              )}
              {error && (
                <p role="alert" className="alert error">
                  {error}
                </p>
              )}
              <button
                className="btn primary"
                disabled={
                  busy ||
                  (screen === "details" && pending && !expired && remaining > 0)
                }
              >
                {busy
                  ? "Please wait..."
                  : screen === "verify" && pending
                    ? "Verify email and complete registration"
                    : "Send verification code"}
              </button>
            </fieldset>
          </form>
        ) : (
          <p>
            {availability === null
              ? "Checking availability..."
              : availability.unavailable
                ? "Unable to check registration availability. Check your connection and reload this page."
                : "Registration is unavailable. Ask your provider to configure the verified registration service. Existing schools can connect to their server or recover a verified backup."}
          </p>
        )}
        {!onComplete && !done && !busy && (
          <p>
            {pending && "Leaving this page clears the registration form. "}
            <Link to="/">Back to BigiSchool sign in</Link>
          </p>
        )}
      </section>
    </main>
  );
}
