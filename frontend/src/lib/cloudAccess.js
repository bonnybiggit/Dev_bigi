// Use server-reported age plus monotonic elapsed time, not the phone's wall clock.
export function cloudReplicaAge(replica, monotonicNow = performance.now()) {
  if (replica?.ageSeconds == null) return null;
  return (
    replica.ageSeconds +
    Math.max(0, monotonicNow - (replica.observedAt ?? monotonicNow)) / 1000
  );
}
export function cloudReplicaBlocked(
  replica,
  unreachable = false,
  monotonicNow = performance.now(),
) {
  const age = cloudReplicaAge(replica, monotonicNow);
  return (
    unreachable ||
    !replica ||
    replica.stale ||
    !replica.paired ||
    age === null ||
    age > replica.maxAgeSeconds
  );
}
