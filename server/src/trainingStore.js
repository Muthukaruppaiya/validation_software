import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultStorePath = path.join(rootDir, ".cache", "training.json");

export const FIELD_CATALOG = [
  { key: "invoice.number", label: "Invoice number", group: "Invoice", kind: "code" },
  { key: "invoice.date", label: "Invoice date", group: "Invoice", kind: "date" },
  { key: "invoice.documentType", label: "Document type", group: "Invoice", kind: "text" },
  { key: "invoice.dcNumber", label: "D.C. number", group: "Invoice", kind: "code" },
  { key: "invoice.dcDate", label: "D.C. date", group: "Invoice", kind: "date" },
  { key: "invoice.poNumber", label: "P.O. number", group: "Invoice", kind: "code" },
  { key: "invoice.poDate", label: "P.O. date", group: "Invoice", kind: "date" },
  { key: "invoice.dispatchThrough", label: "Dispatch", group: "Invoice", kind: "text" },
  { key: "invoice.destination", label: "Destination", group: "Invoice", kind: "text" },
  { key: "invoice.articleCount", label: "No. of articles", group: "Invoice", kind: "text" },
  { key: "supplier.name", label: "Supplier name", group: "Supplier", kind: "text" },
  { key: "supplier.gstin", label: "Supplier GSTIN", group: "Supplier", kind: "gstin" },
  { key: "supplier.address", label: "Supplier address", group: "Supplier", kind: "text" },
  { key: "supplier.phone", label: "Supplier phone", group: "Supplier", kind: "phone" },
  { key: "supplier.email", label: "Supplier email", group: "Supplier", kind: "email" },
  { key: "buyer.name", label: "Buyer name", group: "Buyer", kind: "text" },
  { key: "buyer.gstin", label: "Buyer GSTIN", group: "Buyer", kind: "gstin" },
  { key: "buyer.address", label: "Buyer address", group: "Buyer", kind: "text" },
  { key: "buyer.deliveryAddress", label: "Delivery address", group: "Buyer", kind: "text" },
  { key: "totals.subTotal", label: "Sub total", group: "Totals & TDS", kind: "amount" },
  { key: "totals.taxAmount", label: "Tax amount", group: "Totals & TDS", kind: "amount" },
  { key: "totals.roundOff", label: "Round off", group: "Totals & TDS", kind: "amount" },
  { key: "totals.netAmount", label: "Nett amount", group: "Totals & TDS", kind: "amount" },
  { key: "totals.amountInWords", label: "Amount in words", group: "Totals & TDS", kind: "text" },
  { key: "tds.section", label: "TDS section", group: "Totals & TDS", kind: "text" },
  { key: "tds.ratePercent", label: "TDS rate (%)", group: "Totals & TDS", kind: "amount" },
  { key: "tds.amount", label: "TDS amount", group: "Totals & TDS", kind: "amount" },
  { key: "bank.name", label: "Bank name", group: "Bank", kind: "text" },
  { key: "bank.accountNumber", label: "Account number", group: "Bank", kind: "code" },
  { key: "bank.ifsc", label: "IFSC", group: "Bank", kind: "ifsc" },
  { key: "bank.branch", label: "Branch", group: "Bank", kind: "text" },
];

const VALID_FIELD_KEYS = new Set(FIELD_CATALOG.map((item) => item.key));

export function emptyTrainingStore() {
  return {
    version: 1,
    samplesTrained: 0,
    labelRules: [],
    anchorRules: [],
    supplierProfiles: {},
    tokenCorrections: [],
  };
}

export function loadTraining(storePath = defaultStorePath) {
  try {
    if (!fs.existsSync(storePath)) return emptyTrainingStore();
    const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
    return {
      ...emptyTrainingStore(),
      ...parsed,
      labelRules: Array.isArray(parsed.labelRules) ? parsed.labelRules : [],
      anchorRules: Array.isArray(parsed.anchorRules) ? parsed.anchorRules : [],
      supplierProfiles: parsed.supplierProfiles && typeof parsed.supplierProfiles === "object" ? parsed.supplierProfiles : {},
      tokenCorrections: Array.isArray(parsed.tokenCorrections) ? parsed.tokenCorrections : [],
    };
  } catch {
    return emptyTrainingStore();
  }
}

export function saveTraining(store, storePath = defaultStorePath) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
  return store;
}

export function resetTraining(storePath = defaultStorePath) {
  const empty = emptyTrainingStore();
  saveTraining(empty, storePath);
  return empty;
}

export function deleteTrainingRule(ruleId, storePath = defaultStorePath) {
  const store = loadTraining(storePath);
  store.labelRules = store.labelRules.filter((item) => item.id !== ruleId);
  store.anchorRules = store.anchorRules.filter((item) => item.id !== ruleId);
  store.tokenCorrections = store.tokenCorrections.filter((item) => item.id !== ruleId);
  if (ruleId.startsWith("supplier:")) {
    const gstin = ruleId.slice("supplier:".length);
    delete store.supplierProfiles[gstin];
  }
  return saveTraining(store, storePath);
}

