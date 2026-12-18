import { useEffect, useRef, useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { productIcon } from "../lib/branding";
import {
  dismissInstall,
  installState,
  requestInstall,
  subscribeInstall,
} from "../lib/pwa";
import "./InstallApp.css";

export default function InstallApp() {
  const state = useSyncExternalStore(subscribeInstall, installState);
  const dialog = useRef(null);
  useEffect(() => {
    if (state !== "offer") return;
    // Never interrupt typing, recovery assistance or another open dialog.
    if (
      document.activeElement === document.body &&
      !document.querySelector("dialog[open]")
    )
      dialog.current.showModal();
    dismissInstall();
  }, [state]);
  if (state === "hidden") return null;
  const manual = state === "manual";
  function close() {
    dismissInstall();
    dialog.current.close();
  }
  return (
    <>
      <button
        type="button"
        className="install-trigger"
        onClick={() => dialog.current.showModal()}
        aria-haspopup="dialog"
      >
        <Download size={17} aria-hidden="true" />
        Install BigiSchool
      </button>
      <dialog
        className="install-dialog"
        ref={dialog}
        aria-labelledby="install-title"
        onCancel={dismissInstall}
      >
        <img src={productIcon} width="56" height="56" alt="" />
        <h2 id="install-title">Install BigiSchool</h2>
        <p>
          Open your school portal from your home screen or desktop. You still
          need a connection to your school server.
        </p>
        {manual ? (
          <section>
            <h3>iPhone or iPad</h3>
            <p>
              Open this page in Safari. Tap Share, then Add to Home Screen. Turn
              on Open as Web App if shown and tap Add.
            </p>
            <h3>Other browsers</h3>
            <p>
              Look for Install in the address bar or choose Install app or Add
              to Home screen in the browser menu. If unavailable, try Chrome or
              Edge over HTTPS, or keep using this site in your browser.
            </p>
          </section>
        ) : (
          <button
            className="btn primary"
            onClick={() => {
              close();
              void requestInstall();
            }}
          >
            Install BigiSchool
          </button>
        )}
        <button className="btn" onClick={close}>
          Continue in Browser
        </button>
      </dialog>
    </>
  );
}
