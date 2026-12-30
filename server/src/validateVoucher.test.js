import assert from "node:assert/strict";
import test from "node:test";
import XLSX from "xlsx";
import { buildFatranPreview, buildFatranWorkbookBuffer } from "./fatranExport.js";
import { parseCodeDetailsWorkbook, parseGlCodesWorkbook } from "./importExcel.js";
import { groupLedgerVouchers, ledgerRowsToVoucher, parseLedgerText, parseLedgerWorkbook, parseRefDateToIso } from "./ledgerVoucher.js";
import { emptyMasterData } from "./masterData.js";
import { parseInvoice } from "./parseInvoice.js";
import { validateVoucher } from "./validateVoucher.js";

function fixtureMasters() {
  return {
    ...emptyMasterData(),
    suppliers: [
      {
        code: "CLT0062",
        name: "THE WOODBURY",
        gstin: "06AABCA2016Q1ZS",
        gstinStatus: "Active",
        pan: "AABCA2016Q",
        stateCode: "06",
        stateName: "Haryana",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
      },
      {
        code: "CLA0876",
        name: "ADGLOBAL360 INDIA PVT LTD",
        gstin: "06AAICA3224D1Z8",
        gstinStatus: "Active",
        pan: "AAICA3224D",
        stateCode: "06",
        stateName: "Haryana",
        eInvoiceApplicable: true,
        tdsExempt: false,
        lowerTdsRate: null,
      },
      {
        code: "SUP-CANCEL",
        name: "CANCELLED VENDOR",
        gstin: "33AADCO9988K1Z1",
        gstinStatus: "Cancelled",
        pan: "AADCO9988K",
        stateCode: "33",
        stateName: "Tamil Nadu",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
      },
    ],
    taxGlRules: [
      { taxType: "CGST", glCode: "GL7306", ratePercent: 9, category: "STANDARD" },
      { taxType: "SGST", glCode: "GL7307", ratePercent: 9, category: "STANDARD" },
      { taxType: "IGST", glCode: "GL7308", ratePercent: 18, category: "STANDARD" },
    ],
    tdsRules: [
      { partyCategory: "ADGLOBAL ADVERTISMENT", tdsRatePercent: 1.5, tdsSection: "194C" },
      { partyCategory: "ADVOCATE BILLS", tdsRatePercent: 10, tdsSection: "194J" },
    ],
    expenseNatures: [
      {
        code: "TDS-ADVOCATE_BILLS",
        name: "ADVOCATE BILLS",
        glCode: "GL7306",
        glName: "ADVOCATE BILLS",
        sacHsnCodes: ["998211"],
        gstRates: [18],
        tdsSection: "194J",
        tdsRate: 10,
        tdsThreshold: 0,
        itcCategory: "RCM",
        rcmRequired: true,
      },
    ],
    postedBills: [
      {
        voucherNo: "V-2026-000100",
        supplierCode: "CLT0062",
        billNo: "WB-100",
        billDate: "2026-10-12",
        fy: "2026-27",
        taxableValue: 10000,
        irn: null,
        status: "Posted",
      },
    ],
  };
}

test("extracts 64-char IRN, Reverse Charge flag, and Place of Supply from invoice text", () => {
  const irn = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
  const parsed = parseInvoice(`
THE WOODBURY
GSTIN : 06AABCA2016Q1ZS
TAX INVOICE
IRN : ${irn}
Place of Supply : Haryana (06)
Reverse Charge : Yes
Invoice No. INV-0457
Invoice Date 12/11/2026
Party's GSTIN : 33AABCA8398K1ZA
HSN Description of Goods Quantity Rate Tax Rate % Amount
998211 LEGAL FEES 1 Nos. 50,000.00 18.00 50,000.00
Sub Total 50,000.00
Tax Amount 9,000.00
Nett Amount 59,000.00
`);
  assert.equal(parsed.invoice.irn, irn);
  assert.equal(parsed.invoice.rcm, true);
  assert.equal(parsed.invoice.placeOfSupply, "06");
});

