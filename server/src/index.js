import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkDbConnection } from "./db.js";
import { extractCandidates } from "./candidates.js";
import { extractInvoice } from "./extractInvoice.js";
import { importExcelToDb, importGlCodesToDb } from "./importExcel.js";
import { buildFatranPreview, buildFatranWorkbookBuffer } from "./fatranExport.js";
import { groupLedgerVouchers, parseLedgerText, parseLedgerWorkbook } from "./ledgerVoucher.js";
import {
  createApprovalRequestInDb,
  deleteTaxGlRuleInDb,
  deleteTdsRuleInDb,
  fiscalYearForDate,
  listApprovalRequestsFromDb,
  listStoresFromDb,
  loadMasterDataFromDb,
  recordPostedBillInDb,
  reviewApprovalRequestInDb,
  updateCompanySettingsInDb,
  upsertExpenseNatureInDb,
  upsertGlCodeInDb,
  upsertIncomingVoucherInDb,
  upsertSupplierInDb,
  upsertTaxGlRuleInDb,
  upsertTdsRuleInDb,
} from "./masterData.js";
import { revalidateFields, setFieldValue } from "./parseInvoice.js";
import {
  FIELD_CATALOG,
  deleteTrainingRule,
  learnFromMappings,
  loadTraining,
  resetTraining,
  saveTraining,
  summarizeTraining,
} from "./trainingStore.js";
import { validateVoucher } from "./validateVoucher.js";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const clientDistPath = path.join(rootDir, "..", "client", "dist");
const samplePath = path.join(rootDir, "samples", "BILL_COPY.pdf");
const port = Number(process.env.PORT || 4000);
const host = process.env.HOST || "0.0.0.0";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

const app = express();
app.use(cors());
app.use(express.json({ limit: "25mb" }));

app.get("/api/health", async (_req, res) => {
  const db = await checkDbConnection();
  res.json({ ok: true, service: "invoice-validation", dbConnected: db.connected, dbError: db.error });
});

app.get("/api/training", (_req, res) => {
  res.json({
    catalog: FIELD_CATALOG,
    training: summarizeTraining(loadTraining()),
  });
});

app.post("/api/training/learn", (req, res) => {
  const { supplierGstin, supplierName, rawText, mappings = [], fields = null } = req.body || {};
  let nextFields = fields ? structuredClone(fields) : null;
  if (nextFields && Array.isArray(mappings)) {
    for (const item of mappings) {
      if (item?.fieldKey && item.value != null) {
        setFieldValue(nextFields, item.fieldKey, item.value);
      }
    }
    nextFields = revalidateFields(nextFields);
  }
  const current = loadTraining();
  const updated = saveTraining(
    learnFromMappings(current, {
      supplierGstin: supplierGstin || nextFields?.supplier?.gstin || null,
      supplierName: supplierName || nextFields?.supplier?.name || null,
      rawText: rawText || "",
      mappings: Array.isArray(mappings) ? mappings : [],
      fields: nextFields,
    })
  );
  res.json({
    training: summarizeTraining(updated),
    fields: nextFields,
    candidates: nextFields ? extractCandidates(rawText || "", nextFields) : [],
  });
});

app.delete("/api/training", (_req, res) => {
  const empty = resetTraining();
  res.json({ training: summarizeTraining(empty) });
});

app.delete("/api/training/:id", (req, res) => {
  const updated = deleteTrainingRule(decodeURIComponent(req.params.id));
  res.json({ training: summarizeTraining(updated) });
});

app.post("/api/invoices/revalidate", (req, res) => {
  const { fields, rawText = "", mappings = [] } = req.body || {};
  if (!fields) {
    res.status(400).json({ error: "Missing fields payload." });
    return;
  }
  const nextFields = structuredClone(fields);
  if (Array.isArray(mappings)) {
    for (const item of mappings) {
      if (item?.fieldKey) {
        setFieldValue(nextFields, item.fieldKey, item.value);
      }
    }
  }
  const validated = revalidateFields(nextFields);
  res.json({
    fields: validated,
    candidates: extractCandidates(rawText, validated),
  });
});

