import { lazy, Suspense, useState } from "react";
const LocationFields = lazy(() => import("./LocationFields"));
export default function AddressAssist({ value, onApply }) {
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState({
      country: "Nigeria",
      city: "",
      address: value || "",
    });
  const address = [
    ...new Set(
      [draft.address, draft.city, draft.lga, draft.state, draft.country].filter(
        Boolean,
      ),
    ),
  ].join(", ");
  return (
    <div className="address-assist">
      <button
        type="button"
        className="text-button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open
          ? "Close address helper"
          : "Choose a Nigerian location (optional)"}
      </button>
      {open && (
        <>
          <Suspense fallback={<p>Loading offline address helper...</p>}>
            <LocationFields
              value={draft}
              onChange={setDraft}
              cityRequired={false}
            />
          </Suspense>
          <button
            type="button"
            className="btn secondary"
            disabled={address.length > 300}
            onClick={() => {
              onApply(address);
              setOpen(false);
            }}
          >
            Use this address
          </button>
          {address.length > 300 && (
            <p role="alert">
              Shorten the address to 300 characters before applying.
            </p>
          )}
          <p className="field-help">
            This helper updates only the existing address text when you select
            Use this address.
          </p>
        </>
      )}
    </div>
  );
}
