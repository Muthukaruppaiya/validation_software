import XLSX from "xlsx";
import { round2 } from "./parseInvoice.js";
import { emptyMasterData } from "./masterData.js";

const FATRAN_HEADERS = ["ACCODE", "DEBIT", "CREDIT", "REFERENCE", "REFERENCE NO", "REF DATE"];

const STOP_WORDS = new Set([
  "THE", "AND", "FOR", "WITH", "FROM", "INTO", "NOS", "PCS", "UNIT", "SET",
  "MAKE", "SKU", "ALT", "GST", "CGST", "SGST", "IGST", "TAX", "RATE", "TOTAL",
  "INDIA", "LIMITED", "PVT", "LTD", "PRIVATE", "ENTERPRISES", "ENTERPRISE",
]);

const SYNONYM_HINTS = [
  [/\b(flex|banner|standy|standee|poster|mela|insert|printing|printers|packs|advertising\s+material)/i, ["FLEX", "BANNER", "PAPER INSERT", "BUSINESS PROMOTION"]],
  [/\b(advertis|publicity|digital)/i, ["ADVERTISEMENT", "ADVERTIS", "BUSINESS PROMOTION"]],
  [/\b(freight|transport|shipping|courier|delivery|cartage|hamali|loading)\b/i, ["FREIGHT", "COURIER", "POSTAGE", "DELIVERY"]],
  [/\b(repair|maint|erection|commission|compressor|solenoid|sensor|valve|top block|service|battery)\b/i, ["REPAIR", "MAINT", "WORKSHOP", "CONSUMABLE", "TOOLS", "PLANT", "EQUIPMENT"]],
  [/\b(print|stationery|toner|cartridge|paper|envelope)\b/i, ["PRINTING", "STATIONERY"]],
  [/\b(electric|power|generator|diesel|fuel)\b/i, ["ELECTRICITY", "GENERATOR", "FUEL"]],
  [/\b(computer|laptop|software|printer|it|network)\b/i, ["COMPUTER", "SOFTWARE", "SYSTEM"]],
  [/\b(advocate|legal|court|affidavit|appeal|counsel|batta|udin|chartered\s+accountant|audit|consult|consultants|recruit|candidate|professional\s+charges|deployment\s+of\s+funds)\b/i, ["LEGAL", "CONSULTANCY"]],
];

const TDS_194C_KEYWORDS = /\b(advertis|promotion|banner|flex|standy|standee|print|printers|pack|packing|freight|transport|courier|erection|commission|repair|maint|service|contract|clean|security|manpower)\b/i;
const TDS_194J_KEYWORDS = /\b(advocate|legal|audit|consult|architect|engineer|technical|professional|recruit|training)\b/i;

function normalizeVendorName(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|AND|CO|M\/S)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isoToExcelSerial(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate).trim())) return null;
  const [y, m, d] = isoDate.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
}

