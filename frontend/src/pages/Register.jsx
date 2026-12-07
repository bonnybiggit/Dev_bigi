import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
const LocationFields = lazy(() => import("../components/LocationFields"));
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
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    if (!pending || done || expired) return;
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
          setError(errorMessage(e));
          if (e.response?.status === 403) setExpired(true);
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
  }, [pending, done, expired]);
  async function resend() {
    if (busy || remaining) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/registration/challenge", pending);
      setPending(data);
      setCode("");
      setDelivery("queued");
      setRetryAt(Date.now() + 60000);
      setClock(Date.now());
    } catch (e) {
      setError(errorMessage(e));
      if (e.response?.status === 429) setRetryAt(Date.now() + 60000);
    } finally {
      setBusy(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (pending && screen === "verify") {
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
        if (account.password !== account.confirmation)
          throw new Error("Password confirmations must match.");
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
        setExpired(false);
        setRecipient(account.email);
        setScreen("verify");
        setCode("");
        setDelivery("queued");
        setRetryAt(Date.now() + 60000);
        setClock(Date.now());
      }
    } catch (e) {
      setError(e.response ? errorMessage(e) : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <h1>Register your school</h1>
        <p>
          Create your school administrator account, verify your email, then
          start a seven-day trial or activate a license supplied by the platform
          owner.
        </p>
        {error && (
          <p role="alert" className="alert error">
            {error}
          </p>
        )}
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
              <Link to={"/school-login?school=" + done.schoolId}>
                School administrator sign in
              </Link>
            )}
          </>
        ) : availability?.enabled ? (
          <form onSubmit={submit}>
            <fieldset disabled={busy}>
              {screen === "verify" && pending ? (
                <>
                  <p>
                    Enter the six-digit code for <strong>{recipient}</strong>.
                    Codes expire after ten minutes. If provisioning was
                    interrupted, retry the same code.
                  </p>
                  <p role="status" aria-live="polite">
                    {delivery === "sent"
                      ? "Your email was accepted by the email provider. Check your inbox and spam folder."
                      : delivery === "queued"
                        ? "Your email is queued for sending. This can take a minute."
                        : "We cannot confirm email delivery yet. Check the address and spam folder. Wait for the countdown, then resend. If this continues, contact your provider; do not share your code or password."}
                  </p>
                  <label>
                    Email verification code
                    <input
                      required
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
                    School phone
                    <input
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
                      Your previous code expired. Your details are retained;
                      send a new code to continue.
                    </p>
                  )}
                  {!pending &&
                    (onBack ? (
                      <button type="button" className="btn" onClick={onBack}>
                        Back
                      </button>
                    ) : (
                      <Link className="btn" to="/school-login">
                        Back
                      </Link>
                    ))}
                </>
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
              : "Registration is unavailable. Ask your provider to configure the verified registration service. Existing schools can connect to their server or recover a verified backup."}
          </p>
        )}
        {!onComplete && (
          <p>
            <Link to="/school-login">Existing school sign in</Link>
          </p>
        )}
      </section>
    </main>
  );
}
