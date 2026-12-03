import { useEffect, useId, useState } from "react";
import {
  nigeria,
  stateByName,
  locationChange,
  nearestCouncil,
  requestPosition,
} from "../lib/geography";
const townFiles = import.meta.glob("../data/towns/*.json");
export default function LocationFields({
  value,
  onChange,
  includeAddress = true,
  cityRequired = true,
}) {
  const id = useId();
  const [manual, setManual] = useState(
      () =>
        value.locationMode === "manual" && Boolean(value.state || value.lga),
    ),
    [townData, setTownData] = useState({ key: "", values: [] }),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [suggestion, setSuggestion] = useState(null);
  const state = stateByName(value.state),
    council = state?.lgas.find((lga) => lga.name === value.lga),
    isNigeria = (value.country || "").trim().toLowerCase() === "nigeria";
  const townKey = `${state?.code || ""}/${council?.name || ""}`;
  const towns = townData.key === townKey ? townData.values : [];
  useEffect(() => {
    let live = true;
    const load =
      state && council
        ? townFiles[`../data/towns/${state.code}.json`]?.()
        : null;
    Promise.resolve(load)
      .then((data) => {
        if (live)
          setTownData({
            key: townKey,
            values: data?.default?.[council?.name] || [],
          });
      })
      .catch(() => {
        if (live) {
          setTownData({ key: townKey, values: [] });
          setMessage(
            "Town suggestions could not load. Manual entry is available.",
          );
        }
      });
    return () => {
      live = false;
    };
  }, [state, council, townKey]);
  const update = (field, next) =>
    onChange({
      ...locationChange(value, field, next),
      locationMode: manual ? "manual" : "structured",
    });
  async function detect() {
    setBusy(true);
    setMessage("");
    setSuggestion(null);
    try {
      if (!consent) throw new Error("Consent is required.");
      if (
        window.desktopPreview?.consentLocation &&
        !(await window.desktopPreview.consentLocation())
      )
        throw new Error(
          "Location request cancelled. Enter the address manually.",
        );
      const position = await requestPosition(consent);
      const found = nearestCouncil(
        position.coords.latitude,
        position.coords.longitude,
      );
      if (!found)
        throw new Error(
          "No nearby Nigerian council could be suggested. Enter the address manually.",
        );
      setSuggestion(found);
      setMessage(
        "Approximate nearby council only; verify it before applying. Your coordinates are not saved or sent to a geocoding service.",
      );
    } catch (error) {
      setMessage(error.message);
    } finally {
      window.desktopPreview?.endLocation?.();
      setBusy(false);
    }
  }
  return (
    <fieldset className="location-fields">
      <legend>Location & address</legend>
      <div className="configuration-fields">
        <label>
          Country
          <input
            name="country"
            autoComplete="country-name"
            value={value.country ?? "Nigeria"}
            maxLength={80}
            minLength={2}
            required={cityRequired}
            onChange={(e) => update("country", e.target.value)}
          />
        </label>
        {isNigeria && !manual && (
          <>
            <label>
              State / FCT
              <select
                name="state"
                value={value.state || ""}
                onChange={(e) => update("state", e.target.value)}
              >
                <option value="">Choose state or FCT</option>
                {value.state && !state && (
                  <option value={value.state}>
                    {value.state} (retained value)
                  </option>
                )}
                {nigeria.states.map((s) => (
                  <option key={s.code} value={s.name}>
                    {s.name === "Federal Capital Territory"
                      ? "Federal Capital Territory (FCT)"
                      : s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Local government / area council
              <select
                name="lga"
                value={value.lga || ""}
                disabled={!state}
                onChange={(e) => update("lga", e.target.value)}
              >
                <option value="">Choose LGA / area council</option>
                {value.lga && !council && (
                  <option value={value.lga}>
                    {value.lga} (retained value)
                  </option>
                )}
                {state?.lgas.map((lga) => (
                  <option key={lga.name}>{lga.name}</option>
                ))}
              </select>
            </label>
            <label>
              Town / settlement
              <select
                name="town"
                value={towns.includes(value.town) ? value.town : ""}
                disabled={!council}
                onChange={(e) => update("town", e.target.value)}
              >
                <option value="">Choose a suggestion or type below</option>
                {towns.map((town) => (
                  <option key={town}>{town}</option>
                ))}
              </select>
            </label>
          </>
        )}
        {(!isNigeria || manual) && (
          <>
            <label>
              State / region (optional)
              <input
              name="manual-state"
                value={value.state || ""}
                maxLength={80}
                onChange={(e) => update("state", e.target.value)}
              />
            </label>
            <label>
              LGA / district (optional)
              <input
              name="manual-lga"
                value={value.lga || ""}
                maxLength={80}
                onChange={(e) => update("lga", e.target.value)}
              />
            </label>
          </>
        )}
        <label>
          Town / city (manual entry always available)
          <input
            name="city"
            value={value.city || ""}
            minLength={cityRequired ? 2 : undefined}
            maxLength={80}
            required={cityRequired}
            onChange={(e) =>
              onChange({
                ...value,
                city: e.target.value,
                town:
                  value.town && value.town !== e.target.value ? "" : value.town,
              })
            }
          />
        </label>
        {includeAddress && (
          <label className="field-wide">
            Street address
            <textarea
              name="address"
              value={value.address || ""}
              maxLength={300}
              rows={3}
              onChange={(e) => update("address", e.target.value)}
            />
          </label>
        )}
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={manual}
          onChange={(e) => {
            setManual(e.target.checked);
            onChange({
              ...value,
              locationMode: e.target.checked ? "manual" : "structured",
            });
          }}
        />
        Use manual location fields
      </label>
      <p className="field-help">
        Bundled offline: 36 states, FCT and 774 councils. Town suggestions are
        not exhaustive; retain or enter your actual address. Sources:{" "}
        <a
          href="https://www.geonames.org/"
          target="_blank"
          rel="noopener noreferrer"
        >
          GeoNames (CC BY 4.0)
        </a>{" "}
        and the attributed LGA register.
      </p>
      <div className="location-consent">
        <label htmlFor={`${id}-consent`} className="check-row">
          <input
            id={`${id}-consent`}
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          I consent to a one-time device location request. My browser/OS
          provider may use network services. BigiSchool does not send these
          coordinates to an address service.
        </label>
        <button
          type="button"
          className="btn secondary"
          disabled={!consent || busy}
          onClick={detect}
        >
          {busy ? "Detecting…" : "Suggest my location"}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {suggestion && (
        <p className="location-suggestion">
          Nearby representative point: {suggestion.lga}, {suggestion.state} (
          {suggestion.distanceKm.toFixed(1)} km).{" "}
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              onChange({
                ...value,
                country: "Nigeria",
                state: suggestion.state,
                lga: suggestion.lga,
                town: "",
                locationMode: "structured",
              });
              setManual(false);
              setSuggestion(null);
            }}
          >
            Apply this suggestion
          </button>
        </p>
      )}
    </fieldset>
  );
}