export function formatIsoShortDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate).trim())) return String(isoDate || "");
  const [y, m, d] = isoDate.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d).padStart(2, "0")} ${months[m - 1] || ""} ${String(y).slice(-2)}`;
}

export function findPdfSupplierMatch(pdfFields, suppliers = []) {
  if (!pdfFields?.supplier || !suppliers.length) return null;
  const gstin = String(pdfFields.supplier.gstin || "").trim().toUpperCase();
  if (gstin) {
    const byGstin = suppliers.find((s) => s.gstin?.toUpperCase() === gstin);
    if (byGstin) return byGstin;
    const pan = gstin.length >= 12 ? gstin.slice(2, 12) : "";
    if (pan) {
      const byPan = suppliers.find((s) => s.pan?.toUpperCase() === pan);
      if (byPan) return byPan;
    }
  }
  const pdfNorm = normalizeVendorName(pdfFields.supplier.name);
  if (pdfNorm.length >= 4) {
    const exact = suppliers.find((s) => normalizeVendorName(s.name) === pdfNorm);
    if (exact) return exact;
    const contained = suppliers.find((s) => {
      const n = normalizeVendorName(s.name);
      return n.length >= 4 && (n.includes(pdfNorm) || pdfNorm.includes(n));
    });
    if (contained) return contained;
  }
  return null;
}

export function suggestExpenseGlCodes(pdfFields, masters = {}) {
  const glCodes = masters.glCodes || [];
  const expensePl = glCodes.filter((g) => g.prefix === "PL");
  const pool = expensePl.length
    ? expensePl
    : (masters.expenseNatures || []).map((e) => ({
        code: e.glCode,
        description: e.glName || e.name,
        prefix: "PL",
      }));
  if (!pool.length) return [];

  const textBlob = [
    ...(pdfFields?.lines || []).map((l) => l.description || ""),
    pdfFields?.supplier?.name || "",
    pdfFields?.invoice?.documentType || "",
  ]
    .join(" ")
    .toUpperCase();

  const words = [...new Set((textBlob.match(/[A-Z]{3,}/g) || []).filter((w) => !STOP_WORDS.has(w)))];
  const hintKeywords = [];
  for (const [re, hints] of SYNONYM_HINTS) {
    if (re.test(textBlob)) hintKeywords.push(...hints);
  }

  const scored = [];
  for (const item of pool) {
    const desc = String(item.description || "").toUpperCase();
    // Skip stock closing/opening/sales accounts unless nothing else fits
    if (/^(?:CLOSING|OPENING)\s+STOCK|^SALE\s+OF\b|ROUND\s+OFF/i.test(desc)) continue;
    let score = 0;
    for (const w of words) {
      if (desc.includes(w)) score += 3;
    }
    for (const h of hintKeywords) {
      if (desc.includes(h)) score += 4;
    }
    if (desc.includes("CAR DISPLAY") && !/\b(car|vehicle|display)\b/i.test(textBlob)) score -= 3;
    if (/^PL(?:6|7|8)/.test(item.code)) score += 1;
    if (score > 0) scored.push({ code: item.code, description: item.description, score });
  }

  scored.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  return scored.slice(0, 10);
}

function findInputTaxGl(taxType, ratePercent, masters = {}) {
  const glCodes = masters.glCodes || [];
  const rateText = Number.isFinite(Number(ratePercent)) && Number(ratePercent) > 0 ? String(Number(ratePercent)) : "";
  if (glCodes.length) {
    if (rateText) {
      const exactInput = glCodes.find((g) => {
        const d = g.description.toUpperCase();
        return d.includes(taxType) && d.includes("INPUT") && d.includes(`${rateText}%`);
      });
      if (exactInput) return exactInput.code;
    }
    const generalInput = glCodes.find((g) => {
      const d = g.description.toUpperCase();
      return d.includes(taxType) && (d.includes("INPUT") || d.includes("RECEIVABLE"));
    });
    if (generalInput) return generalInput.code;
  }

  const rule = (masters.taxGlRules || []).find(
    (r) => r.taxType === taxType && (!rateText || Math.abs(r.ratePercent - Number(ratePercent)) <= 0.1)
  ) || (masters.taxGlRules || []).find((r) => r.taxType === taxType);
  if (rule?.glCode) return rule.glCode;
  return taxType === "CGST" ? "GL7306" : taxType === "SGST" ? "GL7307" : "GL7308";
}

function findRoundOffGl(isPositive, masters = {}) {
  const glCodes = masters.glCodes || [];
  const found = glCodes.find((g) => {
    const d = g.description.toUpperCase();
    return d.includes("ROUND OFF") && (isPositive ? d.includes("(+)") : d.includes("(-)"));
  });
  return found?.code || (isPositive ? "PL3522" : "PL3523");
}

function findFreightGl(masters = {}) {
  const glCodes = masters.glCodes || [];
  const found = glCodes.find((g) => /^PL7001$/i.test(g.code) || /FREIGHT CHARGES$/i.test(g.description));
  return found?.code || "PL7001";
}

function panTds194cRate(pan) {
  const clean = String(pan || "").trim().toUpperCase();
  if (clean.length < 4) return 0;
  return clean[3] === "P" || clean[3] === "H" ? 1 : 2;
}

function defaultTdsInfo({ supplier, pdfFields, masters, expenseGlDescription, textBlob }) {
  if (pdfFields?.tds?.ratePercent > 0) {
    return { rate: Number(pdfFields.tds.ratePercent), reason: "Read from invoice PDF" };
  }
  if (supplier?.tdsExempt) {
    return { rate: 0, reason: "Supplier TDS exempt" };
  }
  if (supplier?.lowerTdsRate != null && supplier.lowerTdsRate >= 0) {
    return { rate: Number(supplier.lowerTdsRate), reason: "Supplier lower TDS rate" };
  }
  if (supplier?.defaultTdsRate > 0) {
    return {
      rate: Number(supplier.defaultTdsRate),
      reason: `${supplier.vendorCategory || supplier.defaultTdsSection || "Vendor TDS"} (${Number(supplier.defaultTdsRate)}%)`,
    };
  }

  const hay = `${supplier?.name || ""} ${supplier?.vendorCategory || ""} ${expenseGlDescription || ""} ${textBlob || ""}`.toUpperCase();
  const tdsRule = (masters?.tdsRules || []).find((r) => hay.includes(r.partyCategory.toUpperCase()));
  if (tdsRule?.tdsRatePercent > 0) {
    return {
      rate: Number(tdsRule.tdsRatePercent),
      reason: `TDS master (${tdsRule.partyCategory} · ${tdsRule.tdsSection || "TDS"})`,
    };
  }

  if (TDS_194J_KEYWORDS.test(hay)) {
    return { rate: 10, reason: "Auto 194J (Professional / Consultancy 10%)" };
  }

  const pan = supplier?.pan || (pdfFields?.supplier?.gstin?.length >= 12 ? pdfFields.supplier.gstin.slice(2, 12) : "");
  if (TDS_194C_KEYWORDS.test(hay) && pan.length >= 4) {
    const rate = panTds194cRate(pan);
    return {
      rate,
      reason: `Auto 194C (PAN '${pan[3]}' → ${rate}%)`,
    };
  }

  return { rate: 0, reason: "No auto TDS rule matched" };
}

export function buildFatranPreview({ pdfFields = {}, masters: rawMasters = null, options = {} } = {}) {
  const masters = rawMasters || emptyMasterData();
  const suppliers = masters.suppliers || [];
  const matchedSupplier = options.supplierCode
    ? suppliers.find((s) => s.code.toUpperCase() === String(options.supplierCode).trim().toUpperCase()) ||
      findPdfSupplierMatch(pdfFields, suppliers)
    : findPdfSupplierMatch(pdfFields, suppliers);

  const supplierCode = String(options.supplierCode || matchedSupplier?.code || "").trim().toUpperCase();
  const suggestions = suggestExpenseGlCodes(pdfFields, masters);
  const expenseGlCode = String(options.expenseGlCode || suggestions[0]?.code || "PL6705").trim().toUpperCase();
  const expenseGlEntry = (masters.glCodes || []).find((g) => g.code.toUpperCase() === expenseGlCode);

  const taxRow = pdfFields?.tax?.rows?.[0] || {};
  const cgst = round2(
    options.cgst != null
      ? Number(options.cgst)
      : (pdfFields?.tax?.rows || []).reduce((s, r) => s + Number(r.cgstAmount || 0), 0)
  );
  const sgst = round2(
    options.sgst != null
      ? Number(options.sgst)
      : (pdfFields?.tax?.rows || []).reduce((s, r) => s + Number(r.sgstAmount || 0), 0)
  );
  const igst = round2(
    options.igst != null
      ? Number(options.igst)
      : (pdfFields?.tax?.rows || []).reduce((s, r) => s + Number(r.igstAmount || 0), 0)
  );
  const taxTotal = round2(cgst + sgst + igst);

  let taxableValue = round2(
    options.taxableValue != null
      ? Number(options.taxableValue)
      : taxRow.taxableValue != null
        ? Number(taxRow.taxableValue)
        : Number(pdfFields?.totals?.subTotal || 0)
  );

  const netAmount = round2(
    options.netAmount != null
      ? Number(options.netAmount)
      : Number(pdfFields?.totals?.netAmount || taxableValue + taxTotal)
  );

  const shippingLine = (pdfFields?.lines || []).find((l) => /freight|shipping|courier|transport/i.test(l.description || ""));
  let extraCharge = 0;
  let roundOff = round2(
    options.roundOff != null ? Number(options.roundOff) : Number(pdfFields?.totals?.roundOff || 0)
  );

  const gap = round2(netAmount - (taxableValue + taxTotal + roundOff));
  if (Math.abs(gap) > 1 && shippingLine && Math.abs(gap - Number(shippingLine.amount || 0)) <= 1) {
    extraCharge = round2(gap);
  } else if (Math.abs(gap) > 0 && Math.abs(gap) <= 2 && roundOff === 0) {
    roundOff = gap;
  } else if (Math.abs(gap) > 2) {
    // Adjust taxable if PDF had discount/freight not reflected in lines
    if (shippingLine && Number(shippingLine.amount || 0) > 0) {
      extraCharge = round2(Number(shippingLine.amount));
    }
    const remainingGap = round2(netAmount - (taxableValue + taxTotal + extraCharge + roundOff));
    if (Math.abs(remainingGap) <= 2) roundOff = round2(roundOff + remainingGap);
    else if (taxableValue === 0) taxableValue = round2(netAmount - taxTotal - extraCharge - roundOff);
  }

  const textBlob = (pdfFields?.lines || []).map((l) => l.description || "").join(" ");
  const autoTds = defaultTdsInfo({
    supplier: matchedSupplier,
    pdfFields,
    masters,
    expenseGlDescription: expenseGlEntry?.description || "",
    textBlob,
  });
  const tdsPercent = options.tdsRate != null ? Number(options.tdsRate) : autoTds.rate;
  const tdsReason = options.tdsRate != null ? `Manual (${tdsPercent}%)` : autoTds.reason;
  const tdsGlCode = String(options.tdsGlCode || masters.company?.tdsGlCode || "GL1955").trim().toUpperCase();
  const tdsAmount =
    options.tdsAmount != null
      ? round2(Number(options.tdsAmount))
      : tdsPercent > 0
        ? Math.round((taxableValue * tdsPercent) / 100)
        : 0;

  const billNo = String(options.billNo ?? pdfFields?.invoice?.number ?? "").trim();
  const billDateIso = String(options.billDate ?? pdfFields?.invoice?.dateIso ?? "").trim();
  const refDateSerial = isoToExcelSerial(billDateIso);
  const refDateDisplay = formatIsoShortDate(billDateIso) || pdfFields?.invoice?.date || "";

  const cleanLineDesc = (pdfFields?.lines?.[0]?.description || "")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/\s+[a-z]\s+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const defaultDesc =
    cleanLineDesc ||
    expenseGlEntry?.description ||
    matchedSupplier?.name ||
    "EXPENSES";
  const reference = String(
    options.reference != null ? options.reference : `RS.${taxableValue} ${defaultDesc}`.slice(0, 80)
  ).trim();

  const cgstGl = findInputTaxGl("CGST", taxRow.cgstRatePercent ?? (taxRow.taxRatePercent ? taxRow.taxRatePercent / 2 : 9), masters);
  const sgstGl = findInputTaxGl("SGST", taxRow.sgstRatePercent ?? (taxRow.taxRatePercent ? taxRow.taxRatePercent / 2 : 9), masters);
  const igstGl = findInputTaxGl("IGST", taxRow.igstRatePercent ?? taxRow.taxRatePercent ?? 5, masters);
  const freightGl = findFreightGl(masters);

  const rows = [];
  const pushRow = (accode, debit, credit, note) => {
    rows.push({
      accode,
      debit: debit > 0 ? round2(debit) : null,
      credit: credit > 0 ? round2(credit) : null,
      reference,
      referenceNo: billNo,
      refDate: refDateDisplay,
      refDateIso: billDateIso,
      refDateSerial,
      note,
    });
  };

  if (tdsAmount > 0) {
    pushRow(supplierCode || "VENDOR_PENDING", tdsAmount, 0, `TDS Dr (${tdsPercent}%)`);
    pushRow(tdsGlCode, 0, tdsAmount, "TDS Payable");
  }
  pushRow(supplierCode || "VENDOR_PENDING", 0, netAmount, matchedSupplier?.name || pdfFields?.supplier?.name || "Vendor Credit");
  if (taxableValue > 0) {
    pushRow(expenseGlCode, taxableValue, 0, expenseGlEntry?.description || "Expense GL");
  }
  if (extraCharge > 0) {
    pushRow(freightGl, extraCharge, 0, "Freight / Shipping Charges");
  }
  if (cgst > 0) pushRow(cgstGl, cgst, 0, "CGST Input");
  if (sgst > 0) pushRow(sgstGl, sgst, 0, "SGST Input");
  if (igst > 0) pushRow(igstGl, igst, 0, "IGST Input");
  if (roundOff > 0) pushRow(findRoundOffGl(true, masters), roundOff, 0, "Round Off (+)");
  if (roundOff < 0) pushRow(findRoundOffGl(false, masters), 0, Math.abs(roundOff), "Round Off (-)");

  const totalDebit = round2(rows.reduce((s, r) => s + Number(r.debit || 0), 0));
  const totalCredit = round2(rows.reduce((s, r) => s + Number(r.credit || 0), 0));

  return {
    rows,
    suggestions,
    meta: {
      supplierCode,
      supplierName: matchedSupplier?.name || pdfFields?.supplier?.name || "",
      supplierGstin: matchedSupplier?.gstin || pdfFields?.supplier?.gstin || "",
      supplierMatchedInDb: Boolean(matchedSupplier),
      expenseGlCode,
      expenseGlDescription: expenseGlEntry?.description || "",
      billNo,
      billDate: billDateIso,
      reference,
      taxableValue,
      cgst,
      sgst,
      igst,
      cgstGl,
      sgstGl,
      igstGl,
      extraCharge,
      freightGl: extraCharge > 0 ? freightGl : null,
      roundOff,
      tdsPercent,
      tdsReason,
      tdsAmount,
      tdsGlCode,
      netAmount,
      totalDebit,
      totalCredit,
      balanced: Math.abs(totalDebit - totalCredit) <= 0.01,
    },
  };
}

export function buildFatranWorkbookBuffer(rows = []) {
  const aoa = [FATRAN_HEADERS];
  for (const row of rows) {
    aoa.push([
      String(row.accode || "").trim().toUpperCase(),
      row.debit != null && row.debit !== "" && Number(row.debit) > 0 ? round2(Number(row.debit)) : "",
      row.credit != null && row.credit !== "" && Number(row.credit) > 0 ? round2(Number(row.credit)) : "",
      String(row.reference || "").trim(),
      String(row.referenceNo || "").trim(),
      row.refDateSerial != null ? Number(row.refDateSerial) : String(row.refDate || "").trim(),
    ]);
  }

  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 1; r < aoa.length; r += 1) {
    const debitRef = XLSX.utils.encode_cell({ r, c: 1 });
    if (sheet[debitRef] && typeof sheet[debitRef].v === "number") sheet[debitRef].z = "0.00";
    const creditRef = XLSX.utils.encode_cell({ r, c: 2 });
    if (sheet[creditRef] && typeof sheet[creditRef].v === "number") sheet[creditRef].z = "0.00";
    const dateRef = XLSX.utils.encode_cell({ r, c: 5 });
    if (sheet[dateRef] && typeof sheet[dateRef].v === "number") sheet[dateRef].z = "d mmm yy";
  }
  sheet["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 42 }, { wch: 18 }, { wch: 12 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, "Sheet1");
  return XLSX.write(wb, { bookType: "xls", type: "buffer" });
}
