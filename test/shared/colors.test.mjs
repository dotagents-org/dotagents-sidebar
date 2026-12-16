import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { COLORS, of } = createRequire(import.meta.url)("../../src/shared/colors.js");

test("each color has a shade for dark themes and another for light ones", () => {
  for (const name of COLORS) {
    assert.match(of(name, false), /^#[0-9a-f]{6}$/);
    assert.match(of(name, true), /^#[0-9a-f]{6}$/);
    assert.notEqual(of(name, false), of(name, true));
  }
  assert.equal(new Set(COLORS.map((c) => of(c, false))).size, COLORS.length);
});

test("no color, or one this build doesn't know, has no shade", () => {
  assert.equal(of(null, false), undefined);
  assert.equal(of("magenta", false), undefined);
  assert.equal(of("toString", true), undefined);
});
