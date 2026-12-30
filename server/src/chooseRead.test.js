import assert from "node:assert/strict";
import test from "node:test";
import { chooseRead, textFromWords } from "./chooseRead.js";

const CLIPPED = `
TAX INVOICE
GSTIN : 33ANPPK1688N1ZB
ABT MARUTHI (POL)
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424 Invoice Date 25/11/2026
9111090 ADVERTISING MATERIALS 1 Nos. 1,100.00 18.00 1,100.00
Sub Total 1,100.00
CGST 9 % 99.00
SGST 9 % 99.00
Tax Amount 198.00
Nett Amount 1,298.00
`;

const FULL = CLIPPED.replace("9111090", "49111090");

test("uses the read that restores the HSN and keeps the bill identity", () => {
  const chosen = chooseRead({ text: CLIPPED, confidence: 67, mode: "6" }, [{ text: FULL, confidence: 81, mode: "3" }]);
  assert.equal(chosen.mode, "3");
  assert.match(chosen.text, /49111090/);
});

test("keeps the first read when the other one loses the invoice number", () => {
  const dropped = FULL.replace("Invoice No. 26-1424", "Invoice No.");
  const chosen = chooseRead({ text: FULL, mode: "6" }, [{ text: dropped, mode: "3" }]);
  assert.equal(chosen.mode, "6");
});

test("keeps the first read when the other one turns the tax into a goods line", () => {
  const primary = `
TAX INVOICE
ZIMSON WATCH STORE
GSTIN : 33AAACZ8566D1ZN
Customer Name Mr. ELIZAK
GSTIN Number -
Invoice No. BRO26-27018
Invoice Date 15/12/2026
Gross Amount 1,497.30
Net Payable 1,500.00
`;
  const invented = `${primary}\n2.70 Spare parts 7318 2.70`;
  const chosen = chooseRead({ text: primary, mode: "6" }, [{ text: invented, mode: "3" }]);
  assert.equal(chosen.mode, "6");
});

test("puts words on the same row into one line", () => {
  const text = textFromWords([
    { text: "SCREW", x0: 80, y0: 400, x1: 140, y1: 418 },
    { text: "1,497.30", x0: 520, y0: 402, x1: 600, y1: 418 },
    { text: "73181500", x0: 220, y0: 401, x1: 310, y1: 418 },
    { text: "Net", x0: 80, y0: 460, x1: 110, y1: 476 },
    { text: "1,500.00", x0: 520, y0: 460, x1: 600, y1: 476 },
  ]);
  assert.match(text, /^SCREW\s+73181500\s+1,497\.30$/m);
  assert.match(text, /^Net\s+1,500\.00$/m);
});
