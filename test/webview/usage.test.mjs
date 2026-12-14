import assert from "node:assert/strict";
import test from "node:test";
import usage from "../../webview/accounts/usage.js";

test("usage turns amber at 70 percent and red at 90", () => {
  assert.deepEqual([0, 69, 70, 89, 90, 100].map(usage.level), ["ok", "ok", "warn", "warn", "high", "high"]);
});
