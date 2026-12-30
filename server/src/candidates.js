const DATE_RE = /\b(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}[\/\-. ][A-Za-z]{3,9}[\/\-. ]\d{2,4})\b/g;
const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]\b/gi;
const IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/gi;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const MONEY_RE = /\b\d{1,3}(?:,\d{2,3})*\.\d{2}\b|\b\d+\.\d{2}\b/g;
const CODE_RE = /\b(?=[A-Z0-9/-]*\d)[A-Z0-9][A-Z0-9/-]{2,22}\b/gi;

function matchedValuesMap(fields) {
  const map = new Map();
  if (!fields) return map;
  const entries = [
    ["invoice.number", fields.invoice?.number],
    ["invoice.date", fields.invoice?.date],
    ["invoice.documentType", fields.invoice?.documentType],
    ["invoice.dcNumber", fields.invoice?.dcNumber],
    ["invoice.dcDate", fields.invoice?.dcDate],
    ["invoice.poNumber", fields.invoice?.poNumber],
    ["invoice.poDate", fields.invoice?.poDate],
    ["invoice.dispatchThrough", fields.invoice?.dispatchThrough],
    ["invoice.destination", fields.invoice?.destination],
    ["invoice.articleCount", fields.invoice?.articleCount],
    ["supplier.name", fields.supplier?.name],
    ["supplier.gstin", fields.supplier?.gstin],
    ["supplier.address", fields.supplier?.address],
    ["supplier.phone", fields.supplier?.phone],
    ["supplier.email", fields.supplier?.email],
    ["buyer.name", fields.buyer?.name],
    ["buyer.gstin", fields.buyer?.gstin],
    ["buyer.address", fields.buyer?.address],
    ["buyer.deliveryAddress", fields.buyer?.deliveryAddress],
    ["totals.subTotal", fields.totals?.subTotal],
    ["totals.taxAmount", fields.totals?.taxAmount],
    ["totals.roundOff", fields.totals?.roundOff],
    ["totals.netAmount", fields.totals?.netAmount],
    ["totals.amountInWords", fields.totals?.amountInWords],
    ["tds.section", fields.tds?.section],
    ["tds.ratePercent", fields.tds?.ratePercent],
    ["tds.amount", fields.tds?.amount],
    ["bank.name", fields.bank?.name],
    ["bank.accountNumber", fields.bank?.accountNumber],
    ["bank.ifsc", fields.bank?.ifsc],
    ["bank.branch", fields.bank?.branch],
  ];
  for (const [key, value] of entries) {
    if (value == null || value === "") continue;
    const norm = String(value).replace(/,/g, "").trim().toLowerCase();
    if (!map.has(norm)) map.set(norm, key);
  }
  return map;
}

function classifyKind(value) {
  const v = String(value || "").trim();
  if (/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/i.test(v)) return "gstin";
  if (/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v)) return "ifsc";
  if (/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(v)) return "email";
  if (/^(?:\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}[\/\-. ][A-Za-z]{3,9}[\/\-. ]\d{2,4})$/i.test(v)) return "date";
  if (/^\d{1,3}(?:,\d{2,3})*\.\d{2}$|^\d+\.\d{2}$/.test(v)) return "amount";
  if (/^\d{9,18}$/.test(v)) return "account";
  if (/\d/.test(v) && /[A-Za-z/-]/.test(v) && v.length <= 24) return "code";
  return "text";
}

function priorityFor(candidate) {
  const weights = {
    code: 90,
    date: 85,
    gstin: 88,
    ifsc: 82,
    account: 78,
    email: 74,
    amount: 65,
    text: 50,
  };
  let score = weights[candidate.kind] || 40;
  if (candidate.labelHint) score += 20;
  if (candidate.matchedField) score -= 100;
  return score;
}

function isNoiseLine(line) {
  if (!line || line.length < 2) return true;
  if (/^-{3,}\s*page\s+\d+/i.test(line)) return true;
  if (/^page\s+\d+\s+of\s+\d+/i.test(line)) return true;
  if (/^(?:original|duplicate|triplicate)\s+for\s+/i.test(line)) return true;
  if (/^[\d\W_]+$/.test(line) && line.length < 4) return true;
  return false;
}

export function extractCandidates(rawText, fields) {
  const matchedMap = matchedValuesMap(fields);
  const hsnSet = new Set((fields?.lines || []).map((line) => String(line.hsnSac || "").trim()).filter(Boolean));
  const seen = new Map();

  const addCandidate = (rawValue, labelHint = null, lineContext = "") => {
    const value = String(rawValue || "").replace(/\s+/g, " ").trim();
    if (!value || value.length < 2 || value.length > 80) return;
    if (hsnSet.has(value)) return;
    if (/^(?:tax\s*invoice|description\s+of\s+goods|quantity|rate|amount|sgst|cgst|igst)$/i.test(value)) return;

    const norm = value.replace(/,/g, "").toLowerCase();
    const matchedField = matchedMap.get(norm) || null;
    const kind = classifyKind(value);
    const existing = seen.get(norm);
    if (existing) {
      if (!existing.labelHint && labelHint) existing.labelHint = labelHint;
      return;
    }
    seen.set(norm, {
      id: `cand-${seen.size + 1}`,
      value,
      labelHint: labelHint ? labelHint.trim() : null,
      kind,
      line: lineContext.slice(0, 120),
      matchedField,
    });
  };

  const lines = String(rawText || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim());

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (isNoiseLine(line)) continue;

    // Key : Value pairs on the line
    const kvMatch = line.match(/^([A-Za-z][A-Za-z0-9 .#/&-]{1,30}?)\s*[:\-]\s+(.{1,60})$/);
    if (kvMatch) {
      const label = kvMatch[1].trim();
      const val = kvMatch[2].trim();
      if (!/^\d+\.\d{2}/.test(label)) {
        addCandidate(val, label, line);
      }
    }

    // Typed tokens inside the line
    for (const match of line.matchAll(GSTIN_RE)) addCandidate(match[0], null, line);
    for (const match of line.matchAll(IFSC_RE)) addCandidate(match[0], "IFSC", line);
    for (const match of line.matchAll(EMAIL_RE)) addCandidate(match[0], "Email", line);
    for (const match of line.matchAll(DATE_RE)) addCandidate(match[0], null, line);
    for (const match of line.matchAll(MONEY_RE)) addCandidate(match[0], null, line);
    for (const match of line.matchAll(CODE_RE)) {
      const token = match[0];
      if (/^\d{4}$|^\d{6}$|^\d{8}$/.test(token)) continue;
      if (/\d/.test(token) && (token.includes("-") || token.includes("/") || /[A-Za-z]/.test(token) || token.length >= 9)) {
        addCandidate(token, null, line);
      }
    }

    // Short text lines (useful for Supplier/Buyer name, Bank, Branch, Destination)
    if (
      line.length >= 4 &&
      line.length <= 55 &&
      /[A-Za-z]{3,}/.test(line) &&
      !/^\d/.test(line) &&
      !/\b(?:cgst|sgst|igst|hsn|sac|description|quantity|taxable|rupees\s+only)\b/i.test(line)
    ) {
      const prev = index > 0 && !isNoiseLine(lines[index - 1]) && lines[index - 1].length <= 32 ? lines[index - 1] : null;
      addCandidate(line, prev && !/\d{4,}/.test(prev) ? prev : null, line);
    }
  }

  return [...seen.values()]
    .sort((a, b) => priorityFor(b) - priorityFor(a))
    .slice(0, 45);
}
