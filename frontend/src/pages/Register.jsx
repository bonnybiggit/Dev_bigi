import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
const LocationFields = lazy(() => import("../components/LocationFields"));
export default function Register({ onComplete }) {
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
  const [done, setDone] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get("/registration")
      .then((r) => setAvailability(r.data))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (pending) {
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
      } else {
        const fields = new FormData(event.currentTarget);
        if (fields.get("password") !== fields.get("confirmation"))
          throw new Error("Password confirmations must match.");
        const response = await api.post("/registration", {
          account: {
            name: fields.get("adminName"),
            email: fields.get("email"),
            password: fields.get("password"),
          },
          school,
          licenseChoice: choice,
        });
        setPending(response.data);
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
              {pending ? (
                <>
                  <p>
                    Enter the six-digit code sent to your email. Codes expire
                    after ten minutes. If provisioning was interrupted, retry
                    the same code.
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
                      setPending(null);
                      setCode("");
                      setError("");
                    }}
                  >
                    Start again with a new code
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
                </>
              )}
              <button className="btn primary" disabled={busy}>
                {busy
                  ? "Please wait..."
                  : pending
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
