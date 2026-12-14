import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "../lib/api";
export default function ConnectionStatus() {
  const [status, setStatus] = useState("checking"),
    [info, setInfo] = useState(null),
    [error, setError] = useState("");
  const detailsRef = useRef(null),
    triggerRef = useRef(null);
  function closeDetails() {
    if (detailsRef.current) detailsRef.current.open = false;
    triggerRef.current?.focus();
  }
  useEffect(() => {
    const outside = (event) => {
      const details = detailsRef.current;
      if (details?.open && !details.contains(event.target))
        details.open = false;
    };
    const escape = (event) => {
      if (event.key === "Escape" && detailsRef.current?.open) {
        event.preventDefault();
        detailsRef.current.open = false;
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    let active = true,
      failed = false,
      pending = false,
      known = false;
    async function check() {
      if (pending) return;
      pending = true;
      try {
        await api.get("/health", { timeout: 3000 });
        if (!active) return;
        const recovered = failed;
        setStatus((previous) =>
          recovered || previous === "recovered" ? "recovered" : "connected",
        );
        failed = false;
        if (!known) {
          try {
            const { data } = await api.get("/connection", { timeout: 3000 });
            if (active) setInfo(data);
            known = true;
          } catch (error) {
            if (error.response?.status === 404) known = true;
          }
        }
      } catch {
        failed = true;
        if (active) setStatus("offline");
      } finally {
        pending = false;
      }
    }
    check();
    const timer = setInterval(check, 5000);
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  const label =
    info?.mode === "remote"
      ? "Remote portal"
      : info?.mode === "server"
        ? "Main Server"
        : info?.mode === "client"
          ? "LAN Client"
          : info?.mode === "standalone"
            ? "This computer"
            : "School server";
  return (
    <div className={"connection-status no-print connection-" + status}>
      <details className="connection-details" ref={detailsRef}>
        <summary ref={triggerRef}>
          <span className="connection-dot" aria-hidden="true" />
          <span role="status">
            {label}:{" "}
            {status === "checking"
              ? "Checking"
              : status === "offline"
                ? "Reconnecting"
                : "Connected"}
          </span>
          <span className="connection-more">Connection details</span>
        </summary>
        <section
          className="connection-panel"
          aria-label="School connection details"
        >
          <header className="connection-panel-heading">
            <h2>{label}</h2>
            <button
              type="button"
              className="icon-button connection-close"
              aria-label="Close connection details"
              onClick={closeDetails}
            >
              <X size={20} />
            </button>
          </header>
          <p>
            {info?.mode === "remote"
              ? "Remote access requires internet and a fresh school sync. Updates remain on the Main Server; this portal is read-only."
              : status === "offline"
                ? "The school server is unreachable. Keep this page open; unsaved entries are retained while the connection retries."
                : "Internet is not required for school LAN access. Keep the Main Server running and use the same school Wi-Fi or local network."}
          </p>
          {info?.serverUrl && (
            <>
              <label>
                School LAN address
                <input
                  readOnly
                  value={info.serverUrl}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              {info.qrDataUrl && (
                <img
                  className="connection-qr"
                  src={info.qrDataUrl}
                  alt="Scan the school HTTPS portal address after trusting its public root certificate"
                  width="256"
                  height="256"
                />
              )}
              <p>
                Install and verify the school certificate first, then scan for
                phone access. The QR contains only the portal address.
              </p>
              <details>
                <summary>Secure phone setup</summary>
                <ol>
                  <li>
                    Ask the Main Server operator to export the public root
                    certificate (.cer), or the iPhone/iPad certificate profile
                    (.mobileconfig). Transfer it directly by USB, AirDrop or a
                    school-managed secure channel.
                  </li>
                  <li>
                    Compare the certificate's SHA-256 fingerprint with the Main
                    Server before installing it.
                  </li>
                  <li>
                    Android: search Settings for Install certificate, then
                    choose CA certificate. Device menu names vary.
                  </li>
                  <li>
                    iPhone/iPad: install the profile in General, VPN &amp;
                    Device Management, then enable the school root in General,
                    About, Certificate Trust Settings.
                  </li>
                  <li>
                    Open the exact HTTPS address on the school LAN. If a
                    certificate warning remains, stop and ask the operator to
                    check the address, trust and device date/time. Never bypass
                    TLS warnings.
                  </li>
                </ol>
              </details>
              {info.rootFingerprint && (
                <p>
                  School root SHA-256:
                  <code className="connection-fingerprint">
                    {info.rootFingerprint.match(/.{1,2}/g).join(":")}
                  </code>
                </p>
              )}
              {info.expiresAt && (
                <p>
                  Server certificate valid until{" "}
                  {new Date(info.expiresAt).toLocaleDateString("en-NG")}.
                </p>
              )}
            </>
          )}
          {info?.mode === "standalone" && (
            <p>
              Choose Main Server in Connection settings to enable other
              computers and phones. Other computers should choose LAN Client and
              use the Main Server address and verified fingerprint.
            </p>
          )}
          {window.desktopPreview?.openConnection && (
            <button
              className="btn secondary"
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
          {error && <p role="alert">{error}</p>}
        </section>
      </details>
      {status === "offline" && (
        <span role="status">School server unavailable; retrying over LAN.</span>
      )}
      {status === "recovered" && (
        <span role="status">
          Connection restored.{" "}
          <button
            className="text-link"
            onClick={() => window.location.reload()}
          >
            Reload records (discards unsaved entries)
          </button>
        </span>
      )}
    </div>
  );
}
