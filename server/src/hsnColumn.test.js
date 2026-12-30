import assert from "node:assert/strict";
import test from "node:test";
import { chooseHsnCode } from "./hsnColumn.js";

test("restores a digit clipped from the left of an HSN code", () => {
  assert.equal(chooseHsnCode("49111090", "9111090"), "49111090");
  assert.equal(chooseHsnCode("1 49111090", "9111090"), "49111090");
});

test("keeps an incomplete code when the column read still misses the digit", () => {
  assert.equal(chooseHsnCode("9111090", "9111090"), null);
});

test("does not replace a code that is already 4, 6 or 8 digits", () => {
  assert.equal(chooseHsnCode("99887766", "49111090"), "49111090");
});

test("reads a 6-digit SAC when one digit was clipped", () => {
  assert.equal(chooseHsnCode("998314", "98314"), "998314");
});