function normalizeLabel(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9.#/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitLines(rawText) {
  return String(rawText || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function findLabelContext(rawText, searchValue) {
  const target = String(searchValue || "").trim();
  if (!target) return null;
  const lines = splitLines(rawText);
  const lowerTarget = target.toLowerCase();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const pos = line.toLowerCase().indexOf(lowerTarget);
    if (pos < 0) continue;

    const before = line.slice(0, pos).replace(/[:\-|.\s]+$/, "").trim();
    if (before.length >= 2 && before.length <= 40 && /[A-Za-z]/.test(before)) {
      const segments = before.split(/\s{2,}|\|/);
      const label = normalizeLabel(segments[segments.length - 1]);
      if (label.length >= 2 && label.length <= 36) {
        return { label, layout: "inline", prevLine: lines[index - 1] || null };
      }
    }

    if (pos < 12 && index > 0) {
      const prev = lines[index - 1];
      const prevLabel = normalizeLabel(prev);
      if (prevLabel.length >= 2 && prevLabel.length <= 36 && /[a-z]/.test(prevLabel) && !/\d{4,}/.test(prevLabel)) {
        return { label: prevLabel, layout: "below", prevLine: prev };
      }
    }

    if (index > 0) {
      return { label: null, layout: "anchor", prevLine: lines[index - 1] };
    }
  }
  return null;
}

export function supplierProfileKey(gstin, name) {
  const cleanGstin = gstin ? String(gstin).trim().toUpperCase() : "";
  if (cleanGstin) return cleanGstin;
  const norm = String(name || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\b(ADVOCATE|CA|FCA|BSC|LLP|M\s*S)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return norm.length >= 4 ? `NAME:${norm}` : null;
}

export function learnFromMappings(storeInput, payload) {
  const store = storeInput ? { ...emptyTrainingStore(), ...storeInput } : emptyTrainingStore();
  const {
    supplierGstin = null,
    supplierName = null,
    rawText = "",
    mappings = [],
    fields = null,
  } = payload || {};

  const scopeGstin = supplierProfileKey(supplierGstin, supplierName);
  const now = new Date().toISOString();
  let learnedCount = 0;

  if (scopeGstin && fields) {
    const existing = store.supplierProfiles[scopeGstin] || {};
    const profile = {
      gstin: scopeGstin,
      name: fields.supplier?.name || supplierName || existing.name || null,
      address: fields.supplier?.address || existing.address || null,
      phone: fields.supplier?.phone || existing.phone || null,
      email: fields.supplier?.email || existing.email || null,
      bankName: fields.bank?.name || existing.bankName || null,
      accountNumber: fields.bank?.accountNumber || existing.accountNumber || null,
      ifsc: fields.bank?.ifsc || existing.ifsc || null,
      branch: fields.bank?.branch || existing.branch || null,
      updatedAt: now,
    };
    if (profile.name || profile.bankName || profile.accountNumber || profile.ifsc || profile.email) {
      store.supplierProfiles[scopeGstin] = profile;
    }
  }

  for (const mapping of mappings) {
    const fieldKey = mapping?.fieldKey;
    const value = mapping?.value == null ? "" : String(mapping.value).trim();
    const sourceValue = mapping?.sourceValue == null ? value : String(mapping.sourceValue).trim();
    const explicitLabel = normalizeLabel(mapping?.labelHint || "");
    if (!VALID_FIELD_KEYS.has(fieldKey) || !value) continue;

    if (sourceValue && sourceValue !== value && sourceValue.length <= 60 && value.length <= 60) {
      const existingCorr = store.tokenCorrections.find(
        (item) => item.from === sourceValue && item.fieldKey === fieldKey && (item.scopeGstin || null) === scopeGstin
      );
      if (existingCorr) {
        existingCorr.to = value;
        existingCorr.hits += 1;
        existingCorr.updatedAt = now;
      } else {
        store.tokenCorrections.push({
          id: `corr:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          from: sourceValue,
          to: value,
          fieldKey,
          scopeGstin,
          hits: 1,
          updatedAt: now,
        });
      }
      learnedCount += 1;
    }

    const context = findLabelContext(rawText, sourceValue) || findLabelContext(rawText, value);
    const label = explicitLabel || context?.label || null;
    const layout = context?.layout === "below" ? "below" : "inline";

    if (label && label.length >= 2) {
      const existingRule = store.labelRules.find(
        (item) => item.label === label && item.fieldKey === fieldKey && (item.scopeGstin || null) === scopeGstin && item.layout === layout
      );
      if (existingRule) {
        existingRule.sampleValue = value;
        existingRule.hits += 1;
        existingRule.updatedAt = now;
      } else {
        store.labelRules.push({
          id: `lbl:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          label,
          fieldKey,
          layout,
          scopeGstin,
          supplierName: supplierName || null,
          sampleValue: value,
          hits: 1,
          updatedAt: now,
        });
      }
      learnedCount += 1;
    } else if (scopeGstin && context?.prevLine) {
      const prevHint = normalizeLabel(context.prevLine);
      if (prevHint.length >= 3) {
        const existingAnchor = store.anchorRules.find(
          (item) => item.scopeGstin === scopeGstin && item.fieldKey === fieldKey && item.prevHint === prevHint
        );
        if (existingAnchor) {
          existingAnchor.sampleValue = value;
          existingAnchor.hits += 1;
          existingAnchor.updatedAt = now;
        } else {
          store.anchorRules.push({
            id: `anc:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            scopeGstin,
            fieldKey,
            prevHint,
            sampleValue: value,
            hits: 1,
            updatedAt: now,
          });
        }
        learnedCount += 1;
      }
    }
  }

  if (learnedCount > 0 || (scopeGstin && fields)) {
    store.samplesTrained += 1;
  }
  return store;
}

export function summarizeTraining(store) {
  const safe = store || emptyTrainingStore();
  return {
    samplesTrained: safe.samplesTrained || 0,
    labelRuleCount: safe.labelRules?.length || 0,
    anchorRuleCount: safe.anchorRules?.length || 0,
    supplierProfileCount: Object.keys(safe.supplierProfiles || {}).length,
    tokenCorrectionCount: safe.tokenCorrections?.length || 0,
    labelRules: safe.labelRules || [],
    anchorRules: safe.anchorRules || [],
    supplierProfiles: Object.values(safe.supplierProfiles || {}),
    tokenCorrections: safe.tokenCorrections || [],
  };
}
