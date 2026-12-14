import assert from "node:assert/strict";
import test from "node:test";
import usage from "../../webview/accounts/usage.js";

test("usage turns amber at 70 percent and red at 90", () => {
  assert.deepEqual([0, 69, 70, 89, 90, 100].map(usage.level), ["ok", "ok", "warn", "warn", "high", "high"]);
});

test("the narrow list shows the highest of 5h and 7d, once even on a tie", () => {
  const session = { kind: "session", pct: 42 };
  const week = { kind: "week", pct: 80 };
  const profile = { windows: [session, week, { kind: "model-week", pct: 99 }] };
  assert.deepEqual(usage.summary(profile).windows, [session, week]);
  assert.equal(usage.summary(profile).worst, week);
  session.pct = 80;
  assert.equal(usage.summary(profile).worst, session);
  session.pct = 90;
  assert.equal(usage.summary(profile).worst, session);
  assert.equal(usage.summary({ windows: [] }).worst, undefined);
});

test("either side can use a profile, scoped to its provider", () => {
  const slots = { claude: { WSL: "one", Windows: "two" }, chatgpt: { WSL: "three" } };
  assert.equal(usage.summary({ name: "two" }, slots).inUse, true);
  assert.equal(usage.summary({ name: "three", provider: "chatgpt" }, slots).inUse, true);
  assert.equal(usage.summary({ name: "two", provider: "chatgpt" }, slots).inUse, false);
  assert.equal(usage.summary({ name: "one" }).inUse, false);
});
