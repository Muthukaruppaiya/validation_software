import assert from "node:assert/strict";
import test from "node:test";
import { mergeReadableLines } from "./mergeLines.js";

const primary = [
  "SM3 rack 94032010 1.0000 11,865.18",
  "Sub Total 11,865.18",
  "CGST9 (9%) 1,067.87",
].join("\n");

test("keeps a goods line the first read missed", () => {
  const alternate = "Stay angle 72169930 1 1,150.50";
  const merged = mergeReadableLines(primary, alternate);
  assert.match(merged, /1,150\.50/);
  assert.match(merged, /11,865\.18/);
});

test("does not add a second copy of a line or a tax row", () => {
  const alternate = [
    "SM3 rack 94032010 1 11,866.00",
    "Output CGST 9% 1,067.87",
    "note without money",
  ].join("\n");
  assert.equal(mergeReadableLines(primary, alternate), primary);
});
