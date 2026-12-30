import assert from "node:assert/strict";
import test from "node:test";
import { extractCandidates } from "./candidates.js";
import { parseInvoice, revalidateFields, setFieldValue } from "./parseInvoice.js";
import { emptyTrainingStore, learnFromMappings } from "./trainingStore.js";

const UNUSUAL_BILL = `
ACME PACKAGING SOLUTIONS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
Bill To:
BLUE STAR TRADERS
Party GSTIN : 33AABCA8398K1ZA
Voucher Ref : VCH-2026-991
Issue Date : 14/12/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 BOXES 2 Nos. 500.00 18.00 1,000.00
Tax Rate Sales Value SGST CGST IGST
18.00 % 1,000.00 90.00 90.00
Sub Total 1,000.00
Tax Amount 180.00
Nett Amount 1,180.00
`;

test("trains custom Bill No and Bill Date rules when missed by base parser", () => {
  const bill = `
ACME SUPPLIERS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
Bill No : BL-4421
Bill Date : 10/12/2026
Party GSTIN : 33AABCA8398K1ZA
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 PAPER 1 Nos. 100.00 18.00 100.00
Sub Total 100.00
Tax Amount 18.00
Nett Amount 118.00
`;
  const initial = parseInvoice(bill);
  let store = emptyTrainingStore();
  store = learnFromMappings(store, {
    supplierGstin: initial.supplier.gstin,
    supplierName: initial.supplier.name,
    rawText: bill,
    fields: initial,
    mappings: [
      { fieldKey: "invoice.number", value: "BL-4421", sourceValue: "BL-4421", labelHint: "Bill No" },
      { fieldKey: "invoice.date", value: "10/12/2026", sourceValue: "10/12/2026", labelHint: "Bill Date" },
    ],
  });

  const trained = parseInvoice(bill.replace("BL-4421", "BL-9902"), store);
  assert.equal(trained.invoice.number, "BL-9902");
  assert.equal(trained.invoice.date, "10/12/2026");
  assert.equal(trained.invoice.dateIso, "2026-12-10");
});

test("extracts unassigned candidate values and learns label rules for future invoices", () => {
  const initial = parseInvoice(UNUSUAL_BILL);
  assert.equal(initial.invoice.number, null);

  const candidates = extractCandidates(UNUSUAL_BILL, initial);
  const voucherCand = candidates.find((item) => item.value === "VCH-2026-991");
  assert.ok(voucherCand, "expected VCH-2026-991 in extracted candidates");
  assert.equal(voucherCand.matchedField, null);
  assert.equal(voucherCand.labelHint, "Voucher Ref");

  let store = emptyTrainingStore();
  store = learnFromMappings(store, {
    supplierGstin: initial.supplier.gstin,
    supplierName: initial.supplier.name,
    rawText: UNUSUAL_BILL,
    fields: initial,
    mappings: [
      {
        fieldKey: "invoice.number",
        value: "VCH-2026-991",
        sourceValue: "VCH-2026-991",
        labelHint: voucherCand.labelHint,
      },
      {
        fieldKey: "invoice.date",
        value: "14/12/2026",
        sourceValue: "14/12/2026",
        labelHint: "Issue Date",
      },
    ],
  });

  assert.equal(store.labelRules.length, 2);

  const nextBill = UNUSUAL_BILL.replace("VCH-2026-991", "VCH-2026-999").replace("14/12/2026", "17/12/2026");
  const reParsed = parseInvoice(nextBill, store);
  assert.equal(reParsed.invoice.number, "VCH-2026-999");
  assert.equal(reParsed.invoice.date, "17/12/2026");
  assert.equal(reParsed.invoice.dateIso, "2026-12-17");

  const invCheck = reParsed.checks.find((c) => c.id === "invoice-number");
  assert.equal(invCheck?.status, "pass");
});

test("revalidates checks after assigning a missing field manually", () => {
  const initial = parseInvoice(UNUSUAL_BILL);
  assert.equal(initial.checks.find((c) => c.id === "invoice-number")?.status, "fail");

  const updated = structuredClone(initial);
  setFieldValue(updated, "invoice.number", "VCH-2026-991");
  const revalidated = revalidateFields(updated);
  assert.equal(revalidated.invoice.number, "VCH-2026-991");
  assert.equal(revalidated.checks.find((c) => c.id === "invoice-number")?.status, "pass");
});