test("parses CL CODE and PERCENTAGE sheets cleanly via parseCodeDetailsWorkbook", () => {
  const wb = XLSX.utils.book_new();
  const clSheet = XLSX.utils.aoa_to_sheet([
    ["SLNO", "A/C CODE", "DESCRIPTION", "GST NO"],
    [1, "CLT0062", "THE WOODBURY", "06AABCA2016Q1ZS"],
  ]);
  const pctSheet = XLSX.utils.aoa_to_sheet([
    ["CGST", "SGST", "IGST", "", ""],
    ["GL7306", "GL7307", "GL7308", "", ""],
    [0.09, 0.09, 0.18, "", ""],
    ["TDS", "PARTY", "", "", ""],
    [0.015, "ADGLOBAL ADVERTISMENT", "", "", ""],
  ]);
  XLSX.utils.book_append_sheet(wb, clSheet, "CL CODE");
  XLSX.utils.book_append_sheet(wb, pctSheet, "PERCENTAGE");

  const parsed = parseCodeDetailsWorkbook(wb);
  assert.equal(parsed.suppliers.length, 1);
  assert.equal(parsed.suppliers[0].code, "CLT0062");
  assert.equal(parsed.suppliers[0].stateCode, "06");
  assert.equal(parsed.suppliers[0].pan, "AABCA2016Q");
  assert.equal(parsed.taxGlRules.length, 3);
  assert.equal(parsed.taxGlRules[0].glCode, "GL7306");
  assert.equal(parsed.taxGlRules[0].ratePercent, 9);
  assert.equal(parsed.tdsRules[0].partyCategory, "ADGLOBAL ADVERTISMENT");
  assert.equal(parsed.tdsRules[0].tdsRatePercent, 1.5);
});

test("validates RCM voucher with tax GL codes and balanced accounting (Dr = Cr 59,000)", () => {
  const masters = fixtureMasters();
  const voucher = {
    voucherNo: "V-2026-000123",
    postingDate: "2026-11-20",
    supplierCode: "CLT0062",
    billNo: "INV-0457",
    billDate: "2026-11-12",
    irn: "",
    expenseNatureCode: "TDS-ADVOCATE_BILLS",
    glCode: "GL7306",
    sacHsn: "998211",
    taxableValue: 50000,
    gstRate: 18,
    cgst: 4500,
    sgst: 4500,
    igst: 0,
    rcm: true,
    itcCategory: "RCM",
    tdsSection: "194J",
    tdsRate: 10,
    tdsAmount: 5000,
    placeOfSupply: "06",
  };
  const report = validateVoucher(voucher, null, masters);
  assert.equal(report.summary.hardStopCount, 0);
  assert.equal(report.computed.cgstGl, "GL7306");
  assert.equal(report.computed.sgstGl, "GL7307");
  assert.equal(report.computed.igstGl, "GL7308");
  assert.equal(report.computed.netPayable, 45000);
  assert.equal(report.accounting.totalDr, 59000);
  assert.equal(report.accounting.totalCr, 59000);
  assert.equal(report.accounting.balanced, true);
});

test("blocks cancelled vendor GSTIN, missing IRN, wrong tax, and closed period as HARD STOP", () => {
  const masters = fixtureMasters();
  const badVoucher = {
    voucherNo: "V-2026-000999",
    postingDate: "2026-08-15",
    supplierCode: "SUP-CANCEL",
    billNo: "INV-001",
    billDate: "2026-08-15",
    irn: "",
    expenseNatureCode: "TDS-ADVOCATE_BILLS",
    glCode: "GL7306",
    sacHsn: "998211",
    taxableValue: 50000,
    gstRate: 18,
    cgst: 4000,
    sgst: 4500,
    igst: 100,
    rcm: false,
    itcCategory: "Eligible",
    tdsSection: "",
    tdsRate: 0,
    tdsAmount: 0,
    placeOfSupply: "33",
  };
  const report = validateVoucher(badVoucher, null, masters);
  assert.ok(report.summary.hardStopCount >= 6);
  assert.equal(report.summary.canSaveDraft, false);
  assert.equal(report.summary.canSubmit, false);
});

