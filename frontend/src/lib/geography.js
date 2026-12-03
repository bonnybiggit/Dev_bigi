import nigeria from "../../../shared/nigeria.json" with { type: "json" };
export { nigeria };
export const stateByName = (name) =>
  nigeria.states.find((state) => state.name === name);
export function locationChange(value, field, next) {
  if (field === "country")
    return { ...value, country: next, state: "", lga: "", town: "" };
  if (field === "state") return { ...value, state: next, lga: "", town: "" };
  if (field === "lga") return { ...value, lga: next, town: "" };
  if (field === "town")
    return { ...value, town: next, city: next || value.city || "" };
  return { ...value, [field]: next };
}
export function nearestCouncil(latitude, longitude) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < 4 ||
    latitude > 14 ||
    longitude < 2.5 ||
    longitude > 15
  )
    return null;
  const rad = (degrees) => (degrees * Math.PI) / 180;
  let best = null;
  for (const state of nigeria.states)
    for (const lga of state.lgas) {
      const a =
        Math.sin(rad(lga.latitude - latitude) / 2) ** 2 +
        Math.cos(rad(latitude)) *
          Math.cos(rad(lga.latitude)) *
          Math.sin(rad(lga.longitude - longitude) / 2) ** 2;
      const distanceKm =
        6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
      if (!best || distanceKm < best.distanceKm)
        best = { state: state.name, lga: lga.name, distanceKm };
    }
  return best?.distanceKm <= 50 ? best : null;
}
export function requestPosition(
  consent,
  geolocation = globalThis.navigator?.geolocation,
) {
  if (!consent)
    return Promise.reject(new Error("Location detection needs your consent."));
  if (!geolocation)
    return Promise.reject(
      new Error(
        "Location detection is unavailable. Enter the address manually.",
      ),
    );
  return new Promise((resolve, reject) =>
    geolocation.getCurrentPosition(
      resolve,
      () =>
        reject(
          new Error(
            "Location was unavailable or permission was denied. You can still enter the address manually.",
          ),
        ),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 0 },
    ),
  );
}
