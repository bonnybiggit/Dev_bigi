import { z } from "zod";
import nigeria from "../../../shared/nigeria.json" with { type: "json" };
export const locationShape = {
  locationMode: z.enum(["structured", "manual"]).optional(),
  state: z.string().trim().max(80).optional(),
  lga: z.string().trim().max(80).optional(),
  town: z.string().trim().max(80).optional(),
};
export function validateLocation(value, context) {
  // Structured choices are optional for legacy/manual/international addresses.
  if (
    value.locationMode === "manual" ||
    value.country?.toLowerCase() !== "nigeria" ||
    !value.state
  )
    return;
  const state = nigeria.states.find((state) => state.name === value.state);
  if (!state) return; // Retain manual/legacy spellings without forced data conversion.
  if (value.lga && !state.lgas.some((lga) => lga.name === value.lga))
    context.addIssue({
      code: "custom",
      path: ["lga"],
      message:
        "Choose a council belonging to this state or use manual location text without a structured state choice.",
    });
}
