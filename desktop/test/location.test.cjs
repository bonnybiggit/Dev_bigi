const { test } = require("node:test");
const assert = require("node:assert/strict");
const { locationPermission } = require("../location.cjs");
test("desktop geolocation is denied by default, scoped to native consent and the trusted window, and expires", () => {
  let now = 1000;
  const policy = locationPermission(() => now),
    page = {
      id: 1,
      getURL: () => "https://school.example.test/school/profile",
    };
  assert.equal(
    policy.allows(page, "geolocation", "https://school.example.test"),
    false,
  );
  policy.grant(page, "https://school.example.test");
  assert.equal(
    policy.allows(page, "geolocation", "https://school.example.test"),
    true,
  );
  assert.equal(
    policy.allows(page, "camera", "https://school.example.test"),
    false,
  );
  assert.equal(
    policy.allows(
      { ...page, id: 2 },
      "geolocation",
      "https://school.example.test",
    ),
    false,
  );
  assert.equal(
    policy.allows(page, "geolocation", "https://outside.example.test"),
    false,
  );
  now += 30000;
  assert.equal(
    policy.allows(page, "geolocation", "https://school.example.test"),
    false,
  );
  policy.grant(page, "https://school.example.test");
  policy.clear();
  assert.equal(
    policy.allows(page, "geolocation", "https://school.example.test"),
    false,
  );
});
