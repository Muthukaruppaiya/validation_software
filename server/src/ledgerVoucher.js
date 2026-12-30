import XLSX from "xlsx";
import { round2 } from "./parseInvoice.js";

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

export function parseRefDateToIso(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // Excel serial date number (e.g. 46351 -> 2026-11-25)
  if (/^\d{5}$/.test(s)) {
    const serial = Number(s);
    if (serial >= 30000 && serial <= 70000) {
      const utc = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
      return utc.toISOString().slice(0, 10);
    }
  }

  const named = s.match(/^(\d{1,2})[\s/\-.]+([A-Za-z]{3,9})[\s/\-.]+(\d{2,4})$/);
  if (named) {
    const day = Number(named[1]);
    const month = MONTHS[named[2].slice(0, 3).toLowerCase()];
    let year = Number(named[3]);
    if (year < 100) year += 2000;
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  const numeric = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = Number(numeric[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return "";
}

function toMoney(raw) {
  if (raw == null || raw === "") return 0;
  const cleaned = String(raw).replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const val = Number(cleaned);
  return Number.isFinite(val) ? round2(val) : 0;
}

function isHeaderRow(cells) {
  const first = String(cells[0] || "").trim().toUpperCase();
  return first === "ACCODE" || first === "A/C CODE" || first === "ACCOUNT" || first === "AC_CODE";
}

export function normalizeLedgerRows(rows = []) {
  return (rows || [])
    .map((row) => {
      if (Array.isArray(row)) {
        return {
          accode: String(row[0] ?? "").trim().toUpperCase(),
          debit: toMoney(row[1]),
          credit: toMoney(row[2]),
          reference: String(row[3] ?? "").trim(),
          referenceNo: String(row[4] ?? "").trim(),
          refDate: String(row[5] ?? "").trim(),
        };
      }
      return {
        accode: String(row.accode ?? row.ACCODE ?? row.accountCode ?? "").trim().toUpperCase(),
        debit: toMoney(row.debit ?? row.DEBIT),
        credit: toMoney(row.credit ?? row.CREDIT),
        reference: String(row.reference ?? row.REFERENCE ?? "").trim(),
        referenceNo: String(row.referenceNo ?? row["REFERENCE NO"] ?? row.billNo ?? "").trim(),
        refDate: String(row.refDate ?? row["REF DATE"] ?? row.billDate ?? "").trim(),
      };
    })
    .filter((row) => row.accode && (row.debit > 0 || row.credit > 0));
}

export function parseLedgerText(rawText) {
  const lines = String(rawText || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  if (!lines.length) return [];

  const parsed = lines.map((line) => {
    if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
    if (line.includes("|")) return line.split("|").map((c) => c.trim());
    return line.split(",").map((c) => c.trim());
  });

  const dataRows = isHeaderRow(parsed[0]) ? parsed.slice(1) : parsed;
  return normalizeLedgerRows(dataRows);
}

export function parseLedgerWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return [];
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
  const dataRows = raw.length && isHeaderRow(raw[0]) ? raw.slice(1) : raw;
  return normalizeLedgerRows(dataRows);
}

export function ledgerRowsToVoucher(rawRows, masters = {}, existing = {}) {
  const rows = normalizeLedgerRows(rawRows);
  const suppliers = masters.suppliers || [];
  const taxGlRules = masters.taxGlRules || [];
  const expenseNatures = masters.expenseNatures || [];
  const configuredTdsGl = String(masters.company?.tdsGlCode || "GL1955").toUpperCase();

  const cgstGls = new Set(taxGlRules.filter((r) => r.taxType === "CGST").map((r) => r.glCode.toUpperCase()));
  const sgstGls = new Set(taxGlRules.filter((r) => r.taxType === "SGST").map((r) => r.glCode.toUpperCase()));
  const igstGls = new Set(taxGlRules.filter((r) => r.taxType === "IGST").map((r) => r.glCode.toUpperCase()));
  if (!cgstGls.size) cgstGls.add("GL7306");
  if (!sgstGls.size) sgstGls.add("GL7307");
  if (!igstGls.size) igstGls.add("GL7308");

  const supplierSet = new Set(suppliers.map((s) => s.code.toUpperCase()));
  const isSupplierCode = (code) => supplierSet.has(code) || /^CL[A-Z0-9]+/i.test(code);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let vendorCode = "";
  let vendorGrossCredit = 0;
  let vendorTdsDebit = 0;
  let tdsGlCode = "";
  let tdsCredit = 0;
  let expenseGlCode = "";
  let taxableValue = 0;
  let reference = "";
  let referenceNo = "";
  let refDate = "";

  const otherDebits = [];

  for (const row of rows) {
    if (!reference && row.reference) reference = row.reference;
    if (!referenceNo && row.referenceNo) referenceNo = row.referenceNo;
    if (!refDate && row.refDate) refDate = row.refDate;

    if (cgstGls.has(row.accode)) {
      cgst = round2(cgst + row.debit);
    } else if (sgstGls.has(row.accode)) {
      sgst = round2(sgst + row.debit);
    } else if (igstGls.has(row.accode)) {
      igst = round2(igst + row.debit);
    } else if (isSupplierCode(row.accode)) {
      if (!vendorCode) vendorCode = row.accode;
      if (row.credit > 0) vendorGrossCredit = round2(vendorGrossCredit + row.credit);
      if (row.debit > 0) vendorTdsDebit = round2(vendorTdsDebit + row.debit);
    } else if (row.accode === configuredTdsGl || (row.credit > 0 && /^GL\d+/i.test(row.accode))) {
      tdsGlCode = row.accode;
      tdsCredit = round2(tdsCredit + row.credit);
    } else if (row.debit > 0) {
      otherDebits.push(row);
    }
  }

  if (otherDebits.length) {
    const primary = otherDebits.find((r) => /^PL/i.test(r.accode)) || otherDebits[0];
    expenseGlCode = primary.accode;
    taxableValue = round2(otherDebits.reduce((sum, r) => sum + r.debit, 0));
  }

  const totalDebit = round2(rows.reduce((sum, r) => sum + r.debit, 0));
  const totalCredit = round2(rows.reduce((sum, r) => sum + r.credit, 0));
  const totalTax = round2(cgst + sgst + igst);
  const gstRate = taxableValue > 0 && totalTax > 0 ? round2((totalTax / taxableValue) * 100) : existing.gstRate ?? 18;
  const tdsAmount = tdsCredit || vendorTdsDebit || 0;
  const tdsRate = taxableValue > 0 && tdsAmount > 0 ? round2((tdsAmount / taxableValue) * 100) : 0;

  const matchedExp = expenseGlCode
    ? expenseNatures.find((e) => e.glCode.toUpperCase() === expenseGlCode.toUpperCase())
    : null;
  const billDateIso = parseRefDateToIso(refDate) || existing.billDate || "";
  const supplier = suppliers.find((s) => s.code.toUpperCase() === vendorCode);

  return {
    ...existing,
    voucherNo: existing.voucherNo || (referenceNo ? `V-${referenceNo}` : `V-${Date.now()}`),
    postingDate: existing.postingDate || billDateIso || new Date().toISOString().slice(0, 10),
    billType: existing.billType || "Tax invoice",
    supplierCode: vendorCode || existing.supplierCode || "",
    supplierGstin: supplier?.gstin || existing.supplierGstin || "",
    billNo: referenceNo || existing.billNo || "",
    billDate: billDateIso,
    expenseNatureCode: matchedExp?.code || existing.expenseNatureCode || "",
    glCode: expenseGlCode || existing.glCode || "",
    taxableValue,
    gstRate,
    cgst,
    sgst,
    igst,
    tdsSection: matchedExp?.tdsSection || existing.tdsSection || (tdsRate === 1 || tdsRate === 2 ? "194C" : tdsRate === 10 ? "194J" : ""),
    tdsRate,
    tdsAmount,
    tdsGlCode: tdsGlCode || configuredTdsGl,
    rcm: matchedExp ? Boolean(matchedExp.rcmRequired) : Boolean(existing.rcm),
    itcCategory: matchedExp?.itcCategory || existing.itcCategory || "Eligible",
    placeOfSupply: existing.placeOfSupply || masters.company?.stateCode || "33",
    ledgerRows: rows,
    ledgerSummary: {
      rowCount: rows.length,
      totalDebit,
      totalCredit,
      balanced: Math.abs(totalDebit - totalCredit) <= 0.01,
      vendorGrossCredit,
      vendorTdsDebit,
      tdsGlCode: tdsGlCode || null,
      tdsCredit,
      expenseGlCode: expenseGlCode || null,
      reference,
    },
  };
}

export function groupLedgerVouchers(rawRows, masters = {}, existing = {}) {
  const rows = normalizeLedgerRows(rawRows);
  if (!rows.length) return [];

  const groups = new Map();
  for (const row of rows) {
    const key = row.referenceNo ? row.referenceNo.toUpperCase() : "__DEFAULT__";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  return [...groups.values()].map((groupRows) => ledgerRowsToVoucher(groupRows, masters, existing));
}
