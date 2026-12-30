import { parseInvoice } from "./parseInvoice.js";

function failedIds(fields) {
  return new Set(fields.checks.filter((check) => check.status === "fail").map((check) => check.id));
}

function lineAmounts(fields) {
  return fields.lines.map((line) => line.amount).filter((amount) => amount != null);
}

function hasAmount(amounts, value) {
  return amounts.some((amount) => Math.abs(amount - value) <= 1);
}

function keepsTheRead(current, next) {
  if (current.invoice.number && next.invoice.number !== current.invoice.number) return false;
  if (current.invoice.date && next.invoice.date !== current.invoice.date) return false;
  if (current.supplier.gstin && next.supplier.gstin !== current.supplier.gstin) return false;
  if (current.buyer.gstin && next.buyer.gstin !== current.buyer.gstin) return false;

  const nextAmounts = lineAmounts(next);
  for (const amount of lineAmounts(current)) {
    if (!hasAmount(nextAmounts, amount)) return false;
  }

  const before = failedIds(current);
  const after = failedIds(next);
  for (const id of after) {
    if (!before.has(id)) return false;
  }
  return after.size < before.size;
}

export function textFromWords(words) {
  const usable = (words || []).filter((word) => word?.text && Number.isFinite(word.x0) && Number.isFinite(word.y0));
  if (usable.length < 2) return "";

  const sorted = [...usable].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows = [];
  for (const word of sorted) {
    const bottom = Number.isFinite(word.y1) ? word.y1 : word.y0 + 12;
    const mid = (word.y0 + bottom) / 2;
    const row = rows.find((entry) => mid >= entry.top && mid <= entry.bottom);
    if (row) {
      row.words.push(word);
      row.top = Math.min(row.top, word.y0);
      row.bottom = Math.max(row.bottom, bottom);
    } else {
      rows.push({ top: word.y0, bottom, words: [word] });
    }
  }

  return rows
    .map((row) => {
      const items = [...row.words].sort((a, b) => a.x0 - b.x0);
      let text = "";
      let end = 0;
      for (const word of items) {
        const right = Number.isFinite(word.x1) ? word.x1 : word.x0 + word.text.length * 8;
        if (text) {
          const gap = word.x0 - end;
          const charWidth = Math.max(4, (right - word.x0) / Math.max(1, word.text.length));
          text += gap > charWidth * 1.6 ? "  " : " ";
        }
        text += word.text;
        end = Math.max(end, right);
      }
      return text.trim();
    })
    .filter(Boolean)
    .join("\n");
}

export function chooseRead(current, candidates) {
  let best = current;
  let bestFields = parseInvoice(current?.text || "");
  for (const candidate of candidates || []) {
    if (!candidate?.text || candidate.text === best.text) continue;
    const fields = parseInvoice(candidate.text);
    if (!keepsTheRead(bestFields, fields)) continue;
    best = candidate;
    bestFields = fields;
  }
  return best;
}