test("catches API vs PDF mismatches and warns on same vendor, date, and amount with a different bill number", () => {
  const masters = fixtureMasters();
  const voucher = {
    voucherNo: "V-2026-000124",
    postingDate: "2026-10-15",
    supplierCode: "CLT0062",
    billNo: "WB-101",
    billDate: "2026-10-12",
    taxableValue: 10000,
    gstRate: 18,
    cgst: 0,
    sgst: 0,
    igst: 1800,
    rcm: false,
    itcCategory: "Eligible",
    tdsSection: "",
    tdsRate: 0,
    tdsAmount: 0,
    placeOfSupply: "33",
  };
  const reportNoPdf = validateVoucher(voucher, null, masters);
  assert.equal(reportNoPdf.findings.find((f) => f.tag === 2)?.status, "warn");

  const pdfFields = parseInvoice(`
THE WOODBURY
GSTIN : 06AABCA2016Q1ZS
TAX INVOICE
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. WB-999
Invoice Date 12/10/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 GOODS 1 Nos. 15,000.00 18.00 15,000.00
Sub Total 15,000.00
Tax Amount 2,700.00
Nett Amount 17,700.00
`);
  const reportWithPdf = validateVoucher(voucher, pdfFields, masters);
  const failedTags = reportWithPdf.findings.filter((f) => f.status === "fail").map((f) => f.tag);
  assert.ok(failedTags.includes(2));
  assert.ok(failedTags.includes(4));
  assert.ok(failedTags.includes(6));
});

test("parses and validates 6-row Excel ledger format (CLS0075, GL1955, PL7543A, GL7306, GL7307) against PDF", () => {
  const masters = {
    ...fixtureMasters(),
    suppliers: [
      ...fixtureMasters().suppliers,
      {
        code: "CLS0075",
        name: "SHIVALAYAA PACKS AND PRINTERS",
        gstin: "33ANPPK1688N1ZB",
        gstinStatus: "Active",
        pan: "ANPPK1688N",
        stateCode: "33",
        stateName: "Tamil Nadu",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
      },
    ],
  };

  const tsv = [
    "ACCODE\tDEBIT\tCREDIT\tREFERENCE\tREFERENCE NO\tREF DATE",
    "CLS0075\t11\t\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
    "GL1955\t\t11\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
    "CLS0075\t\t1298\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
    "PL7543A\t1100\t\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
    "GL7306\t99\t\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
    "GL7307\t99\t\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26",
  ].join("\n");

  const rows = parseLedgerText(tsv);
  assert.equal(rows.length, 6);

  const voucher = ledgerRowsToVoucher(rows, masters);
  assert.equal(voucher.supplierCode, "CLS0075");
  assert.equal(voucher.glCode, "PL7543A");
  assert.equal(voucher.billNo, "26-1424");
  assert.equal(voucher.billDate, "2026-11-25");
  assert.equal(voucher.taxableValue, 1100);
  assert.equal(voucher.cgst, 99);
  assert.equal(voucher.sgst, 99);
  assert.equal(voucher.tdsAmount, 11);
  assert.equal(voucher.tdsRate, 1);

  const pdfFields = parseInvoice(`
SHIVALAYAA PACKS AND PRINTERS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424
Invoice Date 25/11/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 ADVERTISING MATERIALS 1 Nos. 1,100.00 18.00 1,100.00
Sub Total 1,100.00
Tax Amount 198.00
Nett Amount 1,298.00
`);

  const report = validateVoucher(voucher, pdfFields, masters);
  assert.equal(report.summary.hardStopCount, 0);
  assert.equal(report.summary.glUnregistered, true);
  assert.equal(report.computed.expectedTdsRate, 1); // PAN 4th char 'P' -> 1%
  assert.equal(report.computed.expectedTdsAmount, 11);
  assert.equal(report.computed.netPayable, 1287);
  assert.equal(report.accounting.totalDr, 1309);
  assert.equal(report.accounting.totalCr, 1309);
  assert.equal(report.accounting.balanced, true);
});