app.get("/api/masters", async (_req, res, next) => {
  try {
    const data = await loadMasterDataFromDb();
    res.json(data);
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/import-excel", upload.single("excel"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Choose a .xls or .xlsx file to import." });
      return;
    }
    const summary = await importExcelToDb(req.file.buffer);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, summary, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/import-gl-excel", upload.single("excel"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Choose a GL/PL .xls or .xlsx file to import." });
      return;
    }
    const summary = await importGlCodesToDb(req.file.buffer);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, summary, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/fatran-preview", async (req, res, next) => {
  try {
    const { pdfFields = null, options = {} } = req.body || {};
    if (!pdfFields) {
      res.status(400).json({ error: "Extract a PDF invoice first before generating FATRAN preview." });
      return;
    }
    const masters = await loadMasterDataFromDb();
    res.json(buildFatranPreview({ pdfFields, masters, options }));
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/fatran-export", async (req, res, next) => {
  try {
    const { pdfFields = null, options = {}, rows = null } = req.body || {};
    const masters = await loadMasterDataFromDb();
    const preview = rows && Array.isArray(rows) && rows.length ? { rows, meta: options } : buildFatranPreview({ pdfFields, masters, options });
    if (!preview.rows.length) {
      res.status(400).json({ error: "No FATRAN rows to export." });
      return;
    }
    const buffer = buildFatranWorkbookBuffer(preview.rows);
    const safeBill = String(preview.meta?.billNo || preview.rows[0]?.referenceNo || "VOUCHER")
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const filename = `FATRAN_${safeBill || "VOUCHER"}.xls`;
    res.setHeader("Content-Type", "application/vnd.ms-excel");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    next(error);
  }
});

function requireManagerRole(req, res) {
  const role = String(req.body?.role || req.headers["x-user-role"] || req.query?.role || "")
    .trim()
    .toLowerCase();
  if (role !== "manager") {
    res.status(403).json({ error: "Access denied: Only Manager Role can add or edit GL codes, Supplier codes, and TDS rules." });
    return false;
  }
  return true;
}

