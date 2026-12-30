import assert from "node:assert/strict";
import test from "node:test";
import { cleanerAmount, cleanerToken, replaceOnce } from "./amountCrop.js";

test("puts the decimal back when the digits did not change", () => {
  assert.equal(cleanerAmount("1,15050", "1,150.50"), "1,150.50");
  assert.equal(cleanerAmount("1427262", "14,272.62"), "14,272.62");
  assert.equal(cleanerAmount("7.20721", "7207.21 extra"), "7207.21");
});

test("leaves an amount alone when the re-read changes a digit", () => {
  assert.equal(cleanerAmount("5500.00", "6500.00"), null);
  assert.equal(cleanerAmount("1,100.00", "1,100.00"), null);
  assert.equal(cleanerAmount("49111090", "49111090"), null);
});

test("turns a digit lookalike into the letter the crop shows", () => {
  assert.equal(cleanerToken("5M4", "SM4"), "SM4");
  assert.equal(cleanerToken("G5TIN", "GSTIN"), "GSTIN");
  assert.equal(cleanerToken("SM4", "5M4"), null);
  assert.equal(cleanerToken("BILL", "B1LL"), null);
});

test("replaces the token once, not inside a longer code", () => {
  assert.equal(replaceOnce("Item 5M4 rack 5M4", "5M4", "SM4"), "Item SM4 rack 5M4");
  assert.equal(replaceOnce("code 15M40 stays", "5M4", "SM4"), "code 15M40 stays");
});
