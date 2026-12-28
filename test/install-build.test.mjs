import assert from "node:assert/strict";
import { test } from "node:test";
import { installed, nextBuild } from "../scripts/install-build.mjs";

test("a test build is one above the newest on either side, compared as numbers", () => {
  assert.equal(nextBuild(["0.1.0-dev.9", "0.1.0-dev.10"], "0.1.0"), "0.1.0-dev.11");
  assert.equal(nextBuild([], "0.1.0"), "0.1.0-dev.1");
  assert.equal(nextBuild(["0.0.9-dev.40", "0.1.0"], "0.1.0"), "0.1.0-dev.1");
});

test("only this extension counts among the installed ones", () => {
  const list = [
    { identifier: { id: "gabrieldulolmarques.dotagents-sidebar" }, version: "0.1.0-dev.3" },
    { identifier: { id: "someone.else" }, version: "0.1.0-dev.80" },
  ];
  assert.deepEqual(installed(list), ["0.1.0-dev.3"]);
});