app.post("/api/masters/expense-gl", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const body = req.body || {};
    if (!body.glCode) {
      res.status(400).json({ error: "glCode is required." });
      return;
    }
    await upsertExpenseNatureInDb(body);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/gl-code", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const body = req.body || {};
    if (!body.code || !body.description) {
      res.status(400).json({ error: "GL / PL code and description are required." });
      return;
    }
    const glCode = await upsertGlCodeInDb(body);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, glCode, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/supplier", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const {
      code,
      name,
      gstin = "",
      gstinStatus = "Active",
      eInvoiceApplicable = false,
      tdsExempt = false,
      lowerTdsRate = null,
      vendorCategory = "",
      defaultTdsSection = "",
      defaultTdsRate = null,
    } = req.body || {};
    if (!code || !name) {
      res.status(400).json({ error: "Supplier code (e.g. CLL0099) and name are required." });
      return;
    }
    const supplier = await upsertSupplierInDb({
      code,
      name,
      gstin,
      gstinStatus,
      eInvoiceApplicable,
      tdsExempt,
      lowerTdsRate,
      vendorCategory,
      defaultTdsSection,
      defaultTdsRate,
    });
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, supplier, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/tds-rule", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const { id = null, partyCategory, tdsRatePercent, tdsSection = "", glCode = "" } = req.body || {};
    if (!partyCategory || tdsRatePercent == null || tdsRatePercent === "") {
      res.status(400).json({ error: "Party category and TDS rate (%) are required." });
      return;
    }
    const tdsRule = await upsertTdsRuleInDb({ id, partyCategory, tdsRatePercent, tdsSection, glCode });
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, tdsRule, masters });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/masters/tds-rule/:id", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    await deleteTdsRuleInDb(req.params.id);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/tax-gl-rule", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const { id = null, taxType, glCode, ratePercent, category = "STANDARD" } = req.body || {};
    if (!taxType || !glCode || ratePercent == null || ratePercent === "") {
      res.status(400).json({ error: "Tax type, GL code, and rate (%) are required." });
      return;
    }
    const taxGlRule = await upsertTaxGlRuleInDb({ id, taxType, glCode, ratePercent, category });
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, taxGlRule, masters });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/masters/tax-gl-rule/:id", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    await deleteTaxGlRuleInDb(req.params.id);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/masters/company-settings", async (req, res, next) => {
  try {
    if (!requireManagerRole(req, res)) return;
    const { tdsGlCode, openPeriods } = req.body || {};
    const company = await updateCompanySettingsInDb({ tdsGlCode, openPeriods });
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, company, masters });
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/parse-ledger", upload.single("excel"), async (req, res, next) => {
  try {
    const masters = await loadMasterDataFromDb();
    const rows = req.file
      ? parseLedgerWorkbook(req.file.buffer)
      : Array.isArray(req.body?.rows)
        ? req.body.rows
        : parseLedgerText(req.body?.text || "");
    if (!rows.length) {
      res.status(400).json({ error: "No valid ACCODE / DEBIT / CREDIT rows found." });
      return;
    }
    const vouchers = groupLedgerVouchers(rows, masters, req.body?.existing || {});
    res.json({ ok: true, voucher: vouchers[0], vouchers });
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/incoming", async (req, res, next) => {
  try {
    const voucher = req.body;
    if (!voucher || !voucher.voucherNo) {
      res.status(400).json({ error: "Incoming voucher payload must include voucherNo." });
      return;
    }
    await upsertIncomingVoucherInDb(voucher);
    const masters = await loadMasterDataFromDb();
    res.json({ ok: true, incomingVouchers: masters.incomingVouchers });
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/validate", async (req, res, next) => {
  try {
    const { voucher, pdfFields = null } = req.body || {};
    if (!voucher) {
      res.status(400).json({ error: "Missing voucher payload." });
      return;
    }
    const masters = await loadMasterDataFromDb();
    res.json(validateVoucher(voucher, pdfFields, masters));
  } catch (error) {
    next(error);
  }
});

app.post("/api/vouchers/submit", async (req, res, next) => {
  try {
    const {
      voucher,
      pdfFields = null,
      action = "submit",
      overrideReason = "",
      loginType = "HO",
      storeCode = "HO",
    } = req.body || {};
    if (!voucher) {
      res.status(400).json({ error: "Missing voucher payload." });
      return;
    }
    const masters = await loadMasterDataFromDb();
    if (!masters.dbConnected) {
      res.status(503).json({ error: `PostgreSQL is not connected: ${masters.dbError}` });
      return;
    }
    const report = validateVoucher(voucher, pdfFields, masters);
    if (report.summary.hardStopCount > 0) {
      res.status(422).json({
        error: `Blocked by ${report.summary.hardStopCount} HARD STOP control(s). Cannot ${action === "draft" ? "save" : "submit"}.`,
        report,
      });
      return;
    }
    if (action === "submit" && report.summary.warningCount > 0 && !String(overrideReason || "").trim()) {
      res.status(422).json({
        error: "Please enter a warning / override reason before submitting for approval.",
        report,
      });
      return;
    }

    const statusLabel = action === "draft" ? "Draft saved" : "Submitted for approval (Checker)";
    const auditEntry = {
      voucherNo: voucher.voucherNo,
      action: statusLabel,
      overrideReason: String(overrideReason || "").trim() || null,
      timestamp: new Date().toISOString(),
    };

    if (action === "submit") {
      await recordPostedBillInDb({
        voucher,
        supplierCode: report.computed.supplier?.code || voucher.supplierCode,
        fy: fiscalYearForDate(voucher.billDate) || "2026-27",
        status: "Pending Approval",
        overrideReason: String(overrideReason || "").trim() || null,
        auditEntry,
        loginType,
        storeCode,
      });
    }

    res.json({
      ok: true,
      status: statusLabel,
      auditEntry,
      report,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/stores", async (_req, res, next) => {
  try {
    const stores = await listStoresFromDb();
    res.json({ stores });
  } catch (error) {
    next(error);
  }
});

app.get("/api/approvals", async (req, res, next) => {
  try {
    const status = String(req.query.status || "");
    const loginType = String(req.query.loginType || "HO");
    const storeCode = String(req.query.storeCode || "HO");
    const data = await listApprovalRequestsFromDb({ status, loginType, storeCode });
    res.json(data);
  } catch (error) {
    next(error);
  }
});

app.post("/api/approvals", async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!body.billNo && !(Array.isArray(body.excelRows) && body.excelRows.length)) {
      res.status(400).json({ error: "Invoice details or Excel rows are required before sending for approval." });
      return;
    }
    const request = await createApprovalRequestInDb(body);
    const { counts } = await listApprovalRequestsFromDb({
      loginType: request.loginType,
      storeCode: request.storeCode,
    });
    res.json({ ok: true, request, counts });
  } catch (error) {
    next(error);
  }
});