test("groups multi-invoice Excel ledger rows by REFERENCE NO", () => {
  const masters = fixtureMasters();
  const rows = parseLedgerText([
    "ACCODE\tDEBIT\tCREDIT\tREFERENCE\tREFERENCE NO\tREF DATE",
    "CLT0062\t\t1180\tBILL A\tINV-101\t25 Nov 26",
    "PL7543A\t1000\t\tBILL A\tINV-101\t25 Nov 26",
    "GL7308\t180\t\tBILL A\tINV-101\t25 Nov 26",
    "CLT0062\t\t590\tBILL B\tINV-102\t26 Nov 26",
    "PL7543A\t500\t\tBILL B\tINV-102\t26 Nov 26",
    "GL7308\t90\t\tBILL B\tINV-102\t26 Nov 26",
  ].join("\n"));

  const grouped = groupLedgerVouchers(rows, masters);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].billNo, "INV-101");
  assert.equal(grouped[0].taxableValue, 1000);
  assert.equal(grouped[1].billNo, "INV-102");
  assert.equal(grouped[1].taxableValue, 500);
});

test("flags vendorCheck.mismatch when Excel CL code and PDF vendor do not match", () => {
  const masters = {
    ...fixtureMasters(),
    suppliers: [
      ...fixtureMasters().suppliers,
      {
        code: "CLS0075",
        name: "SHIVALAYAA PACKS AND PRINTERS",
        gstin: "33ANPPK1688N1ZB",
        gstinStatus: "Active",
        pan: "ANPPK1688N",
        stateCode: "33",
        stateName: "Tamil Nadu",
      },
    ],
  };

  const pdfFields = parseInvoice(`
SHIVALAYAA PACKS AND PRINTERS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424
Invoice Date 25/11/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 ADVERTISING MATERIALS 1 Nos. 1,100.00 18.00 1,100.00
Sub Total 1,100.00
Tax Amount 198.00
Nett Amount 1,298.00
`);

  const wrongExcel = {
    voucherNo: "V-26-1424",
    postingDate: "2026-11-25",
    supplierCode: "CLT0062",
    billNo: "26-1424",
    billDate: "2026-11-25",
    glCode: "PL7543A",
    taxableValue: 1100,
    gstRate: 18,
    cgst: 99,
    sgst: 99,
    igst: 0,
  };
  const mismatchReport = validateVoucher(wrongExcel, pdfFields, masters);
  assert.equal(mismatchReport.vendorCheck.mismatch, true);
  assert.equal(mismatchReport.vendorCheck.excel.code, "CLT0062");
  assert.equal(mismatchReport.vendorCheck.pdf.matchedCode, "CLS0075");

  const rightExcel = { ...wrongExcel, supplierCode: "CLS0075" };
  const matchReport = validateVoucher(rightExcel, pdfFields, masters);
  assert.equal(matchReport.vendorCheck.mismatch, false);
  assert.equal(parseRefDateToIso("46351"), "2026-11-25");
});

