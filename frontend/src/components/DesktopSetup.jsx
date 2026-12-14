import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import Register from "../pages/Register";
import PoweredBy from "./PoweredBy";
export default function DesktopSetup({ children }) {
  const [state, setState] = useState(
    window.desktopPreview ? "loading" : "ready",
  );
  const [mode, setMode] = useState("school"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const { recoveryLogin } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    if (!window.desktopPreview) return;
    api
      .get("/desktop/setup")
      .then(({ data }) => {
        if (data.locked) {
          setError(
            "Retained school data exists without an administrator. New registration is disabled; contact your provider for verified recovery.",
          );
          setState("locked");
        } else setState(data.setupRequired ? "setup" : "ready");
      })
      .catch((e) => {
        if (e.response?.status === 404) setState("ready");
        else {
          setError(errorMessage(e));
          setState("locked");
        }
      });
  }, []);
  if (state === "ready") return children;
  if (state === "loading")
    return (
      <div className="screen-loading">Opening your school installation...</div>
    );
  async function recover(event) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    if (fields.get("password") !== fields.get("confirmation"))
      return setError("Password confirmations must match.");
    setBusy(true);
    try {
      const owner = {
        name: fields.get("name"),
        email: fields.get("email"),
        password: fields.get("password"),
      };
      await api.post("/desktop/setup", { mode: "recovery", owner });
      await recoveryLogin({ email: owner.email, password: owner.password });
      setState("ready");
      navigate("/school-recovery", { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="desktop-setup">
      <main>
        <h1>Set up your school installation</h1>
        {error && (
          <p role="alert" className="alert error">
            {error}
          </p>
        )}
        {state === "setup" && (
          <>
            <label>
              Choose how to continue
              <select
                disabled={busy}
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  setError("");
                }}
              >
                <option value="choose">Choose an option</option>
                <option value="school">Register a new school</option>
                <option value="connect">Connect to an existing school</option>
                <option value="recovery">Recover an existing school</option>
              </select>
            </label>
            <div hidden={mode !== "school"}>
              <Register
                onBusyChange={setBusy}
                onBack={() => setMode("choose")}
                onComplete={(result) => {
                  setState("ready");
                  navigate("/school-login?school=" + result.schoolId, {
                    replace: true,
                  });
                }}
              />
            </div>
            <div hidden={mode !== "connect"}>
              <section>
                <h2>Connect to your school's Main Server</h2>
                <p>
                  Open Connection settings in the application menu. Choose LAN
                  Client, enter the server HTTPS address and compare its
                  certificate fingerprint directly with the server operator.
                  Then sign in with your existing school administrator
                  credentials. This creates no new school or local database.
                </p>
                {window.desktopPreview?.openConnection && (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await window.desktopPreview.openConnection();
                      } catch (e) {
                        setError(e.message);
                      }
                    }}
                  >
                    Open Connection settings
                  </button>
                )}
                <p>
                  If you are replacing the school server, use recovery instead.
                </p>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => setMode("choose")}
                >
                  Back
                </button>
              </section>
            </div>
            <div hidden={mode !== "recovery"}>
              <form onSubmit={recover}>
                <h2>Recover an existing school</h2>
                <p>
                  Use an empty replacement installation, an encrypted
                  .schooltenant backup, its recovery passphrase and the archived
                  school owner's password. Your permanent school code and
                  original accounts are retained. Cloud recovery also requires
                  your saved recovery key and verified email.
                </p>
                <p>
                  Create a temporary local recovery account below. It cannot
                  issue commercial licenses. After recovery, use the original
                  school administrator credentials and import a transferred
                  license for this installation if required.
                </p>
                <fieldset disabled={busy}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setMode("choose")}
                  >
                    Back
                  </button>
                  {[
                    ["name", "Temporary recovery account name", "text"],
                    ["email", "Temporary recovery sign-in email", "email"],
                    [
                      "password",
                      "Temporary password (12-72 characters)",
                      "password",
                    ],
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
                          type === "password" ? "new-password" : "off"
                        }
                      />
                    </label>
                  ))}
                  <button className="btn primary" disabled={busy}>
                    {busy
                      ? "Preparing recovery..."
                      : "Open verified school recovery"}
                  </button>
                </fieldset>
              </form>
            </div>
          </>
        )}
        <footer className="no-print">
          <PoweredBy />
        </footer>
      </main>
    </div>
  );
}
