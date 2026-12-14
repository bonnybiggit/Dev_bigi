import { test } from "node:test";
import assert from "node:assert/strict";
import {
  notificationCacheKey,
  readNotificationCache,
  saveNotificationCache,
  clearNotificationCache,
  queueNotificationRead,
  notificationIsRead,
} from "../../frontend/src/lib/notifications.js";
const user = { id: "student-one", schoolId: "school-one", role: "student" };
const storage = () => {
  const values = new Map();
  return {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
};
test("notification cache isolates school, account and role and survives reopening", () => {
  const disk = storage(),
    data = {
      records: [{ key: "one", read: false }],
      pending: [{ key: "one" }],
      unread: 0,
      total: 1,
      page: 1,
    };
  assert(saveNotificationCache(user, data, disk));
  assert.deepEqual(readNotificationCache(user, disk), data);
  for (const other of [
    { ...user, id: "student-two" },
    { ...user, schoolId: "school-two" },
    { ...user, role: "parent" },
  ])
    assert.equal(readNotificationCache(other, disk).records.length, 0);
  clearNotificationCache(user, disk);
  assert.equal(readNotificationCache(user, disk).pending.length, 0);
});
test("offline individual and all-read actions are idempotent and preserve later events", () => {
  const first = {
      key: "one",
      createdAt: "2026-12-01T12:00:00.000Z",
      read: false,
    },
    later = { key: "two", createdAt: "2026-12-03T12:00:00.000Z", read: false };
  const data = {
    records: [first, later],
    pending: [],
    unread: 2,
    total: 2,
    page: 1,
  };
  const one = queueNotificationRead(data, { key: first.key }),
    twice = queueNotificationRead(one, { key: first.key });
  assert.equal(twice.pending.length, 1);
  assert.equal(twice.unread, 1);
  const all = queueNotificationRead(data, {
    before: "2026-12-02T12:00:00.000Z",
  });
  assert(notificationIsRead(first, all.pending));
  assert(!notificationIsRead(later, all.pending));
  assert.equal(all.unread, 1);
});
test("corrupt or blocked browser storage does not break notification rendering", () => {
  const disk = storage();
  disk.setItem(notificationCacheKey(user), "broken json");
  assert.deepEqual(readNotificationCache(user, disk).records, []);
  const blocked = {
    getItem() {
      throw Error("blocked");
    },
    setItem() {
      throw Error("blocked");
    },
    removeItem() {
      throw Error("blocked");
    },
  };
  assert.equal(saveNotificationCache(user, {}, blocked), false);
  assert.deepEqual(readNotificationCache(user, blocked).pending, []);
  assert.doesNotThrow(() => clearNotificationCache(user, blocked));
});
