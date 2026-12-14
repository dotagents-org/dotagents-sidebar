import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { clamp, valid } = createRequire(import.meta.url)("../../src/shared/list-width.js");

test("the list follows the pointer and snaps below the row threshold on release", () => {
  assert.equal(clamp(20, 720, true), 48);
  assert.equal(clamp(179, 720, true), 179);
  assert.equal(clamp(179, 720), 48);
  assert.equal(clamp(180, 720), 180);
  assert.equal(clamp(320, 720), 320);
  assert.equal(clamp(5000, 6000), 4096);
});

test("the list collapses when the terminal leaves too little room for rows", () => {
  assert.equal(clamp(320, 420), 219);
  assert.equal(clamp(250, 381), 180);
  assert.equal(clamp(250, 380), 48);
  assert.equal(clamp(250, 380, true), 48);
  assert.equal(clamp(320, 220), 48);
});

test("both limits are valid saved widths", () => {
  assert.equal(valid(48), true);
  assert.equal(valid(4096), true);
});
