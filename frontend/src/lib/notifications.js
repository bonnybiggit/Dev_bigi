export const notificationCacheKey = (user) =>
  `bigi-notifications:${user.schoolId || "owner"}:${user.id || user._id}:${user.role}`;
export function readNotificationCache(user, storage = localStorage) {
  try {
    const data = JSON.parse(storage.getItem(notificationCacheKey(user)));
    return data && Array.isArray(data.pending) && Array.isArray(data.records)
      ? data
      : { records: [], pending: [], unread: 0, total: 0, page: 1 };
  } catch {
    return { records: [], pending: [], unread: 0, total: 0, page: 1 };
  }
}
export function saveNotificationCache(user, data, storage = localStorage) {
  try {
    storage.setItem(notificationCacheKey(user), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
export function clearNotificationCache(user, storage = localStorage) {
  try {
    storage.removeItem(notificationCacheKey(user));
  } catch {
    /* Storage may be disabled. */
  }
}
export const notificationIsRead = (row, pending) =>
  row.read ||
  pending.some(
    (action) =>
      action.key === row.key ||
      (action.before && row.createdAt <= action.before),
  );
export function queueNotificationRead(data, action) {
  const pending = [
    ...data.pending.filter((a) =>
      action.key ? a.key !== action.key : !a.before,
    ),
    action,
  ];
  const newlyRead = data.records.filter(
    (row) =>
      !notificationIsRead(row, data.pending) &&
      notificationIsRead(row, pending),
  ).length;
  return {
    ...data,
    pending,
    unread: action.before
      ? data.records.filter((row) => !notificationIsRead(row, pending)).length
      : Math.max(0, data.unread - newlyRead),
  };
}