test("parses PL & GL workbook and exports balanced FATRAN .xls matching FATRAN FILE format", () => {
  const glSheet = XLSX.utils.aoa_to_sheet([
    ["A/C Code wise Summary", "", "", ""],
    ["Slno", "A/c Code", "Description", "NATURE"],
    [1, "PL7543A", "BUSINESS PROMOTION - MELA FLEX BANNER PAPER INSERT", ""],
    [2, "PL3522", "MISCELLANEOUS (+) [ ROUND OFF ]", ""],
    [3, "PL3523", "MISCELLANEOUS (-) ROUND OFF", ""],
    [4, "GL1955", "TAX TDS PAYABLE PARTIES", ""],
    [5, "GL7306", "CGST RECEIVABLE 9% (INPUT)", ""],
    [6, "GL7307", "SGST RECEIVABLE 9% (INPUT)", ""],
    ["Slno", "A/c Code", "Description", ""],
    [7, "PL6705", "WORKSHOP EXPENSES", ""],
    [8, "PL7543", "BUSINESS PROMOTION - MELA & CAR DISPLAY", ""],
  ]);
  const glWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(glWb, glSheet, "FileEName");
  const parsedGl = parseGlCodesWorkbook(glWb);
  assert.equal(parsedGl.length, 8);
  assert.equal(parsedGl[0].code, "PL7543A");
  assert.equal(parsedGl[0].prefix, "PL");

  const masters = {
    ...fixtureMasters(),
    glCodes: parsedGl,
    suppliers: [
      {
        code: "CLS0075",
        name: "SHIVALAYAA PACKS AND PRINTERS",
        gstin: "33ANPPK1688N1ZB",
        gstinStatus: "Active",
        pan: "ANPPK1688N",
        stateCode: "33",
        stateName: "Tamil Nadu",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
      },
    ],
  };

  const pdfFields = parseInvoice(`
SHIVALAYAA PACKS AND PRINTERS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424
Invoice Date 25/11/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 FLEX BANNER ADVERTISING MATERIALS 1 Nos. 1,100.00 18.00 1,100.00
Sub Total 1,100.00
CGST 9.00% 99.00
SGST 9.00% 99.00
Round off -0.20
Nett Amount 1,297.80
`);

  const preview = buildFatranPreview({
    pdfFields,
    masters,
  });
  assert.equal(preview.meta.supplierCode, "CLS0075");
  assert.equal(preview.meta.expenseGlCode, "PL7543A");
  assert.equal(preview.meta.tdsPercent, 1);
  assert.equal(preview.meta.tdsAmount, 11);
  assert.ok(preview.rows.some((r) => r.accode === "CLS0075" && r.debit === 11));
  assert.ok(preview.rows.some((r) => r.accode === "GL1955" && r.credit === 11));
  assert.equal(preview.meta.roundOff, -0.2);
  assert.equal(preview.meta.balanced, true);
  assert.equal(preview.meta.totalDebit, preview.meta.totalCredit);
  assert.ok(preview.rows.some((r) => r.accode === "PL3523" && r.credit === 0.2));

  const xlsBuffer = buildFatranWorkbookBuffer(preview.rows);
  const parsedBack = parseLedgerWorkbook(xlsBuffer);
  assert.equal(parsedBack.length, preview.rows.length);
  const grouped = groupLedgerVouchers(parsedBack, masters);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].billNo, "26-1424");
  assert.equal(grouped[0].billDate, "2026-11-25");
  assert.equal(grouped[0].supplierCode, "CLS0075");
  assert.equal(grouped[0].glCode, "PL7543A");
  assert.equal(grouped[0].cgst, 99);
  assert.equal(grouped[0].sgst, 99);
  assert.equal(grouped[0].tdsAmount, 11);
});

