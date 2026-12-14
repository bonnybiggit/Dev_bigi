import { useRef, useState } from "react";
import { SchoolLogo } from "./SchoolIdentity";
import { prepareLogoUpload } from "../lib/logoUpload";

export default function LogoUpload({ school, disabled, onUpload, onRemove }) {
  const input = useRef(null);
  const [selection, setSelection] = useState(null),
    [error, setError] = useState(""),
    [reading, setReading] = useState(false);
  const clear = () => {
    setSelection(null);
    if (input.current) input.current.value = "";
  };
  async function choose(event) {
    const file = event.target.files?.[0];
    setError("");
    clear();
    if (!file) return;
    setReading(true);
    try {
      setSelection(await prepareLogoUpload(file));
    } catch (e) {
      setError(e.message);
    } finally {
      setReading(false);
    }
  }
  return (
    <section
      className="logo-upload"
      aria-label="School logo"
      aria-busy={disabled || reading}
    >
      <h3>School logo</h3>
      <div className="logo-upload-preview">
        {selection ? (
          <img
            src={selection.preview}
            className="school-logo"
            alt="Selected logo preview"
          />
        ) : school.logoUrl ? (
          <SchoolLogo school={school} />
        ) : (
          <span>No logo selected</span>
        )}
      </div>
      <p>
        PNG, JPG or WebP; up to 256 KiB and 1024 × 1024 pixels. Uploaded logos
        work on this school's server and LAN without internet and are included
        in school backups.
      </p>
      <fieldset disabled={disabled || reading}>
        <label>
          {school.logoUrl ? "Replace logo" : "Choose logo"}
          <input
            ref={input}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            onChange={choose}
          />
        </label>
        <div className="button-row">
          {selection && (
            <>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  if (await onUpload(selection.payload)) clear();
                }}
              >
                Save logo
              </button>
              <button type="button" className="btn secondary" onClick={clear}>
                Cancel selection
              </button>
            </>
          )}
          {school.logoUrl && (
            <button
              type="button"
              className="btn secondary"
              onClick={async () => {
                if (await onRemove()) clear();
              }}
            >
              Remove logo
            </button>
          )}
        </div>
      </fieldset>
      {reading && <p role="status">Preparing logo preview...</p>}
      {selection && (
        <p role="status">Preview only. Select Save logo to apply this image.</p>
      )}
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </section>
  );
}
