import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import { transform } from "esbuild";

// Execute the actual JSX with an in-memory hook/element harness. No browser,
// network, local storage, credentials or database is used.
async function registration() {
  const source = await fs.readFile(
    new URL("../../frontend/src/pages/Register.jsx", import.meta.url),
    "utf8",
  );
  const compiled = await transform(
    source
      .replace(/^import .*;\r?$/gm, "")
      .replace("export default function Register", "function Register") +
      "\nglobalThis.Component = Register;",
    { loader: "jsx", jsxFactory: "h", jsxFragment: "Fragment" },
  );
  const state = [],
    effects = [],
    callbacks = new Map(),
    calls = [];
  let cursor = 0,
    effectCursor = 0,
    tree,
    now = 1000000,
    nextTimer = 0,
    back = 0;
  const h = (type, props, ...children) => ({
    type,
    props: props || {},
    children: children
      .flat(Infinity)
      .filter((x) => x !== null && x !== false && x !== undefined),
  });
  const context = vm.createContext({
    h,
    Fragment: "fragment",
    lazy: () => "LocationFields",
    Suspense: "Suspense",
    Link: "Link",
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    setInterval(fn) {
      const id = ++nextTimer;
      callbacks.set(id, fn);
      return id;
    },
    clearInterval(id) {
      callbacks.delete(id);
    },
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = initial;
      return [
        state[i],
        (v) => {
          state[i] = typeof v === "function" ? v(state[i]) : v;
        },
      ];
    },
    useEffect(fn, deps) {
      const i = effectCursor++;
      const prior = effects[i];
      if (!prior || deps.some((v, j) => v !== prior.deps[j])) {
        prior?.cleanup?.();
        effects[i] = { deps, fn };
      }
    },
    api: {
      get: async () => ({ data: { enabled: true } }),
      post: async (route, body) => {
        calls.push({ route, body: structuredClone(body) });
        if (route.endsWith("/status"))
          return {
            data: {
              email: "admin@example.test",
              delivery: "delayed",
              retryAfterSeconds: Math.max(0, Math.ceil((1060000 - now) / 1000)),
            },
          };
        if (route.endsWith("/verify"))
          return {
            data: {
              schoolCode: "SCH-test",
              schoolId: "school",
              installationId: "install",
            },
          };
        return {
          data: {
            registrationId: "registration",
            challengeId: "challenge-" + calls.length,
          },
        };
      },
    },
    errorMessage: (e) => e.message,
  });
  vm.runInContext(compiled.code, context);
  async function render() {
    cursor = 0;
    effectCursor = 0;
    tree = context.Component({ onBack: () => back++ });
    for (const effect of effects)
      if (effect.fn) {
        const fn = effect.fn;
        effect.fn = null;
        effect.cleanup = fn();
      }
    await Promise.resolve();
    await Promise.resolve();
    return tree;
  }
  const nodes = (node = tree) =>
    typeof node === "object"
      ? [node, ...node.children.flatMap((n) => nodes(n))]
      : [];
  const text = (node) =>
    typeof node === "object" ? node.children.map(text).join("") : String(node);
  const button = (label) =>
    nodes().find((n) => n.type === "button" && text(n) === label);
  const input = (name) =>
    nodes().find((n) => n.type === "input" && n.props.name === name);
  await render();
  await render();
  return {
    render,
    nodes,
    text: () => text(tree),
    button,
    input,
    calls,
    back: () => back,
    async fill(name, value) {
      input(name).props.onChange({ target: { value } });
      await render();
    },
    async submit() {
      await nodes()
        .find((n) => n.type === "form")
        .props.onSubmit({ preventDefault() {} });
      await render();
      await render();
    },
    async advance(ms) {
      now += ms;
      for (const callback of [...callbacks.values()]) callback();
      await render();
      await render();
    },
  };
}

test("registration Back retains account, password, address and license values; OTP shows recipient and recovery guidance", async () => {
  const ui = await registration();
  for (const [name, value] of Object.entries({
    adminName: "School Admin",
    email: "admin@example.test",
    password: "safe-test-password",
    confirmation: "safe-test-password",
  }))
    await ui.fill(name, value);
  const schoolInput = ui
    .nodes()
    .find((n) => n.type === "input" && n.props.maxLength === 160);
  schoolInput.props.onChange({ target: { value: "Retained School" } });
  await ui.render();
  const location = ui.nodes().find((n) => n.type === "LocationFields");
  location.props.onChange({
    ...location.props.value,
    address: "12 Retained Road",
  });
  await ui.render();
  const license = ui
    .nodes()
    .find((n) => n.type === "select" && n.props.value === "trial");
  license.props.onChange({ target: { value: "owner" } });
  await ui.render();
  await ui.submit();
  assert(ui.text().includes("admin@example.test"));
  assert(ui.text().includes("cannot confirm email delivery"));
  assert(ui.button("Resend verification code in 60s").props.disabled);
  ui.button("Back").props.onClick();
  await ui.render();
  assert.equal(ui.input("adminName").props.value, "School Admin");
  assert.equal(ui.input("password").props.value, "safe-test-password");
  assert.equal(
    ui.nodes().find((n) => n.type === "LocationFields").props.value.address,
    "12 Retained Road",
  );
  assert(
    ui.nodes().some((n) => n.type === "select" && n.props.value === "owner"),
  );
  await ui.fill("email", "corrected@example.test");
  ui.button("Back to verification").props.onClick();
  await ui.render();
  assert(ui.text().includes("admin@example.test")); // Unsaved edits must not mislabel a sent code.
  ui.button("Change email address").props.onClick();
  await ui.render();
  await ui.advance(61000);
  await ui.submit();
  const change = ui.calls.findLast(
    (c) => c.route === "/registration/challenge",
  );
  assert.equal(change.body.details.account.email, "corrected@example.test");
  assert.equal(change.body.details.school.address, "12 Retained Road");
  assert.equal(change.body.details.licenseChoice, "owner");
});

test("resend stays disabled until countdown and clears the previous code without discarding form details", async () => {
  const ui = await registration();
  await ui.fill("email", "admin@example.test");
  await ui.submit();
  const otp = ui
    .nodes()
    .find(
      (n) => n.type === "input" && n.props.autoComplete === "one-time-code",
    );
  otp.props.onChange({ target: { value: "123456" } });
  await ui.render();
  await ui.advance(61000);
  const resend = ui.button("Resend verification code");
  assert.equal(resend.props.disabled, false);
  await resend.props.onClick();
  await ui.render();
  assert.equal(
    ui.calls.filter((c) => c.route === "/registration/challenge").length,
    1,
  );
  assert.equal(
    ui
      .nodes()
      .find(
        (n) => n.type === "input" && n.props.autoComplete === "one-time-code",
      ).props.value,
    "",
  );
  ui.button("Back").props.onClick();
  await ui.render();
  assert.equal(ui.input("email").props.value, "admin@example.test");
});