test("auto-applies 10% 194J TDS for LEGAL FEES & RECRUITMENT vendor category", () => {
  const masters = {
    ...fixtureMasters(),
    glCodes: [
      { code: "PL7551", description: "PROFESSIONAL / LEGAL FEES", prefix: "PL" },
      { code: "GL1955", description: "TAX TDS PAYABLE PARTIES", prefix: "GL" },
    ],
    suppliers: [
      {
        code: "CLC0132",
        name: "CA.K.BALACHANDRAN",
        gstin: "",
        gstinStatus: "Active",
        pan: "",
        stateCode: "33",
        stateName: "Tamil Nadu",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
        vendorCategory: "LEGAL FEES & RECRUITMENT",
        defaultTdsSection: "194J",
        defaultTdsRate: 10,
      },
    ],
  };

  const pdfFields = parseInvoice(`
CA.K.BALACHANDRAN
TAX INVOICE
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. KB-101
Invoice Date 24/12/2026
Sub Total 10,000.00
Nett Amount 10,000.00
`);

  const preview = buildFatranPreview({
    pdfFields,
    masters,
    options: { supplierCode: "CLC0132", expenseGlCode: "PL7551" },
  });
  assert.equal(preview.meta.tdsPercent, 10);
  assert.equal(preview.meta.tdsAmount, 1000);
  assert.ok(preview.rows.some((r) => r.accode === "CLC0132" && r.debit === 1000));
  assert.ok(preview.rows.some((r) => r.accode === "GL1955" && r.credit === 1000));
});

test("Tag 1 reports extracted PDF supplier name & GSTIN when missing from Vendor Master", () => {
  const masters = fixtureMasters();
  const pdfFields = {
    supplier: {
      name: "LOTUS TECH COMPUTERS",
      gstin: "33BQUPP8499M1ZH",
    },
    invoice: {
      number: "084",
      date: "2026-11-25",
    },
    totals: {
      subTotal: 30200,
      netAmount: 39096,
    },
    tax: {
      cgstAmount: 2718,
      sgstAmount: 2718,
      igstAmount: 0,
      rows: [{ taxableValue: 30200, cgstAmount: 2718, sgstAmount: 2718, gstRate: 18 }],
    },
  };
  const voucher = {
    voucherNo: "V-084",
    supplierCode: "",
    supplierGstin: "",
    billNo: "084",
    billDate: "2026-11-25",
  };
  const res = validateVoucher(voucher, pdfFields, masters);
  const tag1Findings = res.findings.filter((f) => f.tag === 1);
  assert.ok(tag1Findings.some((f) => f.status === "fail"));
  const msg = tag1Findings.map((f) => f.message).join(" ");
  assert.match(msg, /LOTUS TECH COMPUTERS/);
  assert.match(msg, /33BQUPP8499M1ZH/);
});

test("suggests PL8051 LEGAL FEES & CONSULTANCY CHARGES and builds balanced FATRAN for legal bills", () => {
  const masters = {
    ...fixtureMasters(),
    glCodes: [
      { code: "PL6009", description: "PURCHASE OF VEHICLES - SWIFT DZIRE", prefix: "PL" },
      { code: "PL8051", description: "LEGAL FEES & CONSULTANCY CHARGES", prefix: "PL" },
      { code: "GL1955", description: "TAX TDS PAYABLE PARTIES", prefix: "GL" },
    ],
    suppliers: [
      {
        code: "CLA2022",
        name: "J.ANANDKUMAR (ADVOCATE)",
        gstin: "",
        gstinStatus: "Active",
        pan: "",
        stateCode: "",
        stateName: "",
        eInvoiceApplicable: false,
        tdsExempt: false,
        lowerTdsRate: null,
        vendorCategory: "LEGAL FEES & RECRUITMENT",
        defaultTdsSection: "194J",
        defaultTdsRate: 10,
      },
    ],
  };

  const pdfFields = parseInvoice(`
J.ANANDKUMAR
ADVOCATE
Legal, ABT limited
Preparing Affidavit Rs. 2500/-
remaining amount Rs.37,666/-as early as possible.
`);

  const preview = buildFatranPreview({ pdfFields, masters });
  assert.equal(preview.meta.supplierCode, "CLA2022");
  assert.equal(preview.meta.expenseGlCode, "PL8051");
  assert.equal(preview.meta.tdsPercent, 10);
  assert.equal(preview.meta.tdsAmount, 3767);
  assert.equal(preview.meta.balanced, true);
});