app.post("/api/approvals/:id/decision", async (req, res, next) => {
  try {
    const { decision, managerNote = "", loginType = "", storeCode = "" } = req.body || {};
    if (decision !== "Approved" && decision !== "Rejected") {
      res.status(400).json({ error: "Decision must be Approved or Rejected." });
      return;
    }
    const updated = await reviewApprovalRequestInDb({
      id: req.params.id,
      decision,
      managerNote,
      loginType,
      storeCode,
    });
    if (!updated) {
      res.status(404).json({ error: "Approval request not found in this login scope." });
      return;
    }
    const { counts } = await listApprovalRequestsFromDb({
      loginType: updated.loginType,
      storeCode: updated.storeCode,
    });
    res.json({ ok: true, request: updated, counts });
  } catch (error) {
    next(error);
  }
});

app.post("/api/invoices/extract", upload.single("invoice"), async (req, res, next) => {
  try {
    if (!req.file) {
      const error = new Error("Choose an invoice PDF or image.");
      error.status = 400;
      throw error;
    }
    const result = await extractInvoice(req.file.buffer, req.file.originalname, req.file.mimetype);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/invoices/sample", async (_req, res, next) => {
  try {
    if (!fs.existsSync(samplePath)) {
      const error = new Error("Sample invoice is not in server/samples/BILL_COPY.pdf.");
      error.status = 404;
      throw error;
    }
    const buffer = fs.readFileSync(samplePath);
    const result = await extractInvoice(buffer, "BILL_COPY.pdf", "application/pdf");
    res.json(result);
  } catch (error) {
    next(error);
  }
});

if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(clientDistPath, "index.html"));
  });
}

app.use((error, _req, res, _next) => {
  if (error.code === "LIMIT_FILE_SIZE") {
    res.status(400).json({ error: "Invoice file must be under 20 MB." });
    return;
  }
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: error.message || "Could not read the invoice." });
});

app.listen(port, host, async () => {
  console.log(`Invoice API  http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  const db = await checkDbConnection();
  if (db.connected) {
    const masters = await loadMasterDataFromDb();
    console.log(
      `PostgreSQL   connected (${process.env.PGHOST || "localhost"}:${process.env.PGPORT || 5432}/${process.env.PGDATABASE || "invoice_validation"}) · ${masters.suppliers.length} suppliers, ${masters.taxGlRules.length} tax GL rules, ${masters.tdsRules.length} TDS rules`
    );
  } else {
    console.warn(`PostgreSQL   NOT connected: ${db.error}`);
  }
});
