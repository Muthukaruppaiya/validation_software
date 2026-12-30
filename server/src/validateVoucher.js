import { ledgerRowsToVoucher } from "./ledgerVoucher.js";
import { emptyMasterData, fiscalYearForDate, normalizeBillNo, STATE_NAMES } from "./masterData.js";
import { round2 } from "./parseInvoice.js";

function closeEnough(a, b, tolerance = 1) {
  if (a == null || b == null) return false;
  return Math.abs(Number(a) - Number(b)) <= tolerance;
}

function num(value) {
  if (value == null || value === "") return 0;
  const parsed = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? round2(parsed) : 0;
}

function normalizeVendorName(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|AND|CO|M\/S)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function namesOverlap(a, b) {
  const na = normalizeVendorName(a);
  const nb = normalizeVendorName(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const tokensA = na.split(" ").filter((t) => t.length >= 3);
  if (tokensA.length < 2) return false;
  const hits = tokensA.filter((t) => nb.includes(t)).length;
  return hits / tokensA.length >= 0.75;
}

function findPdfSupplier(masters, pdfFields) {
  const suppliers = masters.suppliers || [];
  if (!pdfFields?.supplier) return null;
  const gstin = String(pdfFields.supplier.gstin || "").trim().toUpperCase();
  if (gstin) {
    const byGstin = suppliers.find((item) => item.gstin.toUpperCase() === gstin);
    if (byGstin) return byGstin;
    const pan = gstin.length >= 12 ? gstin.slice(2, 12) : "";
    if (pan) {
      const byPan = suppliers.find((item) => item.pan && item.pan.toUpperCase() === pan);
      if (byPan) return byPan;
    }
  }
  const pdfName = normalizeVendorName(pdfFields.supplier.name);
  if (pdfName.length >= 4) {
    const exact = suppliers.find((item) => normalizeVendorName(item.name) === pdfName);
    if (exact) return exact;
    const contained = suppliers.find((item) => namesOverlap(item.name, pdfFields.supplier.name));
    if (contained) return contained;
  }
  return null;
}

function findSupplier(masters, voucher, pdfFields) {
  const suppliers = masters.suppliers || [];
  const byCode = voucher.supplierCode
    ? suppliers.find((item) => item.code.toUpperCase() === String(voucher.supplierCode).trim().toUpperCase())
    : null;
  if (byCode) return byCode;

  return findPdfSupplier(masters, pdfFields);
}

function findExpenseNature(masters, voucher) {
  const list = masters.expenseNatures || [];
  if (voucher.expenseNatureCode) {
    const byCode = list.find(
      (item) => item.code.toUpperCase() === String(voucher.expenseNatureCode).trim().toUpperCase()
    );
    if (byCode) return byCode;
  }
  if (voucher.glCode) {
    const code = String(voucher.glCode).trim().toUpperCase();
    const byNature = list.find((item) => item.glCode.toUpperCase() === code);
    if (byNature) return byNature;
    const gl = (masters.glCodes || []).find((item) => item.code.toUpperCase() === code);
    if (gl) {
      return {
        code: gl.code,
        name: gl.description,
        glCode: gl.code,
        glName: gl.description,
        sacHsnCodes: [],
        gstRates: [],
        tdsSection: null,
        tdsRate: 0,
        tdsThreshold: 0,
        itcCategory: "Eligible",
        rcmRequired: false,
      };
    }
  }
  return null;
}

function findTaxGlCode(masters, taxType, ratePercent) {
  const rules = masters.taxGlRules || [];
  const exact = rules.find((r) => r.taxType === taxType && closeEnough(r.ratePercent, ratePercent, 0.01));
  if (exact) return exact.glCode;
  const fallback = rules.find((r) => r.taxType === taxType);
  return fallback?.glCode || (taxType === "CGST" ? "GL7306" : taxType === "SGST" ? "GL7307" : "GL7308");
}

function findTdsRule(masters, voucher, supplier, expenseNature) {
  const tdsRules = masters.tdsRules || [];
  const hay = `${voucher.tdsCategory || ""} ${expenseNature?.name || ""} ${supplier?.name || ""}`.toUpperCase();
  const matched = tdsRules.find((r) => hay.includes(r.partyCategory.toUpperCase()));
  return matched || null;
}

function panEntityTdsRate(pan, section) {
  if (!pan || pan.length < 4) return null;
  const type = pan[3].toUpperCase();
  if (section === "194C") return type === "P" || type === "H" ? 1 : 2;
  if (section === "194J") return 10;
  return null;
}

function buildAccountingPreview({
  masters,
  expenseNature,
  voucher,
  supplyType,
  taxableValue,
  gstRate,
  cgst,
  sgst,
  igst,
  rcm,
  itcCategory,
  tdsSection,
  tdsAmount,
  netPayable,
}) {
  if (Array.isArray(voucher.ledgerRows) && voucher.ledgerRows.length > 0) {
    const lines = voucher.ledgerRows.map((row) => ({
      account: `${row.accode}${row.reference ? ` · ${row.reference}` : ""}`,
      dr: num(row.debit),
      cr: num(row.credit),
    }));
    const totalDr = round2(lines.reduce((sum, item) => sum + item.dr, 0));
    const totalCr = round2(lines.reduce((sum, item) => sum + item.cr, 0));
    return { lines, totalDr, totalCr, balanced: closeEnough(totalDr, totalCr, 0.01) };
  }

  const lines = [];
  const totalTax = round2(cgst + sgst + igst);
  const glLabel = expenseNature?.glName || expenseNature?.name || (voucher.glCode ? `GL ${voucher.glCode}` : "Expense");
  const isBlocked = /blocked/i.test(itcCategory || "");
  const cgstGl = findTaxGlCode(masters, "CGST", gstRate / 2);
  const sgstGl = findTaxGlCode(masters, "SGST", gstRate / 2);
  const igstGl = findTaxGlCode(masters, "IGST", gstRate);
  const tdsGl = voucher.tdsGlCode || masters.company?.tdsGlCode || "GL1955";

  if (isBlocked) {
    lines.push({ account: `${glLabel} (incl. blocked GST)`, dr: round2(taxableValue + totalTax), cr: 0 });
  } else {
    lines.push({ account: glLabel, dr: round2(taxableValue), cr: 0 });
    if (totalTax > 0) {
      if (supplyType === "Intra-state") {
        const suffix = rcm ? " – RCM" : "";
        lines.push({
          account: `Input CGST (${cgstGl})${suffix} / Input SGST (${sgstGl})${suffix}`,
          dr: totalTax,
          cr: 0,
          detail: `${cgst.toLocaleString("en-IN")} / ${sgst.toLocaleString("en-IN")}`,
        });
      } else {
        lines.push({
          account: rcm ? `Input IGST (${igstGl}) – RCM` : `Input IGST (${igstGl})`,
          dr: totalTax,
          cr: 0,
        });
      }
    }
  }

  lines.push({ account: `${voucher.supplierCode || "Vendor"} (net of TDS)`, dr: 0, cr: round2(netPayable) });
  if (tdsAmount > 0) {
    lines.push({ account: `TDS payable (${tdsGl}${tdsSection ? ` · ${tdsSection}` : ""})`, dr: 0, cr: round2(tdsAmount) });
  }
  if (rcm && totalTax > 0 && !isBlocked) {
    if (supplyType === "Intra-state") {
      lines.push({
        account: `RCM liability CGST (${cgstGl}) / SGST (${sgstGl})`,
        dr: 0,
        cr: totalTax,
        detail: `${cgst.toLocaleString("en-IN")} / ${sgst.toLocaleString("en-IN")}`,
      });
    } else {
      lines.push({ account: `RCM liability IGST (${igstGl})`, dr: 0, cr: totalTax });
    }
  }

  const totalDr = round2(lines.reduce((sum, item) => sum + item.dr, 0));
  const totalCr = round2(lines.reduce((sum, item) => sum + item.cr, 0));
  return { lines, totalDr, totalCr, balanced: closeEnough(totalDr, totalCr, 0.01) };
}

export function validateVoucher(voucherInput = {}, pdfFields = null, masterInput = null) {
  const masters = masterInput || emptyMasterData();
  const voucher =
    Array.isArray(voucherInput?.ledgerRows) && voucherInput.ledgerRows.length > 0 && !voucherInput.ledgerSummary
      ? ledgerRowsToVoucher(voucherInput.ledgerRows, masters, voucherInput)
      : voucherInput || {};

  const findings = [];
  const comparisons = [];

  const addFinding = (tag, title, level, status, message) => {
    findings.push({ tag, title, level, status, message });
  };
  const addComparison = (field, apiValue, pdfValue, expectedValue, status, note = "") => {
    comparisons.push({ field, apiValue, pdfValue, expectedValue, status, note });
  };

  // Tag 1: Vendor Master, GSTIN status & PAN
  const supplier = findSupplier(masters, voucher, pdfFields);
  const pdfSupplierGstin = pdfFields?.supplier?.gstin || null;
  if (!supplier) {
    const pdfSupName = pdfFields?.supplier?.name || "";
    addFinding(
      1,
      "Vendor master",
      "HARD STOP",
      "fail",
      pdfSupName || pdfSupplierGstin
        ? `PDF Supplier "${pdfSupName || "Unknown"}" (${pdfSupplierGstin || "No GSTIN"}) not found in PostgreSQL Vendor Master.`
        : "Supplier must exist in the PostgreSQL Vendor Master list."
    );
    addComparison(
      "Supplier / GSTIN",
      voucher.supplierCode || "—",
      pdfSupName ? `${pdfSupName} (${pdfSupplierGstin || "No GSTIN"})` : pdfSupplierGstin || "—",
      "Master vendor",
      "fail"
    );
  } else {
    const gstinValidFormat = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(supplier.gstin || "");
    const panValid = /^[A-Z]{5}\d{4}[A-Z]$/.test(supplier.pan || "") && supplier.gstin.slice(2, 12) === supplier.pan;
    const active = (supplier.gstinStatus || "Active") === "Active";
    const legalUnregisteredOk = Boolean(supplier.vendorCategory && !supplier.gstin && !pdfSupplierGstin);
    if (!active) {
      addFinding(1, "Vendor master", "HARD STOP", "fail", `Vendor ${supplier.name} GSTIN (${supplier.gstin}) is ${supplier.gstinStatus}. Blocked.`);
    } else if (legalUnregisteredOk) {
      addFinding(1, "Vendor master", "HARD STOP", "pass", `${supplier.name} (${supplier.code}) · ${supplier.vendorCategory} · Unregistered GSTIN.`);
    } else if (!gstinValidFormat || !panValid) {
      addFinding(1, "Vendor master", "HARD STOP", "fail", `Vendor ${supplier.name} (${supplier.code}) has an invalid GSTIN/PAN in master (${supplier.gstin || "missing"}).`);
    } else if (pdfSupplierGstin && pdfSupplierGstin !== supplier.gstin) {
      addFinding(1, "Vendor master", "HARD STOP", "fail", `PDF Supplier GSTIN (${pdfSupplierGstin}) does not match Master/API GSTIN (${supplier.gstin}).`);
    } else {
      addFinding(1, "Vendor master", "HARD STOP", "pass", `${supplier.name} (${supplier.code}) · ${supplier.gstin} · Active · PAN ${supplier.pan}.`);
    }
    addComparison(
      "Supplier GSTIN",
      `${supplier.code} (${supplier.gstin || "Unregistered"})`,
      pdfSupplierGstin || "Not read",
      supplier.gstin || "Unregistered (Legal / 194J)",
      !active || (!legalUnregisteredOk && (!gstinValidFormat || !panValid)) || (pdfSupplierGstin && pdfSupplierGstin !== supplier.gstin)
        ? "fail"
        : "pass"
    );
  }

  // Tag 2: Duplicate Bill Check & API vs PDF Bill No / Date
  const normApiBill = normalizeBillNo(voucher.billNo);
  const normPdfBill = normalizeBillNo(pdfFields?.invoice?.number);
  const fy = fiscalYearForDate(voucher.billDate);
  const taxableValue = num(voucher.taxableValue);
  const postedBills = masters.postedBills || [];

  const exactDup = supplier && normApiBill
    ? postedBills.find(
        (bill) =>
          bill.voucherNo !== voucher.voucherNo &&
          bill.supplierCode === supplier.code &&
          normalizeBillNo(bill.billNo) === normApiBill &&
          (!fy || bill.fy === fy)
      )
    : null;
  const nearDup = supplier && !exactDup
    ? postedBills.find(
        (bill) =>
          bill.voucherNo !== voucher.voucherNo &&
          bill.supplierCode === supplier.code &&
          bill.billDate === voucher.billDate &&
          closeEnough(bill.taxableValue, taxableValue, 1)
      )
    : null;

  if (!normApiBill) {
    addFinding(2, "Bill no. & duplicate", "HARD STOP", "fail", "Bill number is missing in voucher.");
  } else if (exactDup) {
    addFinding(2, "Bill no. & duplicate", "HARD STOP", "fail", `Duplicate bill detected: ${voucher.billNo} already exists on ${exactDup.voucherNo} (${exactDup.status}).`);
  } else if (normPdfBill && normApiBill !== normPdfBill) {
    addFinding(2, "Bill no. & duplicate", "HARD STOP", "fail", `Voucher Bill No. (${voucher.billNo}) does not match PDF Invoice No. (${pdfFields.invoice.number}).`);
  } else if (pdfFields?.invoice?.dateIso && voucher.billDate && pdfFields.invoice.dateIso !== voucher.billDate) {
    addFinding(2, "Bill no. & duplicate", "HARD STOP", "fail", `Voucher Bill Date (${voucher.billDate}) does not match PDF Date (${pdfFields.invoice.dateIso}).`);
  } else if (nearDup) {
    addFinding(2, "Bill no. & duplicate", "WARNING", "warn", `Same vendor, date (${voucher.billDate}), and amount as ${nearDup.voucherNo} (${nearDup.billNo}). Reason needed.`);
  } else {
    addFinding(2, "Bill no. & duplicate", "HARD STOP", "pass", `${voucher.billNo} · ${voucher.billDate || "—"} · no duplicate.`);
  }
  addComparison(
    "Bill No. / Date",
    `${voucher.billNo || "—"} · ${voucher.billDate || "—"}`,
    `${pdfFields?.invoice?.number || "Not read"} · ${pdfFields?.invoice?.dateIso || "Not read"}`,
    voucher.billNo || "—",
    exactDup || !normApiBill || (normPdfBill && normApiBill !== normPdfBill) || (pdfFields?.invoice?.dateIso && voucher.billDate !== pdfFields.invoice.dateIso)
      ? "fail"
      : nearDup
        ? "warn"
        : "pass"
  );

  // Tag 3: IRN (e-invoice)
  const apiIrn = String(voucher.irn || "").trim().toLowerCase();
  const pdfIrn = pdfFields?.invoice?.irn ? String(pdfFields.invoice.irn).toLowerCase() : null;
  const irnValidFormat = /^[0-9a-f]{64}$/.test(apiIrn);
  const dupIrn = apiIrn
    ? postedBills.find((bill) => bill.voucherNo !== voucher.voucherNo && bill.irn && bill.irn.toLowerCase() === apiIrn)
    : null;

  if (supplier?.eInvoiceApplicable && !apiIrn) {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "fail", `IRN is mandatory for e-invoice vendor ${supplier.name}.`);
  } else if (apiIrn && !irnValidFormat) {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "fail", "IRN must be a valid 64-character hex string.");
  } else if (dupIrn) {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "fail", `Duplicate IRN rejected (already on ${dupIrn.voucherNo}).`);
  } else if (pdfIrn && apiIrn && pdfIrn !== apiIrn) {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "fail", "Voucher IRN does not match the 64-char IRN printed on the PDF.");
  } else if (apiIrn) {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "pass", "64-char IRN · unique.");
  } else {
    addFinding(3, "IRN (e-invoice)", "HARD STOP", "pass", "Not required for this vendor.");
  }
  addComparison(
    "IRN",
    apiIrn ? `${apiIrn.slice(0, 12)}… (${apiIrn.length} chars)` : "None",
    pdfIrn ? `${pdfIrn.slice(0, 12)}…` : "Not printed",
    supplier?.eInvoiceApplicable ? "64-char IRN required" : "Optional",
    (supplier?.eInvoiceApplicable && !apiIrn) || (apiIrn && (!irnValidFormat || dupIrn)) || (pdfIrn && apiIrn && pdfIrn !== apiIrn)
      ? "fail"
      : "pass"
  );

  // Tag 4: Expense Line / GL Code
  const expenseNature = findExpenseNature(masters, voucher);
  const pdfHsn = pdfFields?.lines?.[0]?.hsnSac || null;
  const pdfSubTotal = pdfFields?.totals?.subTotal ?? null;
  const gstRate = num(voucher.gstRate ?? expenseNature?.gstRates?.[0] ?? 0);
  const glUnregistered = Boolean(voucher.glCode && !expenseNature);

  if (!expenseNature && !voucher.glCode) {
    addFinding(4, "Expense line / GL", "HARD STOP", "fail", "Expense GL code (e.g. PL7543A) is missing.");
  } else {
    const glMismatch = expenseNature && voucher.glCode && String(voucher.glCode).trim().toUpperCase() !== expenseNature.glCode.toUpperCase();
    const sacOk = !expenseNature || !voucher.sacHsn || !expenseNature.sacHsnCodes.length || expenseNature.sacHsnCodes.some((code) => String(voucher.sacHsn).startsWith(code) || code.startsWith(String(voucher.sacHsn)));
    const pdfValMismatch = pdfSubTotal != null && !closeEnough(taxableValue, pdfSubTotal, 1);
    const pdfHsnMismatch = pdfHsn && voucher.sacHsn && !String(pdfHsn).startsWith(String(voucher.sacHsn)) && !String(voucher.sacHsn).startsWith(String(pdfHsn));
    const rateUnexpected = expenseNature && expenseNature.gstRates.length && !expenseNature.gstRates.includes(gstRate);

    if (glMismatch) {
      addFinding(4, "Expense line / GL", "HARD STOP", "fail", `Entered GL ${voucher.glCode} does not match ${expenseNature.name} (${expenseNature.glCode}).`);
    } else if (pdfValMismatch) {
      addFinding(4, "Expense line / GL", "HARD STOP", "fail", `Voucher Taxable value (₹${taxableValue}) does not match PDF Sub total (₹${pdfSubTotal}).`);
    } else if (glUnregistered) {
      addFinding(4, "Expense line / GL", "WARNING", "warn", `GL ${voucher.glCode} (₹${taxableValue}) matches PDF amount, but is not yet registered in Expense GL Master.`);
    } else if (!sacOk || pdfHsnMismatch || rateUnexpected) {
      const reasons = [];
      if (!sacOk) reasons.push(`SAC ${voucher.sacHsn} differs from expected ${expenseNature.sacHsnCodes.join("/")}`);
      if (pdfHsnMismatch) reasons.push(`PDF HSN/SAC (${pdfHsn}) differs from voucher (${voucher.sacHsn})`);
      if (rateUnexpected) reasons.push(`GST rate ${gstRate}% unusual for ${expenseNature.name}`);
      addFinding(4, "Expense line / GL", "WARNING", "warn", `${reasons.join("; ")}. Reason needed.`);
    } else {
      addFinding(
        4,
        "Expense line / GL",
        "AUTO-LOCKED",
        "pass",
        `${expenseNature.name} → GL ${expenseNature.glCode} · ₹${taxableValue} · ${gstRate}% GST.`
      );
    }
  }
  addComparison(
    "GL / Taxable / HSN",
    `${voucher.glCode || "—"} · ₹${taxableValue}${voucher.sacHsn ? ` · ${voucher.sacHsn}` : ""}`,
    `₹${pdfSubTotal ?? "Not read"} · HSN ${pdfHsn || "Not read"}`,
    expenseNature ? `GL ${expenseNature.glCode}` : voucher.glCode || "GL Code",
    (!expenseNature && !voucher.glCode) || (expenseNature && voucher.glCode && voucher.glCode.toUpperCase() !== expenseNature.glCode.toUpperCase()) || (pdfSubTotal != null && !closeEnough(taxableValue, pdfSubTotal, 1))
      ? "fail"
      : glUnregistered
        ? "warn"
        : "pass"
  );

  // Tag 5: Supply Type & Tax GL Codes (GL7306 / GL7307 / GL7308)
  const buyerState = pdfFields?.buyer?.stateCode || masters.company.stateCode;
  const posState = String(voucher.placeOfSupply || buyerState || masters.company.stateCode).slice(0, 2);
  const supplierState = supplier?.stateCode || pdfFields?.supplier?.stateCode || null;
  const supplyType = supplierState && posState && supplierState === posState ? "Intra-state" : "Inter-state";

  const enteredCgst = num(voucher.cgst);
  const enteredSgst = num(voucher.sgst);
  const enteredIgst = num(voucher.igst);
  const cgstGl = findTaxGlCode(masters, "CGST", gstRate / 2);
  const sgstGl = findTaxGlCode(masters, "SGST", gstRate / 2);
  const igstGl = findTaxGlCode(masters, "IGST", gstRate);

  if (supplyType === "Intra-state" && enteredIgst > 0) {
    addFinding(5, "Supply type", "AUTO-LOCKED", "fail", `Intra-state (${STATE_NAMES[supplierState] || supplierState} → ${STATE_NAMES[posState] || posState}) allows CGST (${cgstGl}) + SGST (${sgstGl}) only. IGST (${igstGl}) not allowed.`);
  } else if (supplyType === "Inter-state" && (enteredCgst > 0 || enteredSgst > 0)) {
    addFinding(5, "Supply type", "AUTO-LOCKED", "fail", `Inter-state (${supplierState} → ${posState}) allows IGST (${igstGl}) only. CGST/SGST not allowed.`);
  } else {
    addFinding(5, "Supply type", "AUTO-LOCKED", "pass", `${supplyType} → ${supplyType === "Intra-state" ? `CGST (${cgstGl}) + SGST (${sgstGl})` : `IGST (${igstGl})`}`);
  }

  // Tag 6: Tax Calculation Accuracy (HARD STOP > ₹1)
  const expectedCgst = supplyType === "Intra-state" ? round2((taxableValue * (gstRate / 2)) / 100) : 0;
  const expectedSgst = expectedCgst;
  const expectedIgst = supplyType === "Inter-state" ? round2((taxableValue * gstRate) / 100) : 0;
  const expectedTaxTotal = round2(expectedCgst + expectedSgst + expectedIgst);
  const enteredTaxTotal = round2(enteredCgst + enteredSgst + enteredIgst);
  const pdfTaxTotal = pdfFields?.totals?.taxAmount ?? null;
  const isRcm = expenseNature ? Boolean(expenseNature.rcmRequired) : Boolean(voucher.rcm);

  const taxCalcOk =
    closeEnough(enteredCgst, expectedCgst, 1) &&
    closeEnough(enteredSgst, expectedSgst, 1) &&
    closeEnough(enteredIgst, expectedIgst, 1) &&
    (supplyType !== "Intra-state" || closeEnough(enteredCgst, enteredSgst, 0.01));
  const pdfTaxMismatch = pdfTaxTotal != null && !(isRcm && pdfTaxTotal === 0) && !closeEnough(enteredTaxTotal, pdfTaxTotal, 1);

  if (!taxCalcOk) {
    addFinding(6, "Tax calculation", "HARD STOP", "fail", `Entered tax (CGST ${enteredCgst}, SGST ${enteredSgst}, IGST ${enteredIgst}) differs from expected (${expectedCgst}, ${expectedSgst}, ${expectedIgst}) by > ₹1.`);
  } else if (pdfTaxMismatch) {
    addFinding(6, "Tax calculation", "HARD STOP", "fail", `Voucher tax total (₹${enteredTaxTotal}) does not match PDF Tax amount (₹${pdfTaxTotal}).`);
  } else {
    addFinding(6, "Tax calculation", "HARD STOP", "pass", `CGST ₹${enteredCgst} (${cgstGl}) · SGST ₹${enteredSgst} (${sgstGl}) · IGST ₹${enteredIgst} (${igstGl}) matches ${gstRate}%.`);
  }
  addComparison(
    "GST Total",
    `₹${enteredTaxTotal} (C:${enteredCgst} S:${enteredSgst} I:${enteredIgst})`,
    pdfTaxTotal != null ? `₹${pdfTaxTotal}` : "Not read",
    `₹${expectedTaxTotal} (${supplyType})`,
    !taxCalcOk || pdfTaxMismatch ? "fail" : "pass"
  );

  // Tag 7: ITC Category & GSTR-2B
  const expectedItcCategory = expenseNature?.itcCategory || "Eligible";
  const apiItc = voucher.itcCategory || expectedItcCategory;
  const in2b = supplier
    ? (masters.gstr2bBills || []).some(
        (b) => b.supplierGstin === supplier.gstin && normalizeBillNo(b.billNo) === normApiBill && b.matched
      )
    : false;

  if (apiItc !== expectedItcCategory) {
    addFinding(7, "ITC category", "AUTO-LOCKED", "fail", `ITC category "${apiItc}" violates rule for ${expenseNature?.name || "GL"} (${expectedItcCategory}).`);
  } else if (expectedItcCategory === "RCM") {
    addFinding(7, "ITC category", "WARNING", "warn", "RCM – claim ITC after cash payment of RCM liability. GSTR-2B: pending.");
  } else if (!in2b) {
    addFinding(7, "ITC category", "WARNING", "warn", `${expectedItcCategory} · GSTR-2B: pending — ITC held until matched in GSTR-2B.`);
  } else {
    addFinding(7, "ITC category", "AUTO-LOCKED", "pass", `${expectedItcCategory} · GSTR-2B matched ✓`);
  }

  // Tag 8: RCM Flag
  const expectedRcm = expenseNature ? Boolean(expenseNature.rcmRequired) : Boolean(voucher.rcm);
  const apiRcm = Boolean(voucher.rcm);
  const pdfRcm = pdfFields?.invoice?.rcm ?? null;

  if (expenseNature && apiRcm !== expectedRcm) {
    addFinding(8, "RCM flag", "AUTO-LOCKED", "fail", `RCM must be ${expectedRcm ? "Yes (locked)" : "No (locked)"} for ${expenseNature.name}.`);
  } else if (pdfRcm === true && !apiRcm) {
    addFinding(8, "RCM flag", "HARD STOP", "fail", "Invoice PDF specifies Reverse Charge = Yes, but voucher RCM is No.");
  } else {
    addFinding(8, "RCM flag", "AUTO-LOCKED", "pass", apiRcm ? "Yes (locked) · pay vendor base only." : "No (forward charge).");
  }

  // Tag 9: TDS Validation (PERCENTAGE rules + GL1955 + PAN 194C 1% vs 2%)
  const matchedTdsRule = findTdsRule(masters, voucher, supplier, expenseNature);
  const apiTdsSection = String(voucher.tdsSection || "").trim() || null;
  const apiTdsRate = num(voucher.tdsRate);
  const apiTdsAmount = num(voucher.tdsAmount);
  const configuredTdsGl = String(masters.company?.tdsGlCode || "GL1955").toUpperCase();
  const voucherTdsGl = voucher.tdsGlCode ? String(voucher.tdsGlCode).toUpperCase() : configuredTdsGl;

  let expectedTdsSection = supplier?.tdsExempt
    ? null
    : matchedTdsRule?.tdsSection || supplier?.defaultTdsSection || expenseNature?.tdsSection || apiTdsSection;
  let expectedTdsRate = supplier?.tdsExempt
    ? 0
    : supplier?.lowerTdsRate != null
      ? supplier.lowerTdsRate
      : supplier?.defaultTdsRate > 0
        ? supplier.defaultTdsRate
        : matchedTdsRule
          ? matchedTdsRule.tdsRatePercent
          : expenseNature && expenseNature.tdsRate > 0
            ? expenseNature.tdsRate
            : apiTdsAmount > 0
              ? (panEntityTdsRate(supplier?.pan, expectedTdsSection || "194C") ?? apiTdsRate)
              : 0;

  if (!expectedTdsSection && expectedTdsRate > 0) {
    expectedTdsSection = expectedTdsRate === 10 ? "194J" : "194C";
  }

  const thresholdMet = !expenseNature?.tdsThreshold || taxableValue >= expenseNature.tdsThreshold;
  const expectedTdsAmount = expectedTdsRate > 0 && thresholdMet ? round2((taxableValue * expectedTdsRate) / 100) : 0;
  const ledgerTdsPairOk = !voucher.ledgerSummary || closeEnough(voucher.ledgerSummary.vendorTdsDebit, voucher.ledgerSummary.tdsCredit, 0.01);
  const ledgerTdsGlOk = !voucher.ledgerSummary?.tdsGlCode || voucher.ledgerSummary.tdsGlCode === configuredTdsGl;
  const pdfTdsAmount = pdfFields?.tds?.amount ?? null;

  const tdsMismatch =
    (expectedTdsAmount > 0 &&
      ((expectedTdsSection && apiTdsSection && apiTdsSection !== expectedTdsSection) ||
        !closeEnough(apiTdsRate, expectedTdsRate, 0.1) ||
        !closeEnough(apiTdsAmount, expectedTdsAmount, 1))) ||
    (expectedTdsAmount === 0 && apiTdsAmount > 0);

  if (apiTdsAmount < 0) {
    addFinding(9, "TDS (always credit)", "AUTO-LOCKED", "fail", "TDS must always be a credit, never a debit.");
  } else if (!ledgerTdsPairOk) {
    addFinding(9, "TDS (always credit)", "HARD STOP", "fail", `Vendor TDS debit (₹${voucher.ledgerSummary.vendorTdsDebit}) does not equal TDS GL credit (₹${voucher.ledgerSummary.tdsCredit}).`);
  } else if (!ledgerTdsGlOk) {
    addFinding(9, "TDS (always credit)", "HARD STOP", "fail", `TDS credited to ${voucher.ledgerSummary.tdsGlCode} instead of TDS Payable GL ${configuredTdsGl}.`);
  } else if (tdsMismatch) {
    addFinding(
      9,
      "TDS (always credit)",
      "HARD STOP",
      "fail",
      `TDS mismatch: entered ${apiTdsSection || "None"} ${apiTdsRate}% (₹${apiTdsAmount}), expected ${expectedTdsSection || "None"} ${expectedTdsRate}% (₹${expectedTdsAmount}).`
    );
  } else {
    addFinding(
      9,
      "TDS (always credit)",
      "AUTO-LOCKED",
      "pass",
      expectedTdsAmount > 0
        ? `${expectedTdsSection || "TDS"} · ${expectedTdsRate}% · ₹${expectedTdsAmount} (${voucherTdsGl})`
        : "No TDS deducted."
    );
  }

  const netPayable = expectedRcm
    ? round2(taxableValue - expectedTdsAmount)
    : round2(taxableValue + expectedTaxTotal - expectedTdsAmount);

  addComparison(
    "TDS / Net Payable",
    `${apiTdsSection || "TDS"} ${apiTdsRate}% ₹${apiTdsAmount} (${voucherTdsGl})`,
    pdfTdsAmount != null ? `₹${pdfTdsAmount}` : "Not on bill",
    `${expectedTdsSection || "None"} ${expectedTdsRate}% ₹${expectedTdsAmount} · Net ₹${netPayable}`,
    tdsMismatch || apiTdsAmount < 0 || !ledgerTdsPairOk || !ledgerTdsGlOk ? "fail" : "pass"
  );

  // Check Vendor Gross Credit against PDF Nett Amount when ledger rows are present
  if (voucher.ledgerSummary?.vendorGrossCredit > 0) {
    const grossExpected = expectedRcm ? taxableValue : round2(taxableValue + expectedTaxTotal);
    const pdfNet = pdfFields?.totals?.netAmount ?? null;
    addComparison(
      "Vendor Gross Credit",
      `₹${voucher.ledgerSummary.vendorGrossCredit}`,
      pdfNet != null ? `₹${pdfNet}` : "Not read",
      `₹${grossExpected}`,
      !closeEnough(voucher.ledgerSummary.vendorGrossCredit, grossExpected, 1) || (pdfNet != null && !closeEnough(voucher.ledgerSummary.vendorGrossCredit, pdfNet, 1))
        ? "fail"
        : "pass"
    );
  }

  // Tag 10: Period check & Accounting Preview
  const postingPeriod = String(voucher.postingDate || "").slice(0, 7);
  const periodOpen = postingPeriod && (masters.company.openPeriods || []).includes(postingPeriod);
  const accounting = buildAccountingPreview({
    masters,
    expenseNature,
    voucher,
    supplyType,
    taxableValue,
    gstRate,
    cgst: expectedCgst,
    sgst: expectedSgst,
    igst: expectedIgst,
    rcm: expectedRcm,
    itcCategory: expectedItcCategory,
    tdsSection: expectedTdsSection,
    tdsAmount: expectedTdsAmount,
    netPayable,
  });

  if (!periodOpen) {
    addFinding(10, "Accounting & period", "HARD STOP", "fail", `Posting period (${postingPeriod || "missing"}) is closed or invalid.`);
  } else if (!accounting.balanced) {
    addFinding(10, "Accounting & period", "HARD STOP", "fail", `Accounting entry does not balance (Dr ${accounting.totalDr} vs Cr ${accounting.totalCr}).`);
  } else {
    addFinding(10, "Accounting & period", "HARD STOP", "pass", `Period ${postingPeriod} open · Dr = Cr (₹${accounting.totalDr.toLocaleString("en-IN")}).`);
  }

  const hardStops = findings.filter((item) => item.status === "fail");
  const warnings = findings.filter((item) => item.status === "warn");

  const excelSupplier = voucher.supplierCode
    ? (masters.suppliers || []).find((s) => s.code.toUpperCase() === String(voucher.supplierCode).trim().toUpperCase())
    : null;
  const pdfSupplierMatch = findPdfSupplier(masters, pdfFields);
  const pdfRawName = pdfFields?.supplier?.name || null;
  const pdfRawGstin = pdfFields?.supplier?.gstin || null;

  let vendorMismatch = false;
  let vendorMismatchReason = "";
  if (pdfFields && voucher.supplierCode) {
    if (!excelSupplier) {
      vendorMismatch = true;
      vendorMismatchReason = `Excel CL code "${voucher.supplierCode}" was not found in the PostgreSQL supplier master.`;
    } else if (pdfSupplierMatch && excelSupplier.code !== pdfSupplierMatch.code) {
      vendorMismatch = true;
      vendorMismatchReason = `Excel vendor (${excelSupplier.code} · ${excelSupplier.name}) does not match PDF vendor (${pdfSupplierMatch.code} · ${pdfSupplierMatch.name}).`;
    } else if (pdfRawGstin && excelSupplier.gstin && pdfRawGstin.toUpperCase() !== excelSupplier.gstin.toUpperCase()) {
      vendorMismatch = true;
      vendorMismatchReason = `Excel vendor GSTIN (${excelSupplier.gstin}) does not match PDF GSTIN (${pdfRawGstin}).`;
    } else if (!pdfSupplierMatch && pdfRawName && !namesOverlap(excelSupplier.name, pdfRawName)) {
      vendorMismatch = true;
      vendorMismatchReason = `Excel vendor name (${excelSupplier.name}) does not match PDF supplier name (${pdfRawName}).`;
    }
  }

  return {
    vendorCheck: {
      mismatch: vendorMismatch,
      reason: vendorMismatchReason,
      excel: {
        code: voucher.supplierCode || "",
        name: excelSupplier?.name || "Not found in PostgreSQL",
        gstin: excelSupplier?.gstin || voucher.supplierGstin || "—",
      },
      pdf: {
        name: pdfRawName || "Not read",
        gstin: pdfRawGstin || "Not read",
        matchedCode: pdfSupplierMatch?.code || null,
        matchedName: pdfSupplierMatch?.name || null,
      },
    },
    summary: {
      hardStopCount: hardStops.length,
      warningCount: warnings.length,
      passedCount: findings.filter((item) => item.status === "pass").length,
      canSaveDraft: hardStops.length === 0,
      canSubmit: hardStops.length === 0,
      requiresWarningReason: warnings.length > 0,
      glUnregistered,
    },
    computed: {
      supplier: supplier || null,
      expenseNature: expenseNature || null,
      supplyType,
      cgstGl,
      sgstGl,
      igstGl,
      tdsGl: voucherTdsGl,
      expectedCgst,
      expectedSgst,
      expectedIgst,
      expectedTaxTotal,
      expectedItcCategory,
      expectedRcm,
      expectedTdsSection,
      expectedTdsRate,
      expectedTdsAmount,
      netPayable,
      gstr2bMatched: in2b,
    },
    findings,
    comparisons,
    accounting,
  };
}
