const HEADER_SPECS = [
  { key: "invoiceNumber", re: /(?:invoice|avaice|inv|bill)\s*no\.?/gi },
  { key: "invoiceNumber", re: /(?<![A-Za-z.])(?:\bno\.|\bno\b)(?=\s*(?:\|\s*)?[:\-]?\s*[A-Z0-9/-]*\d)/gi },
  { key: "invoiceNumber", re: /\binvoice[s*#]\s*(?=(?:\|\s*)?[:+.\-]?\s*[A-Z0-9/-]*\d)/gi },
  { key: "invoiceNumber", re: /(?<![A-Za-z.])#(?=\s*(?:\|\s*)?[:.]?\s*[A-Z0-9-]*\d)/gi },
  { key: "invoiceDate", re: /invoice\s*date/gi },
  { key: "invoiceDate", re: /\bdate\s*:/gi },
  { key: "invoiceDate", re: /\bdate\b(?=\s*(?:\||$))/gi },
  { key: "dated", re: /\bdated\b/gi },
  { key: "poNumber", re: /buyer'?s?\s*order\s*no\.?/gi },
  { key: "dcNumber", re: /d\.?\s*c\.?\s*no\.?/gi },
  { key: "dcDate", re: /d\.?\s*c\.?\s*date/gi },
  { key: "poNumber", re: /p\.?\s*o\.?\s*(?:no\.?|#)/gi },
  { key: "poDate", re: /p\.?\s*o\.?\s*date/gi },
  { key: "dispatchThrough", re: /d[ei]spatch\s*thro(?:ugh)?/gi },
  { key: "destination", re: /\bdestination\b/gi },
  { key: "articleCount", re: /no\.?\s*of\s*articles/gi },
];

const DATE_RE = /(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}[\/\-. ][A-Za-z]{3,9}[\/\-. ]\d{2,4})/i;

export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseAmount(raw) {
  if (raw == null) return null;
  let source = String(raw).trim();
  if (!source || source === "-" || source === "—") return null;
  source = source.replace(/₹/g, "").replace(/\brs\.?/gi, "").replace(/\s/g, "");
  source = source.replace(/[^\d,.-]/g, "");
  if (!source || source === "-" || source === "." || source === ",") return null;

  const negative = source.startsWith("-");
  source = source.replace(/-/g, "");
  const lastComma = source.lastIndexOf(",");
  const lastDot = source.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    source = lastComma > lastDot ? source.replace(/\./g, "").replace(",", ".") : source.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const parts = source.split(",");
    const tail = parts[parts.length - 1];
    source = tail.length === 2 ? `${parts.slice(0, -1).join("")}.${tail}` : source.replace(/,/g, "");
  }

  const amount = Number(source);
  if (!Number.isFinite(amount)) return null;
  return negative ? -round2(amount) : round2(amount);
}

export function repairGstin(token) {
  const compact = String(token || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (compact.length !== 15) return null;

  const chars = compact.split("");
  const digitAt = new Set([0, 1, 7, 8, 9, 10]);
  const letterAt = new Set([2, 3, 4, 5, 6, 11]);
  const toDigit = { O: "0", Q: "0", I: "1", L: "1", S: "5", B: "8", Z: "2" };
  const toLetter = { 0: "O", 1: "I", 5: "S", 8: "B" };

  for (let index = 0; index < chars.length; index += 1) {
    if (digitAt.has(index) && toDigit[chars[index]]) chars[index] = toDigit[chars[index]];
    if (letterAt.has(index) && toLetter[chars[index]]) chars[index] = toLetter[chars[index]];
  }
  if (chars[13] === "2" || chars[13] === "7") chars[13] = "Z";

  const gstin = chars.join("");
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin)) return null;
  return gstin;
}

export function gstinChecksumOk(gstin) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin || "")) return false;
  let factor = 2;
  let sum = 0;
  for (let index = gstin.length - 2; index >= 0; index -= 1) {
    const code = alphabet.indexOf(gstin[index]);
    let digit = factor * code;
    factor = factor === 2 ? 1 : 2;
    digit = Math.floor(digit / 36) + (digit % 36);
    sum += digit;
  }
  const check = (36 - (sum % 36)) % 36;
  return alphabet[check] === gstin.at(-1);
}

const LETTER_LOOKALIKES = { 0: ["O"], 1: ["I", "J", "L"], 2: ["Z"], 5: ["S"], 6: ["G"], 8: ["B"] };

function checksumRepairs(token) {
  const compact = String(token || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (compact.length !== 15) return [];
  const repaired = repairGstin(compact);
  if (!repaired) return [];
  if (gstinChecksumOk(repaired)) return [repaired];

  const letterAt = new Set([2, 3, 4, 5, 6, 11]);
  const options = repaired.split("").map((char, index) => {
    const alts = letterAt.has(index) ? LETTER_LOOKALIKES[compact[index]] : null;
    return alts ? [...new Set(alts)] : [char];
  });
  const combinations = options.reduce((count, choices) => count * choices.length, 1);
  if (combinations > 48) return [];

  const hits = [];
  const walk = (position, built) => {
    if (position === options.length) {
      const gstin = built.join("");
      if (gstinChecksumOk(gstin)) hits.push(gstin);
      return;
    }
    for (const choice of options[position]) {
      built[position] = choice;
      walk(position + 1, built);
    }
  };
  walk(0, []);
  return hits.length === 1 ? hits : [];
}

function gstinsFromWindow(token) {
  const compact = String(token || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const found = new Set();
  const consider = (value) => {
    for (const repaired of checksumRepairs(value)) found.add(repaired);
  };
  if (compact.length === 15) consider(compact);
  if (compact.length === 16) {
    const ranked = [];
    for (let index = 0; index < compact.length; index += 1) {
      const repaired = repairGstin(compact.slice(0, index) + compact.slice(index + 1));
      if (repaired && gstinChecksumOk(repaired)) ranked.push({ index, repaired });
    }
    const inPan = ranked.filter((item) => item.index >= 2 && item.index <= 7);
    const pool = inPan.length ? inPan : ranked;
    if (pool.length) found.add(pool[pool.length - 1].repaired);
  }
  return [...found];
}

function normalizeOcr(text) {
  return String(text || "")
    .replace(/\r/g, "")
    .replace(/[|]/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[’‘]/g, "'")
    .replace(/\bG[S5]T[I1l]N\b/g, "GSTIN")
    .replace(/\bC[S5]T[I1l]N\b/g, "GSTIN")
    .replace(/\bC[G6]ST\b/g, "CGST")
    .replace(/\bS[G6]ST\b/g, "SGST")
    .replace(/\b[I1l]GST\b/g, "IGST")
    .replace(/\b(5|12|18|28)00\s*%/g, "$1.00 %")
    .replace(/[₹¥£€]/g, "")
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

function linesOf(text) {
  return normalizeOcr(text)
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " | ").trim())
    .filter(Boolean);
}

function plainLine(line) {
  return line.replace(/\s*\|\s*/g, " ").replace(/\s+/g, " ").trim();
}

function firstColumn(line) {
  const parts = line
    .split("|")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return parts[0] || "";
}

function cleanValue(value) {
  if (!value) return null;
  const trimmed = String(value).replace(/^[\s,:.\-+]+/, "").trim();
  if (!trimmed || trimmed === "-" || trimmed === "—") return null;
  return trimmed;
}

function findLabels(line) {
  const found = [];
  for (const spec of HEADER_SPECS) {
    const re = new RegExp(spec.re.source, "gi");
    let match = re.exec(line);
    while (match) {
      const before = line.slice(Math.max(0, match.index - 20), match.index);
      const tokenText = match[0].toLowerCase();
      const skipNo =
        tokenText.startsWith("no") &&
        /\b(?:pan|s|sl|c\.c|f\.a|a\/c|gst|hsn|sac|tel|ph|fax|mob|mobile|order|delivery|buyer)\s*\.?\s*$/i.test(before);
      const skipDate =
        tokenText === "date" &&
        /\b(?:issue|joining|due|birth|delivery|dispatch|po|dc|order)\s+$/i.test(before);
      if (!skipNo && !skipDate) {
        found.push({
          key: spec.key,
          start: match.index,
          end: match.index + match[0].length,
        });
      }
      match = re.exec(line);
    }
  }
  found.sort((a, b) => a.start - b.start);
  const kept = [];
  for (const label of found) {
    if (kept.some((item) => label.start < item.end && label.end > item.start)) continue;
    kept.push(label);
  }
  return kept;
}

function looksLikeDate(value) {
  return DATE_RE.test(value || "");
}

function splitValues(blob, count) {
  const trimmed = blob.trim();
  if (count <= 1) return [trimmed];
  if (count === 2) {
    const date = trimmed.match(DATE_RE);
    if (date) {
      const before = trimmed.slice(0, date.index).replace(/[.\s|]+$/g, "");
      const after = trimmed.slice(date.index + date[0].length).trim();
      const token = before.match(/([A-Z0-9][A-Z0-9/-]{1,20})\s*$/i);
      if (token && !after) return [token[1], date[0]];
      if (!before && after) return [date[0], after];
    }
  }
  const gaps = trimmed.split(/\s{2,}/);
  if (gaps.length === count) return gaps;
  if (count === 2) {
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2) return [parts[0], parts.slice(1).join(" ")];
  }
  return trimmed.split(/\s+/);
}

function plausibleHeaderValue(key, value) {
  if (!value) return false;
  if (/Date$/.test(key)) return looksLikeDate(value);
  if (key === "articleCount") return /^\d{1,4}$/.test(value);
  if (key === "destination" || key === "dispatchThrough") {
    if (/gstin|party|invoice/i.test(value)) return false;
    return value.length <= 40 && /[A-Za-z]/.test(value);
  }
  if (value.length > 24) return false;
  if (/[A-Za-z]{5,}/.test(value) && !/\d/.test(value)) return false;
  if ((key === "invoiceNumber" || key === "poNumber" || key === "dcNumber") && !/\d/.test(value)) return false;
  return /[A-Z0-9]/i.test(value);
}

function columnValue(line, start, end) {
  const cells = line
    .slice(start, end)
    .split("|")
    .map((cell) => cleanValue(cell))
    .filter(Boolean);
  return cells[0] || null;
}

function tightenHeader(key, value) {
  if (!value) return value;
  if (/Date$/.test(key)) return value.match(DATE_RE)?.[0] || value;
  if (key === "invoiceNumber" || key === "poNumber" || key === "dcNumber") {
    return value.split(/\s+/)[0];
  }
  return value;
}

function withDatedKeys(labels) {
  return labels.map((label) => {
    if (label.key !== "dated") return label;
    const left = labels.filter((item) => item.end <= label.start && item.key !== "dated");
    const nearest = left[left.length - 1];
    let key = "invoiceDate";
    if (nearest?.key === "poNumber") key = "poDate";
    else if (nearest?.key === "dcNumber") key = "dcDate";
    return { ...label, key };
  });
}

function extractHeaders(lines) {
  const result = {};
  const stop = lines.findIndex((line) =>
    /description of goods|\bhsn\b|\bparticulars\b|\bcandidate\s+name\b|\btowards\s+professional\b/i.test(plainLine(line))
  );
  const region = stop === -1 ? lines : lines.slice(0, stop);

  for (let index = 0; index < region.length; index += 1) {
    const found = withDatedKeys(findLabels(region[index]));
    if (!found.length) continue;

    const slices = found.map((label, labelIndex) => {
      const nextStart = found[labelIndex + 1]?.start ?? region[index].length;
      return columnValue(region[index], label.end, nextStart);
    });

    const assign = (label, value) => {
      const tightened = tightenHeader(label.key, value);
      if (!plausibleHeaderValue(label.key, tightened)) return;
      if (result[label.key] && /Date$/.test(label.key)) return;
      result[label.key] = tightened;
    };

    const accepted = slices.map((value, labelIndex) => {
      const tightened = tightenHeader(found[labelIndex].key, value);
      return plausibleHeaderValue(found[labelIndex].key, tightened) ? tightened : null;
    });
    if (accepted.every(Boolean)) {
      found.forEach((label, labelIndex) => assign(label, accepted[labelIndex]));
      continue;
    }

    const next = region[index + 1];
    if (!next || findLabels(next).length || /gstin|party/i.test(next)) continue;
    const tokens = splitValues(plainLine(next), found.length);
    found.forEach((label, labelIndex) => assign(label, cleanValue(tokens[labelIndex])));
  }

  for (const [numberKey, dateKey] of [
    ["invoiceNumber", "invoiceDate"],
    ["dcNumber", "dcDate"],
    ["poNumber", "poDate"],
  ]) {
    if (result[dateKey] && !looksLikeDate(result[dateKey]) && looksLikeDate(result[numberKey])) {
      const swap = result[dateKey];
      result[dateKey] = result[numberKey];
      result[numberKey] = swap;
    }
  }

  if (!result.invoiceDate) {
    const dateCap = region.findIndex((line) => /\b(?:sub\s*:|subject\s*:|ref\s*:)\b/i.test(plainLine(line)));
    const topLines = dateCap > 0 ? region.slice(0, dateCap) : region.slice(0, 14);
    for (const line of topLines) {
      const segments = line.split("|").map((s) => s.trim()).filter(Boolean);
      for (const seg of segments) {
        const m = seg.match(DATE_RE);
        if (!m) continue;
        const before = seg.slice(0, m.index).trim();
        if (before && !/^(?:to|bill|invoice|dated?)[,:\s]*$/i.test(before)) continue;
        result.invoiceDate = m[1];
        break;
      }
      if (result.invoiceDate) break;
    }
  }

  return result;
}

function parseDisplayDate(raw) {
  if (!raw) return { raw: null, iso: null };
  const numeric = raw.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  const months = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  let day;
  let month;
  let year;
  if (numeric) {
    day = Number(numeric[1]);
    month = Number(numeric[2]);
    year = Number(numeric[3]);
  } else {
    const named = raw.match(/(\d{1,2})[\/\-. ]([A-Za-z]{3,9})[\/\-. ](\d{2,4})/);
    if (!named) return { raw, iso: null };
    day = Number(named[1]);
    month = months[named[2].slice(0, 3).toLowerCase()];
    year = Number(named[3]);
  }
  if (!month || year == null) return { raw, iso: null };
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return { raw, iso: null };
  const pad = (value) => String(value).padStart(2, "0");
  return { raw: `${pad(day)}/${pad(month)}/${year}`, iso: `${year}-${pad(month)}-${pad(day)}` };
}

function isBuyerHeading(line) {
  return /^(?:bill(?:ed)?\s*to|buyer|consignee|to)\b/i.test(plainLine(line));
}

function endsBuyerBlock(line) {
  const plain = plainLine(line);
  if (/\bgstin\b/i.test(plain)) return "gstin";
  if (
    /\bhsn\b|description of goods|^\s*(?:bill|invoice|towards\s+professional|particulars|candidate(?:\s+name)?|sub\s*:|subject\s*:|ref\s*:)\b/i.test(
      plain
    )
  ) {
    return "section";
  }
  if (findLabels(plain).some((label) => label.key === "invoiceNumber" || label.key === "invoiceDate")) return "section";
  return null;
}

function buyerSpan(lines) {
  const start = lines.findIndex((line) => isBuyerHeading(line));
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const kind = endsBuyerBlock(lines[index]);
    if (!kind) continue;
    end = kind === "gstin" ? index + 1 : index;
    break;
  }
  return { start, end };
}

function inSpan(span, index) {
  return Boolean(span) && index >= span.start && index < span.end;
}

function lineGstins(line) {
  const compact = line.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const found = [];
  for (const size of [15, 16]) {
    for (let cursor = 0; cursor <= compact.length - size; cursor += 1) {
      if (!/\d/.test(compact[cursor])) continue;
      const matches = gstinsFromWindow(compact.slice(cursor, cursor + size));
      if (!matches.length) continue;
      found.push(...matches);
      cursor += size - 1;
    }
  }
  if (found.length) return [...new Set(found)];
  if (compact.length === 15) {
    const repaired = repairGstin(compact);
    if (repaired) return [repaired];
  }
  return [];
}

function headingOrder(lines, index) {
  for (let cursor = index; cursor >= Math.max(0, index - 8); cursor -= 1) {
    if (cursor < index && lineGstins(lines[cursor]).length) break;
    const line = lines[cursor];
    const supplierAt = line.search(/\b(?:from|seller|supplier|billed\s+by)\b/i);
    const buyerAt = line.search(/\bbill(?:ed)?\s*to\b|\bbuyer\b|\bconsignee\b/i);
    if (supplierAt < 0 || buyerAt < 0) continue;
    return supplierAt < buyerAt ? "supplier-then-buyer" : "buyer-then-supplier";
  }
  return null;
}

function gstinRole(lines, index) {
  for (let cursor = index; cursor >= Math.max(0, index - 14); cursor -= 1) {
    if (cursor < index && lineGstins(lines[cursor]).length) break;
    if (/\bbill(?:ed)?\s*to\b|\b(?:buyer|consignee)\b|party'?s?\s*gstin|\bship\s*to\b/i.test(lines[cursor])) {
      return /ship\s*to/i.test(lines[cursor]) && !/\bbill(?:ed)?\s*to\b|party'?s?\s*gstin/i.test(lines[cursor])
        ? "ship"
        : "buyer";
    }
  }
  return "supplier";
}

function findGstins(lines) {
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    const gstins = lineGstins(lines[index]);
    const labeled = /\bgstin\b|\bgst\s*no\b/i.test(lines[index]);
    if (!gstins.length && !labeled) continue;
    const order = gstins.length === 2 ? headingOrder(lines, index) : null;
    if (order) {
      const [left, right] = gstins;
      const roles = order === "supplier-then-buyer" ? ["supplier", "buyer"] : ["buyer", "supplier"];
      found.push({ gstin: left, line: index, role: roles[0] });
      found.push({ gstin: right, line: index, role: roles[1] });
      continue;
    }
    const role = gstinRole(lines, index);
    if (!gstins.length) {
      found.push({ gstin: null, line: index, role });
      continue;
    }
    for (const gstin of gstins) found.push({ gstin, line: index, role });
  }

  const unique = [];
  for (const item of found) {
    if (!item.gstin || unique.some((row) => row.gstin === item.gstin)) continue;
    unique.push(item);
  }
  const earlierLabel = (item) => found.some((row) => row.line < item.line && row.gstin == null);
  const buyer =
    unique.find((item) => item.role === "buyer") ||
    unique.find((item) => item.role === "ship") ||
    (unique.length > 1 ? unique[1] : null) ||
    (unique.length === 1 && earlierLabel(unique[0]) ? unique[0] : null);
  const supplier = unique.find((item) => item !== buyer) || null;
  return {
    supplier: supplier?.gstin || null,
    buyer: buyer?.gstin || null,
  };
}

function stateCode(gstin) {
  return gstin ? gstin.slice(0, 2) : null;
}

function extractSupplier(lines, gstin) {
  const span = buyerSpan(lines);
  const gstinLine = gstin
    ? lines.findIndex((line) => line.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(gstin))
    : lines.findIndex((line) => /\bgstin\b/i.test(line) && !/party/i.test(line) && !isBuyerHeading(line));
  const bodyStart = lines.findIndex((line) =>
    /^\s*(?:bill|invoice|towards\s+professional|particulars|candidate\s+name|sub\s*:|subject\s*:)\b|\bA\.?\s*B\.?\s*T\.?\s+(?:maruti|limited|ltd)\b/i.test(
      plainLine(line)
    )
  );
  const supEnd =
    gstinLine >= 0
      ? gstinLine
      : Math.min(12, span ? span.start : 12, bodyStart > 0 ? bodyStart : 12);
  const block = lines.filter((line, index) => !inSpan(span, index) && index < supEnd);
  const contact = lines.filter((line, index) => {
    if (inSpan(span, index)) return false;
    if (gstinLine < 0) return index < 12;
    if (index <= gstinLine) return true;
    if (index > gstinLine + 4) return false;
    return !isBuyerHeading(line) && findLabels(plainLine(line)).length === 0;
  });
  const plain = block.map(plainLine);
  const contactPlain = contact.map(plainLine);
  const fullPlain = lines.map(plainLine);
  const emailRe = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const phoneRe = /(?:\+91[\s-]?)?\d{10}(?:,\s*\d{3,5}-\d{6,8})?|\b\d{3,5}-\d{6,8}\b|\b\d{5}\s+\d{5}\b/;
  const email =
    contactPlain.map((line) => line.match(emailRe)?.[0]).find(Boolean) ||
    fullPlain.map((line) => line.match(emailRe)?.[0]).find(Boolean) ||
    null;
  const phone =
    contactPlain.map((line) => line.match(phoneRe)?.[0]).find(Boolean) ||
    fullPlain.filter((l) => /cell|mob|phone|tel/i.test(l)).map((line) => line.match(phoneRe)?.[0]).find(Boolean) ||
    null;

  let name = "";
  const isAddressLine = (line) =>
    /\b\d{6}\b/.test(line) ||
    /^\d+[\/,-]?\d*,/.test(line.trim()) ||
    /\b(?:road|street|nagar|complex|cross|colony|chamber|chambers|high\s*court|office|ramanathapuram|coimbatore|chennai|madurai|tirupur|pollachi)\b/i.test(
      line
    );
  for (const line of block) {
    const colLine = line.includes("|") ? plainLine(firstColumn(line)) : plainLine(line);
    if (!colLine || isAddressLine(colLine)) continue;
    if (/\b(?:rupee|rupees|thousand|hundred|subtotal|sub\s*total|tax\s*invoice|sales\s*[il1]?nvoice|invoice\s*no|place\s*of\s*supply|gstin|advocates?)\b/i.test(colLine)) continue;
    const runs = colLine.toUpperCase().match(/[A-Z][A-Z&.' ]{8,}/g) || [];
    for (const run of runs) {
      const trimmed = run.replace(/\s+/g, " ").trim();
      if (/[»~=]/.test(trimmed)) continue;
      const realWords = trimmed.split(/\s+/).filter((w) => /^[A-Z]{3,}$/.test(w));
      if (realWords.length < 2 && trimmed.length < 10) continue;
      const letters = (trimmed.match(/[A-Z]/g) || []).length;
      if (letters >= 8 && !/\d/.test(trimmed) && trimmed.length > name.length) name = trimmed;
    }
  }
  name = name.replace(/^[A-Z]{1,2}\s+(?=[A-Z].*(?:LIMITED|PRIVATE|PVT|LTD)\b)/, "");
  if (!name || (!gstin && name.length < 16)) {
    for (const line of fullPlain.slice(-14)) {
      const sig = line.match(/\bm\/s\.?\s*([A-Z][A-Za-z.\s]{4,40})/i);
      if (sig) {
        const candidate = sig[1].replace(/[, ]+$/, "").replace(/\s+/g, " ").trim().toUpperCase();
        if (candidate.length >= name.length) name = candidate;
      }
    }
  }

  const segments = [];
  for (const line of block) {
    for (const part of line.split("|")) {
      const piece = part.replace(/\s+/g, " ").replace(/[, ]+$/, "").trim();
      if (!piece || (name && piece.toUpperCase().includes(name))) continue;
      if (/iso\s*9001|certified|page\s+\d|original|tax invoice/i.test(piece)) continue;
      if (emailRe.test(piece) || phoneRe.test(piece)) continue;
      const useful = piece.includes(",") || /\b\d{6}\b/.test(piece) || /road|street|nagar|complex|cross|colony/i.test(piece);
      if (useful && /\d/.test(piece) && /[A-Za-z]/.test(piece)) segments.push(piece);
    }
  }
  if (!segments.length) {
    const offIdx = fullPlain.findIndex((l) => /^off\.?\s*[:\-]/i.test(l));
    if (offIdx >= 0) {
      for (const fLine of fullPlain.slice(offIdx, offIdx + 3)) {
        if (emailRe.test(fLine)) break;
        const cleanedOff = fLine.replace(/^off\.?\s*[:\-]\s*/i, "").replace(/[, ]+$/, "").trim();
        if (cleanedOff.length >= 6) segments.push(cleanedOff);
      }
    }
  }
  const address = [...new Set(segments)].join(", ").replace(/,\s*,+/g, ", ") || null;

  return {
    name,
    address,
    phone,
    email: email ? email.toLowerCase() : null,
    gstin,
    stateCode: stateCode(gstin),
  };
}

function extractBuyer(lines, gstin) {
  const span = buyerSpan(lines);
  let name = null;
  const addressLines = [];

  if (span) {
    const headingCell = cleanValue(
      firstColumn(lines[span.start]).replace(/^(?:bill(?:ed)?\s*to|buyer|consignee|to)\b/i, "")
    );
    let cursor = span.start + 1;
    if (headingCell && /[A-Za-z]{2,}/.test(headingCell) && !/\b(order|dated|invoice|despatch|destination)\b/i.test(headingCell)) {
      name = headingCell.replace(/[, ]+$/g, "");
    } else if (lines[cursor] && cursor < span.end && !/\bgstin\b/i.test(lines[cursor])) {
      name = cleanValue(firstColumn(lines[cursor]).replace(/\s+\S*\d\S*\s*$/i, ""));
      if (name) name = name.replace(/[, ]+$/g, "");
      cursor += 1;
    }
    for (let index = cursor; index < span.end; index += 1) {
      const column = firstColumn(lines[index]);
      if (/[\\]/.test(column)) continue;
      if (/\bgstin\b|supplied\s*to|upplied\s*to|terms of delivery|description of goods|buyer'?s?\s*order|\bhsn\b|\bifsc\b|\ba\/c\b|\bbank\b/i.test(column)) break;
      if ((column.match(/[A-Za-z]/g) || []).length >= 3) addressLines.push(column);
    }
  } else {
    const bodyStop = lines.findIndex((line) => /\b(?:sub\s*:|subject\s*:|particulars|candidate\s+name|description of goods|\bhsn\b)\b/i.test(plainLine(line)));
    const headEnd = bodyStop > 0 ? bodyStop : Math.min(lines.length, 14);
    const abtIdx = lines.slice(0, headEnd).findIndex((l) => /\bA\.?\s*B\.?\s*T\.?\s+(?:maruti|limited|ltd)\b/i.test(plainLine(l)));
    if (abtIdx >= 0) {
      name = firstColumn(lines[abtIdx]).replace(/[, ]+$/g, "");
      for (let cursor = abtIdx + 1; cursor < headEnd; cursor += 1) {
        const col = firstColumn(lines[cursor]);
        if (!col || /\b(sub|ref|bill|invoice)\b/i.test(col)) break;
        if ((col.match(/[A-Za-z0-9]/g) || []).length >= 3) addressLines.push(col);
      }
    }
  }

  let deliveryAddress = null;
  const deliveryIndex = lines.findIndex((line) => /delivery\s*address/i.test(line));
  if (deliveryIndex >= 0) {
    const parts = [];
    const inline = cleanValue(lines[deliveryIndex].replace(/.*delivery\s*address/i, ""));
    if (inline && !/no\.?\s*of\s*articles/i.test(inline)) parts.push(inline);
    for (let index = deliveryIndex + 1; index < lines.length && parts.length < 3; index += 1) {
      if (/\bhsn\b|description of goods|tax details|invoice\s*no/i.test(lines[index])) break;
      if (/no\.?\s*of\s*articles/i.test(lines[index])) continue;
      parts.push(lines[index]);
    }
    deliveryAddress = parts.join(", ") || null;
    if (deliveryAddress && !/\d|,|road|street|nagar|colony/i.test(deliveryAddress)) deliveryAddress = null;
  }

  return {
    name,
    address: joinParts(addressLines) || null,
    gstin,
    stateCode: stateCode(gstin),
    deliveryAddress,
  };
}

const ITEM_GAP = "[^\\d\\n]{1,12}";
const ITEM_RE = new RegExp(
  `(\\d{4,8})\\s+(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*(?:([A-Za-z]{1,10})\\.?)?${ITEM_GAP}([0-9][0-9,]*(?:\\.[0-9]{1,2})?)${ITEM_GAP}([0-9]{1,2}(?:\\.[0-9]{1,2})?)${ITEM_GAP}([0-9][0-9,]*(?:\\.[0-9]{1,2})?)`,
  "i"
);
const TALLY_RE = /^(.+?)\s+(\d+(?:\.\d+)?)([A-Za-z]{1,8})?\s+([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*\/?\s*(?:[A-Za-z]{1,8})?\.?\s+([0-9][0-9,]*(?:\.[0-9]{2}))\s*$/i;

const GST_RATES = [0, 0.05, 0.09, 0.1, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2.5, 3, 5, 6, 7.5, 9, 12, 14, 18, 28];

function isGstRate(rate) {
  return rate != null && GST_RATES.some((item) => Math.abs(item - rate) < 0.05);
}

function moneyAgrees(quantity, rate, amount) {
  if (quantity == null || rate == null || amount == null || quantity === 0) return false;
  return Math.abs(quantity * rate - amount) <= Math.max(1, Math.abs(amount) * 0.02);
}

function repairRate(quantity, rate, amount) {
  if (quantity == null || rate == null || amount == null || quantity === 0) return rate;
  if (moneyAgrees(quantity, rate, amount)) return rate;
  const shifted = round2(rate / 100);
  if (moneyAgrees(quantity, shifted, amount)) return shifted;
  return rate;
}

function alignQtyRate(quantity, rate, amount) {
  const quantities = [quantity];
  if (quantity >= 1000 && quantity % 1000 === 0) quantities.push(quantity / 10000);
  let best = { quantity, rate };
  for (const qty of quantities) {
    const nextRate = repairRate(qty, rate, amount);
    if (moneyAgrees(qty, nextRate, amount) && !moneyAgrees(best.quantity, best.rate, amount)) {
      best = { quantity: qty, rate: nextRate };
    }
  }
  return best;
}

function decimalMoneys(text) {
  return [...String(text).matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}/g)].map((match) => parseAmount(match[0]));
}

function recoverZohoAmounts(rest, percent, quantity) {
  const blobs = [...rest.matchAll(/\d[\d,.]{3,}/g)].map((match) => match[0].replace(/[^\d]/g, ""));
  const values = blobs.filter((digits) => digits.length >= 4).map((digits) => Number(digits) / 100);
  for (const amount of values) {
    const tax = values.find((value) => Math.abs(value - (amount * percent) / 100) <= Math.max(1, amount * 0.02));
    if (tax == null || amount <= 0) continue;
    return { quantity, rate: quantity ? round2(amount / quantity) : amount, amount };
  }
  return null;
}

function zohoItem(line) {
  const percents = [...line.matchAll(/(\d{1,2}(?:\.\d{1,2})?)\s*%/g)]
    .map((match) => Number(match[1]))
    .filter((rate) => isGstRate(rate));
  if (percents.length < 2) return null;
  const head = line.match(/(\d{6,8})\s*[^\d%]{0,8}(\d+(?:\.\d+)?)/);
  if (!head) return null;
  const description = line
    .slice(0, head.index)
    .replace(/^[^\w(]+/, "")
    .replace(/^\d{1,4}\s*[.|]?\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if ((description.match(/[A-Za-z]/g) || []).length < 3) return null;

  const rest = line.slice(head.index + head[0].length);
  const decimals = decimalMoneys(rest);
  const rateToken = rest.match(/(\d[\d,.]{2,})/);
  const rawRate = rateToken ? rateToken[1] : "";
  const parsedRate = /\.\d{2}$/.test(rawRate) && rawRate.split(".").length === 2 ? parseAmount(rawRate) : Number(rawRate.replace(/[^\d]/g, "")) || null;
  let quantity = Number(head[2]);
  let rate = parsedRate;
  let amount = decimals.length ? decimals[decimals.length - 1] : null;
  if (amount == null || !moneyAgrees(alignQtyRate(quantity, rate, amount).quantity, alignQtyRate(quantity, rate, amount).rate, amount)) {
    const recovered = recoverZohoAmounts(rest, percents[0], quantity);
    if (!recovered) return null;
    quantity = recovered.quantity;
    rate = recovered.rate;
    amount = recovered.amount;
  }
  const aligned = alignQtyRate(quantity, rate, amount);
  if (!moneyAgrees(aligned.quantity, aligned.rate, amount)) return null;
  return {
    hsnSac: head[1],
    description,
    quantity: aligned.quantity,
    unit: null,
    rate: aligned.rate,
    taxRatePercent: round2(percents[0] + percents[1]),
    amount: round2(aligned.quantity * aligned.rate),
  };
}

function harmonizeHsn(items) {
  const repeated = new Map();
  for (const item of items) {
    const code = String(item.hsnSac || "");
    if (code.length === 6 || code.length === 8) repeated.set(code, (repeated.get(code) || 0) + 1);
  }
  const canonical = [...repeated.entries()].filter(([, count]) => count >= 2).map(([code]) => code);
  for (const item of items) {
    const code = String(item.hsnSac || "");
    if (!code || canonical.includes(code)) continue;
    const match = canonical.find((full) => {
      if (full.startsWith(code) && full.length === code.length + 1) return true;
      const base = full.length === code.length + 1 ? full.slice(0, -1) : full;
      if (base.length !== code.length) return false;
      let diffs = 0;
      for (let index = 0; index < code.length; index += 1) if (code[index] !== base[index]) diffs += 1;
      return diffs === 1;
    });
    if (match) item.hsnSac = match;
  }
}

function completeHsn(code, text) {
  if (!code || [4, 6, 8].includes(String(code).length)) return code;
  if (String(code).length !== 5 && String(code).length !== 7) return code;
  const found = new Set();
  for (const match of String(text).matchAll(new RegExp(`\\b${code}\\d\\b`, "g"))) found.add(match[0]);
  return found.size === 1 ? [...found][0] : code;
}

function tallyItem(line) {
  const match = line.match(TALLY_RE);
  if (!match) return null;
  const description = match[1].replace(/\s+/g, " ").trim();
  if ((description.match(/[A-Za-z]/g) || []).length < 3) return null;
  const quantity = Number(match[2]);
  let unit = match[3] || null;
  if (unit && /^nos?$/i.test(unit)) unit = "Nos";
  const amount = parseAmount(match[5]);
  return {
    hsnSac: null,
    description,
    quantity,
    unit,
    rate: repairRate(quantity, parseAmount(match[4]), amount),
    taxRatePercent: null,
    amount,
  };
}

function joinParts(parts) {
  return parts
    .map((part) => part.replace(/[, ]+$/g, "").trim())
    .filter(Boolean)
    .join(", ");
}

function chargeItem(line) {
  const match = line.match(/^(.{0,8}?)(transport|freight|packing|courier|shipping|loading|hamali)\b(.*)$/i);
  if (!match || /[A-Za-z]{2,}/.test(match[1])) return null;
  const amounts = [...match[3].matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)];
  if (amounts.length !== 1) return null;
  const name = match[2];
  const title = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
  return {
    hsnSac: null,
    description: /charges/i.test(line) ? `${title} Charges` : title,
    quantity: null,
    unit: null,
    rate: null,
    taxRatePercent: 0,
    amount: parseAmount(amounts[0][0]),
  };
}

function isGoodsHeader(line) {
  return /description of goods|\bhsn\b/i.test(line) && !ITEM_RE.test(line) && !tallyItem(line);
}

function isServiceHeader(line) {
  return line.length <= 80 && !/\d+\.\d{2}/.test(line) && /\bdescription\b/i.test(line) && /\bamount\b/i.test(line);
}

function serviceItem(line) {
  if (/sub\s*total|\bgst\b|\bcgst\b|\bsgst\b|\bigst\b|discount|^total\b|amount in words|billing type|product type|%/i.test(line)) {
    return null;
  }
  const amounts = line.match(/\d{1,3}(?:,\d{2,3})*\.\d{2}/g) || [];
  if (amounts.length !== 1) return null;
  const match = line.match(/^\d{1,3}\s+([A-Za-z].*?)\s+(\d{1,3}(?:,\d{2,3})*\.\d{2})\s*$/);
  if (!match) return null;
  const description = match[1].replace(/\s+/g, " ").trim();
  if ((description.match(/[A-Za-z]/g) || []).length < 3) return null;
  return {
    hsnSac: null,
    description,
    quantity: null,
    unit: null,
    rate: null,
    taxRatePercent: null,
    amount: parseAmount(match[2]),
  };
}

function bareInvoiceNumber(lines) {
  for (let index = 0; index < lines.length; index += 1) {
    const labeled = lines[index].match(/\b(?:INV|INVOICE)[-/][A-Z0-9][A-Z0-9/-]{3,24}\b/i);
    if (labeled && /\d/.test(labeled[0]) && labeled[0].length <= 24) return labeled[0];
    if (!/tax\s*invoice|sales\s*invoice/i.test(lines[index]) || !lines[index + 1]) continue;
    const next = lines[index + 1].trim();
    if (next.length < 4 || next.length > 24 || !/\d/.test(next) || looksLikeDate(next)) continue;
    if (/gstin|date|bill|from/i.test(next)) continue;
    if (/^[A-Z0-9][A-Z0-9/-]+$/i.test(next)) return next;
  }
  return null;
}

function isGoodsEnd(line) {
  return /tax\s*details|sub\s*total|^tax rate\b|output\s+(?:cgst|sgst|igst)|amount chargeable|grand\s*total|nett?\s*(?:amount|amoi)/i.test(line);
}

function extractLines(lines) {
  const plain = lines.map(plainLine);
  const items = [];
  const hasHeader = plain.some((line) => isGoodsHeader(line) || isServiceHeader(line));
  let active = !hasHeader;
  let serviceTable = false;

  for (let index = 0; index < plain.length; index += 1) {
    const line = plain[index];
    if (isServiceHeader(line)) serviceTable = true;
    if (isGoodsHeader(line) || isServiceHeader(line)) {
      active = true;
      continue;
    }
    const charge = chargeItem(line);
    if (charge) {
      items.push(charge);
      continue;
    }
    if (!active && (ITEM_RE.test(line) || tallyItem(line))) active = true;
    if (!active) continue;
    const service = serviceTable ? serviceItem(line) : null;
    if (service) {
      while (index + 1 < plain.length) {
        const follow = plain[index + 1];
        if (!follow || serviceItem(follow) || isGoodsEnd(follow) || isGoodsHeader(follow) || isServiceHeader(follow)) break;
        if (/\d+\.\d{2}/.test(follow) || /\bgst\b|total|discount/i.test(follow)) break;
        if ((follow.match(/[A-Za-z]/g) || []).length < 2) break;
        service.description = `${service.description} ${follow}`.replace(/\s+/g, " ").trim();
        index += 1;
      }
      items.push(service);
      continue;
    }
    if (isGoodsEnd(line)) {
      active = false;
      continue;
    }
    if ((line.match(/%/g) || []).length >= 2) {
      const zoho = zohoItem(line);
      if (zoho) {
        let description = zoho.description;
        const nextPlain = plain[index + 1] || "";
        const next = firstColumn(lines[index + 1] || "");
        if (
          next &&
          !zohoItem(next) &&
          !ITEM_RE.test(next) &&
          !/tax|sub\s*total|total|gst|rupees|bank/i.test(next) &&
          next.length <= 40 &&
          (next.match(/[A-Za-z]/g) || []).length >= 3
        ) {
          description = `${description} ${next}`.replace(/\s+/g, " ").trim();
          index += 1;
        }
        let hsn = zoho.hsnSac;
        if (String(hsn).length === 7 && /\b0\b/.test(nextPlain) && /\bnos\b/i.test(nextPlain)) hsn = `${hsn}0`;
        items.push({ ...zoho, description, hsnSac: completeHsn(hsn, plain.join("\n")) });
      }
      continue;
    }
    const match = line.match(ITEM_RE);
    const tally = match ? null : tallyItem(line);
    if (!match && !tally) continue;
    let description = match ? match[2].replace(/\s+/g, " ").trim() : tally.description;
    if (index > 0 && (/^\(|^charges$/i.test(description))) {
      const prev = firstColumn(lines[index - 1] || "");
      const prevPlain = plain[index - 1] || "";
      if (
        prev &&
        !ITEM_RE.test(prevPlain) &&
        !tallyItem(prevPlain) &&
        !isGoodsHeader(prevPlain) &&
        !isServiceHeader(prevPlain) &&
        !/tax|sub\s*total|total|gst|rupees|bank|hsn\/?\s*sac/i.test(prevPlain) &&
        (prev.match(/[A-Za-z]/g) || []).length >= 4 &&
        prev.length <= 60
      ) {
        description = `${prev} ${description}`.replace(/\s+/g, " ").trim();
      }
    }
    const next = firstColumn(lines[index + 1] || "");
    if (/^s\.?\s*no\b/i.test(next)) {
      index += 1;
    } else if (
      next &&
      !ITEM_RE.test(next) &&
      !tallyItem(next) &&
      !/tax|sub\s*total|total|gst|rupees|bank/i.test(next) &&
      next.length <= 40 &&
      (next.match(/[A-Za-z]/g) || []).length >= 3
    ) {
      description = `${description} ${next}`.trim();
      index += 1;
    }
    if (tally) {
      items.push({ ...tally, description });
      continue;
    }
    let unit = match[4] || null;
    if (unit && /^mos$/i.test(unit)) unit = "Nos";
    const amount = parseAmount(match[7]);
    const taxRatePercent = Number(match[6]);
    if (!isGstRate(taxRatePercent)) continue;
    const aligned = alignQtyRate(Number(match[3]), parseAmount(match[5]), amount);
    let lineAmount = amount;
    if (!moneyAgrees(aligned.quantity, aligned.rate, amount)) {
      const withTaxRate = round2(aligned.rate * (1 + taxRatePercent / 100));
      if (taxRatePercent > 0 && moneyAgrees(aligned.quantity, withTaxRate, amount)) {
        lineAmount = round2(aligned.quantity * aligned.rate);
      } else {
        continue;
      }
    }
    items.push({
      hsnSac: completeHsn(match[1], plain.join("\n")),
      description,
      quantity: aligned.quantity,
      unit,
      rate: aligned.rate,
      taxRatePercent,
      amount: lineAmount,
    });
  }

  if (!items.length) items.push(...hsnBreakup(plain).items);
  if (!items.length) items.push(...extractProfessionalLines(lines));
  harmonizeHsn(items);
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.hsnSac || ""}|${item.description}|${item.quantity}|${item.amount}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function extractProfessionalLines(marked) {
  const joined = marked.map(plainLine).join("\n");
  if (
    !/\b(?:particulars|candidate\b[^\n]{0,40}\bbill\s*value|candidate\s+name|towards\s+professional|advocate|chartered\s+accountant|udin)\b/i.test(
      joined
    )
  ) {
    return [];
  }
  const items = [];
  const skipRe = /\b(?:sub\s*total|total\s*amount|remaining\s*amount|^total\b|gst\s+is\s+not\s+applicable|lakhs|cgst|sgst|igst|tds|rupees|submitted\s+by|pin|cell|phone|mobile|bank|ifsc|a\/c)\b/i;

  for (const rawLine of marked) {
    const line = plainLine(rawLine);
    if (!line || skipRe.test(line)) continue;

    // Pattern 1: Recruitment candidate table row ("M.Rahul | 16,500.00 | Service | 17.06.2026 | R3158")
    const candMatch = rawLine.match(/^([A-Za-z][A-Za-z.\s]{2,35}?)(?:\s*\|\s*|\s+)(\d{1,3}(?:,\d{2,3})*\.\d{2})\s*(?:\|\s*|\s+)([A-Za-z]{3,20})/);
    if (candMatch && !/candidate/i.test(candMatch[1])) {
      const amount = parseAmount(candMatch[2]);
      if (amount > 0) {
        items.push({
          hsnSac: null,
          description: `${candMatch[1].trim()} (${candMatch[3].trim()})`,
          quantity: 1,
          unit: "Nos",
          rate: amount,
          taxRatePercent: null,
          amount,
        });
        continue;
      }
    }

    // Pattern 2: Numbered Particulars row ("1 Certificate issued for Deployment of funds as on 03.08.2026 - ARENA 1,500")
    const numRow = line.match(/^(\d{1,2})\.?\s+([A-Za-z].{4,100}?)\s+(\d{1,3}(?:,\d{2,3})+|\d{3,6}(?:\.\d{2})?)\s*$/);
    if (numRow && !/\b(?:road|street|chennai|coimbatore|madurai|202\d)\s*$/i.test(line)) {
      const amount = parseAmount(numRow[3]);
      if (amount && amount >= 50 && !/^(?:600|641|625)\d{3}$/.test(String(amount))) {
        items.push({
          hsnSac: null,
          description: numRow[2].replace(/\s*-\s*$/, "").trim(),
          quantity: 1,
          unit: "Nos",
          rate: amount,
          taxRatePercent: null,
          amount,
        });
        continue;
      }
    }

    // Pattern 3: Fee/Particulars line with explicit Rs. amount ("Preparing Affidavit Rs. 2500/-" or "... - Rs.25,000/-")
    const rsMatch = line.match(/^(?:[\d.]+\s+)?(?:[A-Z]{2}\s+)?([A-Za-z][^|\n]{3,90}?)\s*[-–—]?\s*Rs\.?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\s*\/?\s*-?\b/i);
    if (rsMatch && !/\blakhs?\b/i.test(line)) {
      const amount = parseAmount(rsMatch[2]);
      const desc = rsMatch[1]
        .replace(/\s*[-–—]+\s*$/, "")
        .replace(/\s*[<«~]+\s*$/, "")
        .replace(/\s+(?:il|ll|[|])$/i, "")
        .trim();
      if (amount && amount > 0 && desc.length >= 4) {
        items.push({
          hsnSac: null,
          description: desc,
          quantity: 1,
          unit: "Nos",
          rate: amount,
          taxRatePercent: null,
          amount,
        });
      }
    }
  }
  return items;
}

function extractOutputTax(lines) {
  const composed = {
    taxRatePercent: null,
    taxableValue: null,
    sgstAmount: null,
    cgstAmount: null,
    igstAmount: null,
  };
  let found = false;
  for (const line of lines) {
    const kindMatch = line.match(/\b(cgst|sgst|igst)\b/i);
    if (!kindMatch || !/\d+\s*%/.test(line)) continue;
    const rateMatch = line.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
    const rate = rateMatch ? Number(rateMatch[1]) : null;
    const beforePct = rateMatch ? line.slice(0, rateMatch.index) : "";
    const afterPct = rateMatch ? line.slice(rateMatch.index + rateMatch[0].length) : line;
    const beforeAmounts = [...beforePct.matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)].map((m) => parseAmount(m[0]));
    const afterAmounts = [...afterPct.matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)].map((m) => parseAmount(m[0]));
    const amounts = [...line.matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)].map((m) => parseAmount(m[0]));
    if (!amounts.length) continue;
    const kind = kindMatch[1].toLowerCase();
    // Ignore unrelated columns like Round off trailing on the same line by preferring the first amount after '%'
    const taxAmt = afterAmounts.length ? afterAmounts[0] : amounts[amounts.length - 1];
    composed[`${kind}Amount`] = taxAmt;
    composed[`${kind}RatePercent`] = rate;
    if (composed.taxableValue == null && beforeAmounts.length && rate && taxAmt != null) {
      const candidateTaxable = beforeAmounts[beforeAmounts.length - 1];
      if (Math.abs(round2((candidateTaxable * rate) / 100) - taxAmt) <= 2) {
        composed.taxableValue = candidateTaxable;
      }
    }
    found = true;
  }
  if (!found) return [];
  const rates = [composed.sgstRatePercent, composed.cgstRatePercent, composed.igstRatePercent].filter((rate) => rate != null);
  composed.taxRatePercent = rates.length ? round2(rates.reduce((sum, rate) => sum + rate, 0)) : null;
  return [composed];
}

function extractBracketTax(lines) {
  const found = {};
  for (const line of lines) {
    const match = line.match(/\b(cgst|sgst|igst)\s*\d*\s*\(\s*(\d{1,2}(?:\.\d{1,2})?)\s*%\s*\)\s*([0-9][0-9,]*(?:\.[0-9]{2})?)/i);
    if (!match || !isGstRate(Number(match[2]))) continue;
    const kind = match[1].toLowerCase();
    found[`${kind}Amount`] = parseAmount(match[3]);
    found[`${kind}RatePercent`] = Number(match[2]);
  }
  if (found.cgstAmount == null && found.sgstAmount == null && found.igstAmount == null) return [];
  const rates = [found.sgstRatePercent, found.cgstRatePercent, found.igstRatePercent].filter((rate) => rate != null);
  return [
    {
      taxRatePercent: rates.length ? round2(rates.reduce((sum, rate) => sum + rate, 0)) : null,
      taxableValue: matchAmount(lines, /total\s*taxable\s*amount\s*[:\-]?\s*([0-9][0-9,.]*)/i),
      sgstAmount: found.sgstAmount ?? null,
      cgstAmount: found.cgstAmount ?? null,
      igstAmount: found.igstAmount ?? null,
      sgstRatePercent: found.sgstRatePercent ?? 0,
      cgstRatePercent: found.cgstRatePercent ?? 0,
      igstRatePercent: found.igstRatePercent ?? 0,
    },
  ];
}

function extractTax(lines) {
  const broken = hsnBreakup(lines);
  if (broken.tax.length) return broken.tax;
  const bracket = extractBracketTax(lines);
  if (bracket.length) return bracket;
  const output = extractOutputTax(lines);
  if (output.length) return output;
  const headerIndex = lines.findIndex((line) => /tax\s*rate/i.test(line) && /\b(sgst|cgst|igst)\b/i.test(line));
  const columns = ["taxable", "sgst", "cgst", "igst"];
  if (headerIndex >= 0) {
    const header = lines[headerIndex];
    const located = [
      ["taxable", /sales\s*value|taxable/i],
      ["sgst", /\bsgst\b/i],
      ["cgst", /\bcgst\b/i],
      ["igst", /\bigst\b/i],
    ]
      .map(([key, re]) => {
        const match = header.match(re);
        return match ? { key, index: match.index } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.index - b.index)
      .map((item) => item.key);
    if (located.length >= 2) {
      columns.splice(0, columns.length, ...located);
    }
  }

  const rows = [];
  if (headerIndex >= 0) {
  const from = headerIndex + 1;
  const to = Math.min(lines.length, headerIndex + 8);
  for (let index = from; index < to; index += 1) {
    if (/sub\s*total|nett?\s*amount|\brupees\b|bank details/i.test(lines[index])) break;
    const rateMatch = lines[index].match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
    if (!rateMatch) continue;
    const after = lines[index].slice(rateMatch.index + rateMatch[0].length);
    const numbers = [...after.matchAll(/[0-9][0-9,]*(?:\.[0-9]{1,2})?|—|-/g)].map((match) =>
      match[0] === "-" || match[0] === "—" ? 0 : parseAmount(match[0])
    );
    const row = {
      taxRatePercent: Number(rateMatch[1]),
      taxableValue: null,
      sgstAmount: null,
      cgstAmount: null,
      igstAmount: null,
    };
    columns.forEach((column, columnIndex) => {
      const amount = numbers[columnIndex];
      if (amount == null) return;
      if (column === "taxable") row.taxableValue = amount;
      if (column === "sgst") row.sgstAmount = amount;
      if (column === "cgst") row.cgstAmount = amount;
      if (column === "igst") row.igstAmount = amount;
    });
    if (row.taxableValue == null && row.sgstAmount == null && row.cgstAmount == null && row.igstAmount == null) {
      continue;
    }
    const rated = withRates(row);
    if (![rated.sgstRatePercent, rated.cgstRatePercent, rated.igstRatePercent].every((rate) => rate == null || isGstRate(rate))) {
      continue;
    }
    rows.push(rated);
  }
  }

  if (!rows.length) {
    const composed = { taxRatePercent: null, taxableValue: null, sgstAmount: null, cgstAmount: null, igstAmount: null };
    for (const line of lines) {
      const match = line.match(
        /\b(cgst|sgst|igst)\b([^\n%]{0,24})(\d{1,2}(?:\.\d{1,2})?)\s*%[^\d]{0,12}([0-9][0-9,]*(?:\.[0-9]{2})?)/i
      );
      if (!match) continue;
      const kind = match[1].toLowerCase();
      const rate = Number(match[3]);
      let amount = parseAmount(match[4]);
      const preTaxable = match[2].match(/([0-9][0-9,]*(?:\.[0-9]{2}))/);
      if (preTaxable && composed.taxableValue == null) {
        const tv = parseAmount(preTaxable[1]);
        if (tv && tv > 0) composed.taxableValue = tv;
      }
      if (amount != null && composed.taxableValue && rate > 0) {
        const expected = round2((composed.taxableValue * rate) / 100);
        if (amount > expected * 2 && String(amount).startsWith("2")) {
          const stripped = Number(String(amount).slice(1));
          if (Math.abs(stripped - expected) <= 2) amount = stripped;
        }
      }
      composed[`${kind}Amount`] = amount;
      composed[`${kind}RatePercent`] = rate;
    }
    if (composed.sgstAmount != null || composed.cgstAmount != null || composed.igstAmount != null) {
      const rates = [composed.sgstRatePercent, composed.cgstRatePercent, composed.igstRatePercent].filter(
        (rate) => rate != null
      );
      composed.taxRatePercent = rates.length ? round2(rates.reduce((sum, rate) => sum + rate, 0)) : null;
      rows.push(composed);
    }
  }

  if (!rows.length) {
    let totalTaxable = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let halfRate = null;
    for (const line of lines) {
      const pcts = [...line.matchAll(/(\d{1,2}(?:\.\d{1,2})?)\s*%/g)].map((m) => ({
        rate: Number(m[1]),
        index: m.index,
        end: m.index + m[0].length,
      }));
      if (pcts.length !== 2 || pcts[0].rate !== pcts[1].rate || !isGstRate(pcts[0].rate)) continue;
      const beforeNums = [...line.slice(0, pcts[0].index).matchAll(/([0-9][0-9,]*\.[0-9]{2})/g)].map((m) =>
        parseAmount(m[1])
      );
      const afterFirst = [...line.slice(pcts[0].end, pcts[1].index).matchAll(/([0-9][0-9,]*\.[0-9]{2})/g)].map((m) =>
        parseAmount(m[1])
      );
      const afterSecond = [...line.slice(pcts[1].end).matchAll(/([0-9][0-9,]*\.[0-9]{2})/g)].map((m) =>
        parseAmount(m[1])
      );
      const cgst = afterFirst[0];
      const taxable = beforeNums.find((v) => v && cgst && Math.abs(round2((v * pcts[0].rate) / 100) - cgst) <= 1);
      // Recover missing decimal on SGST (e.g. "35280" instead of "352.80") and skip trailing line-total amounts
      const expectedSgst = taxable ? round2((taxable * pcts[1].rate) / 100) : cgst;
      let sgst = afterSecond.find((v) => v != null && expectedSgst != null && Math.abs(v - expectedSgst) <= 1);
      if (sgst == null && afterSecond.length && afterSecond[0] <= (expectedSgst ?? Infinity) * 1.5 + 1) {
        sgst = afterSecond[0];
      }
      if (sgst == null && cgst != null && taxable) {
        sgst = expectedSgst;
      }
      if (taxable && cgst != null) {
        totalTaxable = round2(totalTaxable + taxable);
        totalCgst = round2(totalCgst + cgst);
        totalSgst = round2(totalSgst + (sgst ?? cgst));
        halfRate = pcts[0].rate;
      }
    }
    if (totalTaxable > 0 && halfRate != null) {
      rows.push({
        taxRatePercent: round2(halfRate * 2),
        taxableValue: totalTaxable,
        sgstAmount: totalSgst,
        cgstAmount: totalCgst,
        igstAmount: 0,
        sgstRatePercent: halfRate,
        cgstRatePercent: halfRate,
        igstRatePercent: 0,
      });
    }
  }

  return rows;
}

function withRates(row) {
  const hasSgst = row.sgstAmount > 0;
  const hasCgst = row.cgstAmount > 0;
  const hasIgst = row.igstAmount > 0;
  let sgstRatePercent = null;
  let cgstRatePercent = null;
  let igstRatePercent = null;

  if (hasSgst && hasCgst && !hasIgst) {
    sgstRatePercent = round2(row.taxRatePercent / 2);
    cgstRatePercent = round2(row.taxRatePercent / 2);
    igstRatePercent = 0;
  } else if (hasIgst && !hasSgst && !hasCgst) {
    igstRatePercent = row.taxRatePercent;
    sgstRatePercent = 0;
    cgstRatePercent = 0;
  } else if (row.taxableValue) {
    sgstRatePercent = hasSgst ? round2((row.sgstAmount / row.taxableValue) * 100) : 0;
    cgstRatePercent = hasCgst ? round2((row.cgstAmount / row.taxableValue) * 100) : 0;
    igstRatePercent = hasIgst ? round2((row.igstAmount / row.taxableValue) * 100) : 0;
  }

  return { ...row, sgstRatePercent, cgstRatePercent, igstRatePercent };
}

function extractTds(lines) {
  const line = lines.find((item) => /\btds\b/i.test(item));
  if (!line) return null;
  const rate = line.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
  const section = line.match(/(?:section|u\/s|sec\.?)\s*([0-9]{3}[A-Z]?)/i);
  const amounts = [...line.matchAll(/[0-9][0-9,]*(?:\.[0-9]{2})/g)].map((match) => parseAmount(match[0]));
  return {
    section: section ? section[1].toUpperCase() : null,
    ratePercent: rate ? Number(rate[1]) : null,
    amount: amounts.length ? amounts[amounts.length - 1] : null,
    raw: line,
  };
}

function discountAmount(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!/^\s*discount\b/i.test(lines[index])) continue;
    const match = lines[index].match(/(-?\d[\d,]*(?:\.\d{2})?)/);
    if (match) return parseAmount(match[1]);
  }
  return null;
}

function matchAmount(lines, re) {
  let found = null;
  for (const line of lines) {
    const match = line.match(re);
    if (match) found = parseAmount(match[1]);
  }
  return found;
}

function grandTotal(lines) {
  let found = null;
  for (const line of lines) {
    if (!/^total\b/i.test(line.trim())) continue;
    const amounts = [...line.matchAll(/(?:rs\.?\s*)?(\d{1,3}(?:,\d{2,3})+(?:\.\d{2})?|\d+\.\d{2})\b/gi)];
    if (amounts.length === 1) found = parseAmount(amounts[0][1]);
  }
  return found;
}

function normalizeMoneyNoise(line) {
  return String(line)
    .replace(/(\d):(\d{2})\b/g, "$1.$2")
    .replace(/(\d)\.(\d{3})\s+(\d{2})\b/g, (_, whole, mid, paise) => `${whole}${mid}.${paise}`);
}

function pickComponent(taxable, rate, candidates) {
  if (rate == null || !candidates.length) return null;
  const expected = (taxable * rate) / 100;
  let best = null;
  let bestGap = Infinity;
  for (const raw of candidates) {
    const options = Number.isInteger(raw) ? [raw, raw / 10, raw / 100] : [raw];
    for (const option of options) {
      const gap = Math.abs(option - expected);
      if (gap < bestGap) {
        best = option;
        bestGap = gap;
      }
    }
  }
  if (best == null || bestGap > Math.max(0.15, expected)) return null;
  return round2(best);
}

function hsnBreakup(lines) {
  const joined = lines.join("\n");
  const headerIndex = lines.findIndex((line) => /cgst/i.test(line) && /sgst/i.test(line) && /%/.test(line));
  if (headerIndex < 0) return { items: [], tax: [] };
  const rates = [...lines[headerIndex].matchAll(/\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/g)]
    .map((match) => Number(match[1]))
    .filter((rate) => isGstRate(rate));
  const data = lines
    .slice(headerIndex + 1)
    .map(normalizeMoneyNoise)
    .find((line) => /\b\d{6,8}\b/.test(line) && !/^total\b/i.test(line));
  if (!data || !rates.length) return { items: [], tax: [] };
  const hsn = data.match(/\b\d{6,8}\b/)[0];
  const after = data.slice(data.indexOf(hsn) + hsn.length);
  const amounts = [...after.matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)].map((match) => parseAmount(match[0]));
  if (!amounts.length) return { items: [], tax: [] };
  const taxable = Math.max(...amounts);
  const integers = [...after.matchAll(/\b(\d{2,4})\b/g)].map((match) => Number(match[1]));
  const candidates = [...amounts.filter((amount) => amount < taxable), ...integers];
  const cgstAmount = pickComponent(taxable, rates[0], candidates);
  const sgstAmount = rates[1] == null ? null : pickComponent(taxable, rates[1], candidates);
  const named = joined.match(/\b([A-Za-z]{3,}\s*x\s*\d+)\b/i);
  const described = after.match(/([A-Za-z][A-Za-z ]{2,30}?)(?=\s+\d)/);
  const description = (named?.[1] || described?.[1] || "Item").replace(/\s+/g, " ").trim();
  return {
    items: [{
      hsnSac: hsn,
      description,
      quantity: null,
      unit: null,
      rate: null,
      taxRatePercent: round2(rates.reduce((sum, rate) => sum + rate, 0)),
      amount: taxable,
    }],
    tax: [{
      taxRatePercent: round2(rates.reduce((sum, rate) => sum + rate, 0)),
      taxableValue: taxable,
      sgstAmount,
      cgstAmount,
      igstAmount: null,
      sgstRatePercent: rates[1] ?? 0,
      cgstRatePercent: rates[0] ?? 0,
      igstRatePercent: 0,
    }],
  };
}

function extractAmountInWords(lines) {
  const numberWord = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|crore";
  const leading = new RegExp(`((?:${numberWord})(?:\\s+(?:${numberWord}|and))*)\\s+rupees?\\b(?:\\s+on[l1]?y\\b)?`, "i");
  for (const line of lines) {
    const match = line.match(leading);
    if (match) return match[0].replace(/\s+/g, " ").trim();
  }
  const start = lines.findIndex((line) =>
    new RegExp(`\\brupees?\\b|\\brus\\s+one\\b|\\bRs\\.?\\s+(?:${numberWord})\\b|\\bINR\\s+(?:${numberWord})\\b`, "i").test(line)
  );
  if (start < 0) return null;
  let text = lines[start];
  if (!/\bon[l1]?y\b/i.test(text)) {
    for (let index = start + 1; index < Math.min(lines.length, start + 3); index += 1) {
      text = `${text} ${lines[index]}`;
      if (/\bon[l1]?y\b/i.test(lines[index])) break;
    }
  }
  const match = text.match(/(?:rupees?|rus|rs\.?|inr)[\s\S]+?\bon[l1]?y\b\.?/i);
  return (match ? match[0] : text).replace(/\s+/g, " ").trim();
}

function amountFromWords(text) {
  if (!text) return null;
  const ones = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  };
  const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const scales = { hundred: 100, thousand: 1000, lakh: 100000, crore: 10000000 };
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !/^(?:indian|rupee|rupe+s|rus|rs|inr|only)$/.test(word))
    .filter((word) => /^(?:and|paise|paisa)$/.test(word) || ones[word] != null || tens[word] != null || scales[word] != null);
  if (!words.some((word) => scales[word] != null)) return null;

  let total = 0;
  let current = 0;
  let paise = false;
  for (const word of words) {
    if (word === "and") {
      total += current;
      current = 0;
      paise = true;
      continue;
    }
    if (word === "paise" || word === "paisa") {
      total += current / 100;
      current = 0;
      continue;
    }
    if (paise && (ones[word] != null || tens[word] != null)) {
      current += ones[word] || tens[word];
      continue;
    }
    paise = false;
    if (ones[word] != null) current += ones[word];
    else if (tens[word] != null) current += tens[word];
    else if (word === "hundred") current = (current || 1) * 100;
    else {
      total += (current || 1) * scales[word];
      current = 0;
    }
  }
  total += current;
  return total ? round2(total) : null;
}

function repairIfsc(rawToken) {
  const token = String(rawToken || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!token || token.length < 11) return null;
  const bank = token.slice(0, 4).replace(/0/g, "O").replace(/1/g, "I");
  if (!/^[A-Z]{4}$/.test(bank)) return null;
  let rest = token.slice(4);
  if (rest.length === 7 && rest[0] === "O") rest = `0${rest.slice(1)}`;
  if (rest.length === 8 && /^[0O]{3}H[0O]\d{3}$/.test(rest)) {
    rest = rest.replace(/^[0O]{3}H[0O](\d{3})$/, "000H$1");
  }
  if (rest.length === 8 && /^[0O]{3,}/.test(rest)) rest = `0${rest.slice(2)}`;
  if (rest.length !== 7) return null;
  rest = `0${rest.slice(1, 3).replace(/O/g, "0")}${rest.slice(3).replace(/([A-Z])O/g, "$10").replace(/O([A-Z0-9])/g, "0$1")}`;
  const fixed = `${bank}${rest}`;
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(fixed) ? fixed : null;
}

function extractBank(lines) {
  const start = lines.findIndex((line) => /\bbank\s*details\b/i.test(line));
  const region = start === -1 ? lines : lines.slice(start, start + 8);
  const joined = region.join("\n");
  const bankName =
    joined.match(/\b(?:pay|bank)\b\s*[:;\-]\s*([A-Za-z][A-Za-z0-9 .&()-]{2,60})/i)?.[1]?.trim() ||
    joined.match(/\b((?:STATE BANK OF INDIA|INDIAN BANK|HDFC BANK|ICICI BANK|AXIS BANK|KARUR VYSYA BANK|CANARA BANK|INDIAN OVERSEAS BANK|KOTAK MAHINDRA BANK|UNION BANK OF INDIA|PUNJAB NATIONAL BANK|BANK OF BARODA)[^\n,]*)/i)?.[1]?.trim() ||
    null;
  const accountNumber =
    joined.match(/(?:sb\s*)?a\/?c\.?(?:\s*no\.?)?\s*[:;\-]?\s*([0-9]{6,20})/i)?.[1] || null;
  const rawIfsc =
    joined.match(/\bIF[SC]{1,2}(?:\s*code)?\s*[:;\-]?\s*([A-Z0-9]{11,13})/i)?.[1] || null;
  const ifsc = rawIfsc ? (repairIfsc(rawIfsc) || (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(rawIfsc) ? rawIfsc : null)) : null;
  const branchLine = region.find((line) => /\bbranch\b/i.test(line));
  const branch =
    branchLine
      ?.match(/\bbranch\b[:\s-]*([A-Za-z][A-Za-z ]{2,40})/i)?.[1]
      ?.replace(/\s+[A-Za-z]$/, "")
      .trim() ||
    branchLine
      ?.match(/^([A-Za-z][A-Za-z .]{2,30})\s+\bbranch\b/i)?.[1]
      ?.trim() ||
    null;
  const cleanName = bankName ? bankName.replace(/[.,\s]+[A-Za-z]$/, "").replace(/\s+/g, " ").trim() : null;
  let splitBank = cleanName;
  let splitBranch = branch;
  if (cleanName && !splitBranch) {
    const dotSplit = cleanName.match(/^([A-Za-z ]{4,35})\.\s+([A-Za-z.\s]{3,30})$/);
    if (dotSplit) {
      splitBank = dotSplit[1].trim();
      splitBranch = dotSplit[2].trim();
    }
  }
  return {
    name: splitBank,
    accountNumber,
    ifsc,
    branch: splitBranch,
  };
}

function closeEnough(actual, expected, tolerance = 1) {
  if (actual == null || expected == null) return false;
  return Math.abs(actual - expected) <= tolerance;
}

function buildChecks({ supplier, buyer, invoice, lines, taxRows, totals, tds }) {
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });

  add(
    "invoice-number",
    "Invoice number",
    invoice.number ? "pass" : "fail",
    invoice.number ? `Read as ${invoice.number}.` : "Invoice number was not found."
  );
  add(
    "invoice-date",
    "Invoice date",
    invoice.date ? "pass" : "fail",
    invoice.date ? `Read as ${invoice.date}.` : "Invoice date was not found."
  );
  add(
    "supplier-gstin",
    "Supplier GSTIN",
    supplier.gstin ? "pass" : "fail",
    supplier.gstin ? supplier.gstin : "Supplier GSTIN was not found."
  );
  add(
    "buyer-gstin",
    "Buyer GSTIN",
    buyer.gstin ? (gstinChecksumOk(buyer.gstin) ? "pass" : "fail") : (buyer.gstinBlank ? "skip" : "fail"),
    buyer.gstin ? buyer.gstin : (buyer.gstinBlank ? "Not printed on this bill." : "Buyer GSTIN was not found.")
  );
  add(
    "line-items",
    "Line items",
    lines.length ? "pass" : "fail",
    lines.length ? `${lines.length} line${lines.length === 1 ? "" : "s"} read.` : "No goods line was read."
  );
  lines.forEach((line, index) => {
    if (!line.hsnSac) return;
    const ok = [4, 6, 8].includes(String(line.hsnSac || "").length);
    add(
      `hsn-${index}`,
      `HSN ${line.hsnSac}`,
      ok ? "pass" : "fail",
      ok
        ? `${line.hsnSac} is a ${line.hsnSac.length}-digit code.`
        : `${line.hsnSac} is not 4, 6 or 8 digits. Compare it with the bill.`
    );
  });

  const lineSum = lines.length
    ? round2(lines.reduce((sum, line) => sum + (line.amount || 0), 0))
    : null;
  if (totals.subTotal != null && lineSum != null) {
    add(
      "subtotal",
      "Sub total vs lines",
      closeEnough(totals.subTotal, lineSum) ? "pass" : "fail",
      `Sub total ${moneyText(totals.subTotal)} and line total ${moneyText(lineSum)}.`
    );
  }

  if (!taxRows.length) {
    add("tax-table", "GST breakup", "fail", "CGST, SGST and IGST lines were not read.");
  }

  taxRows.forEach((row, index) => {
    const prefix = taxRows.length > 1 ? `Rate ${row.taxRatePercent}% — ` : "";
    const taxable = row.taxableValue;
    for (const part of [
      ["sgst", "SGST", row.sgstRatePercent, row.sgstAmount],
      ["cgst", "CGST", row.cgstRatePercent, row.cgstAmount],
      ["igst", "IGST", row.igstRatePercent, row.igstAmount],
    ]) {
      const [id, label, rate, amount] = part;
      if (amount == null || rate == null || taxable == null) continue;
      if (amount === 0 && rate === 0) continue;
      const expected = round2((taxable * rate) / 100);
      add(
        `${id}-${index}`,
        `${prefix}${label} ${rate}%`,
        closeEnough(amount, expected) ? "pass" : "fail",
        `${label} ${moneyText(amount)} against ${rate}% of ${moneyText(taxable)} (${moneyText(expected)}).`
      );
    }
  });

  const componentSum = taxRows.length
    ? round2(
        taxRows.reduce(
          (sum, row) => sum + (row.sgstAmount || 0) + (row.cgstAmount || 0) + (row.igstAmount || 0),
          0
        )
      )
    : null;
  if (totals.taxAmount != null && componentSum != null) {
    add(
      "tax-total",
      "Tax amount",
      closeEnough(totals.taxAmount, componentSum) ? "pass" : "fail",
      `Tax amount ${moneyText(totals.taxAmount)} and CGST + SGST + IGST ${moneyText(componentSum)}.`
    );
  }

  if (supplier.stateCode && buyer.stateCode && taxRows.length) {
    const sameState = supplier.stateCode === buyer.stateCode;
    const sgst = taxRows.reduce((sum, row) => sum + (row.sgstAmount || 0), 0);
    const cgst = taxRows.reduce((sum, row) => sum + (row.cgstAmount || 0), 0);
    const igst = taxRows.reduce((sum, row) => sum + (row.igstAmount || 0), 0);
    if (sameState) {
      const ok = sgst > 0 && cgst > 0 && igst === 0;
      add(
        "supply-type",
        "Intra-state tax",
        ok ? "pass" : "fail",
        `Supplier and buyer are both state ${supplier.stateCode}. ${
          ok ? "CGST and SGST are charged, IGST is not." : "Expected CGST and SGST, with no IGST."
        }`
      );
    } else {
      const ok = igst > 0 && sgst === 0 && cgst === 0;
      add(
        "supply-type",
        "Inter-state tax",
        ok ? "pass" : "fail",
        `Supplier state ${supplier.stateCode} and buyer state ${buyer.stateCode}. ${
          ok ? "IGST is charged." : "Expected IGST only."
        }`
      );
    }
  }

  if (totals.netAmount != null && totals.subTotal != null && totals.taxAmount != null) {
    const discountAdjust = totals.discount == null ? 0 : -Math.abs(totals.discount);
    const expected = round2(totals.subTotal + totals.taxAmount + discountAdjust + (totals.roundOff || 0));
    add(
      "net-amount",
      "Nett amount",
      closeEnough(totals.netAmount, expected) ? "pass" : "fail",
      `Nett ${moneyText(totals.netAmount)} against sub total + tax ${moneyText(expected)}.`
    );
  }

  if (tds) {
    add(
      "tds",
      "TDS",
      tds.amount != null || tds.ratePercent != null ? "pass" : "fail",
      tds.raw
    );
  } else {
    add("tds", "TDS", "skip", "No TDS line on this invoice.");
  }

  return checks;
}

function moneyText(value) {
  if (value == null) return "—";
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function cellsNear(line, anchor) {
  const picked = [];
  let from = 0;
  for (const raw of line.split("|")) {
    const start = line.indexOf(raw, from);
    from = start + raw.length;
    const value = raw.replace(/\s+/g, " ").trim();
    if (!value || start > anchor + 7) continue;
    if ((value.match(/[A-Za-z]/g) || []).length < 3) continue;
    if (/\bgstin\b|tax\s*invoice|subject|dispatch/i.test(value)) continue;
    picked.push(value);
  }
  return picked;
}

function fillBuyerAboveGstin(lines, buyer) {
  if (!buyer?.gstin || buyer.name) return buyer;
  const index = lines.findIndex((line) => lineGstins(plainLine(line)).includes(buyer.gstin));
  if (index < 0) return buyer;
  const anchor = Math.max(0, lines[index].search(/\bGST(?:IN|\s*No)\b/i));
  const parts = [];
  for (let cursor = index - 1; cursor >= Math.max(0, index - 8); cursor -= 1) {
    const picked = cellsNear(lines[cursor], anchor);
    if (!picked.length) continue;
    parts.unshift(...picked);
    if (picked.some((value) => /\b(limited|ltd|pvt|private|llp)\b/i.test(value))) break;
  }
  const nameAt = parts.findIndex((part) => /\b(limited|ltd|pvt|private|llp)\b/i.test(part));
  if (nameAt < 0) return buyer;
  const name = parts[nameAt];
  const address = [...new Set(parts.filter((part) => part !== name))];
  buyer.name = name;
  if (!buyer.address && address.length) buyer.address = joinParts(address);
  return buyer;
}

function fillBuyerFromInvoiceLine(lines, buyer, invoiceNumber) {
  if (!invoiceNumber) return buyer;
  const index = lines.findIndex((line) => plainLine(line).includes(invoiceNumber));
  if (index < 0) return buyer;
  if (!buyer.name) {
    const column = firstColumn(lines[index]).replace(/^[^A-Za-z0-9(]+/, "");
    const isMeta = /gstin|invoice|date|^#/i.test(column) || column.includes(invoiceNumber);
    if ((column.match(/[A-Za-z]/g) || []).length >= 3 && !isMeta) {
      buyer.name = column;
    }
  }
  if (!buyer.address) {
    const parts = [];
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const plain = plainLine(lines[cursor]);
      if (/party'?s?\s*gstin|\bgstin\b|\bbill(?:ed)?\s*to\b|delivery\s*address|\bhsn\b|description of goods/i.test(plain)) break;
      const column = firstColumn(lines[cursor]).replace(/^[^A-Za-z0-9/]+/, "");
      if (findLabels(column).length) continue;
      if ((column.match(/[A-Za-z]/g) || []).length >= 3) parts.push(column);
    }
    if (parts.length) buyer.address = joinParts(parts);
  }
  return buyer;
}

function letterheadName(lines) {
  for (const line of lines) {
    const rawCol = line.includes("|") ? plainLine(firstColumn(line)) : plainLine(line);
    const plain = rawCol.replace(/^[^A-Za-z]+/, "").trim();
    if (!plain) continue;
    if (/(?:tax|sales|proforma|retail)\s*[il1]?nvoice|original/i.test(plain)) continue;
    if (/customer|invoice\s*no|gstin|consignee|bill\s*to/i.test(plain)) break;
    if (/[»~=]/.test(plain)) continue;
    const words = plain.split(/\s+/).filter((w) => /^[A-Za-z]{3,}$/.test(w));
    if (plain.length <= 40 && (words.length >= 2 || (words.length === 1 && words[0].length >= 6))) return plain;
  }
  return null;
}

function valueAfter(lines, label) {
  const pattern = new RegExp(`\\b${label}\\b\\s*[:\\-]?\\s*(.+)`, "i");
  for (const line of lines) {
    const match = plainLine(line).match(pattern);
    if (!match) continue;
    const value = match[1].split(/\b(?:invoice|customer|mobile|email|gstin|pan|billing)\b/i)[0].replace(/^[:\-.\s©®]+/, "").trim();
    if (value && !/^[\-—]+$/.test(value) && (value.match(/[A-Za-z]/g) || []).length >= 3) return value;
  }
  return null;
}

function gstinLabelBlank(lines) {
  return lines.some((line) => {
    if (!/\bgstin\b/i.test(line)) return false;
    const compact = line.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return !/\d{2}[A-Z]{5}\d{4}/.test(compact);
  });
}

function splitCells(line) {
  return String(line).split("|").map((cell) => cell.replace(/\s+/g, " ").trim());
}

function partyFromColumn(lines, headingRe) {
  for (let index = 0; index < lines.length; index += 1) {
    const column = splitCells(lines[index]).findIndex((cell) => headingRe.test(cell));
    if (column < 0) continue;
    const parts = [];
    let email = null;
    let phone = null;
    for (let cursor = index + 1; cursor < Math.min(lines.length, index + 12); cursor += 1) {
      const cell = splitCells(lines[cursor])[column] || "";
      if (!cell) continue;
      if (/\bgstin\b/i.test(cell) || /^(?:product type|billing type|#|description)$/i.test(cell)) break;
      const mail = cell.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (mail) email = mail[0].toLowerCase();
      const tel = cell.match(/(?:\+91[\s-]?)?\d{5}\s?\d{5}/);
      if (/^(?:tel|phone)\b/i.test(cell) && tel) phone = tel[0];
      if (/^(?:tel|phone|email)\b/i.test(cell)) continue;
      parts.push(cell.replace(/[, ]+$/g, ""));
    }
    if (!parts.length) continue;
    return { name: parts[0], address: parts.slice(1).join(", ").replace(/,\s*,/g, ", ") || null, email, phone };
  }
  return null;
}

function emptyParty() {
  return { name: null, address: null, phone: null, email: null, gstin: null, stateCode: null };
}

function buildWarnings({ supplier, buyer, invoice, lines, taxRows, tds }) {
  const warnings = [];
  if (!invoice.number) warnings.push("Invoice number was not read.");
  if (!invoice.date) warnings.push("Invoice date was not read.");
  if (!supplier.gstin) warnings.push("Supplier GSTIN was not read.");
  if (supplier.gstin && !gstinChecksumOk(supplier.gstin)) {
    warnings.push(`Supplier GSTIN ${supplier.gstin} does not pass the checksum. Compare it with the bill.`);
  }
  if (!buyer.gstin && !buyer.gstinBlank) warnings.push("Buyer GSTIN was not read.");
  if (!lines.length) warnings.push("No goods line was read.");
  if (!taxRows.length) warnings.push("GST breakup was not read.");
  if (!tds) warnings.push("No TDS line on this invoice.");
  return warnings;
}

export function getFieldValue(fields, fieldKey) {
  if (!fields || !fieldKey) return null;
  const [section, prop] = fieldKey.split(".");
  if (!section || !prop) return null;
  return fields[section]?.[prop] ?? null;
}

export function setFieldValue(fields, fieldKey, rawValue) {
  if (!fields || !fieldKey) return fields;
  const [section, prop] = fieldKey.split(".");
  const value = rawValue == null ? null : String(rawValue).trim() || null;
  if (!section || !prop) return fields;

  if (section === "tds" && !fields.tds) {
    fields.tds = { section: null, ratePercent: null, amount: null, raw: "" };
  }
  if (!fields[section]) return fields;

  if (fieldKey === "invoice.date" || fieldKey === "invoice.dcDate" || fieldKey === "invoice.poDate") {
    const parsed = parseDisplayDate(value);
    fields.invoice[prop] = parsed.raw || value;
    if (fieldKey === "invoice.date") fields.invoice.dateIso = parsed.iso || null;
    return fields;
  }

  if (fieldKey === "supplier.gstin" || fieldKey === "buyer.gstin") {
    const repaired = repairGstin(value);
    const cleaned = repaired || (value ? value.toUpperCase().replace(/\s+/g, "") : null);
    fields[section].gstin = cleaned;
    fields[section].stateCode = cleaned && /^\d{2}/.test(cleaned) ? cleaned.slice(0, 2) : null;
    if (fieldKey === "buyer.gstin" && cleaned) fields.buyer.gstinBlank = false;
    return fields;
  }

  if (
    fieldKey === "totals.subTotal" ||
    fieldKey === "totals.taxAmount" ||
    fieldKey === "totals.roundOff" ||
    fieldKey === "totals.netAmount" ||
    fieldKey === "tds.ratePercent" ||
    fieldKey === "tds.amount"
  ) {
    fields[section][prop] = value == null ? null : parseAmount(value);
    if (section === "tds") {
      fields.tds.raw = `TDS ${fields.tds.section || ""} ${fields.tds.ratePercent != null ? `${fields.tds.ratePercent}%` : ""} ${fields.tds.amount != null ? fields.tds.amount : ""}`.trim();
    }
    return fields;
  }

  if (fieldKey === "bank.ifsc") {
    fields.bank.ifsc = value ? value.toUpperCase().replace(/\s+/g, "") : null;
    return fields;
  }

  fields[section][prop] = value;
  return fields;
}

function escapeRuleLabel(label) {
  return String(label || "")
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
}

function extractByLabelRule(lines, rule) {
  const escaped = escapeRuleLabel(rule.label);
  if (!escaped) return null;
  const re = new RegExp(`(?:^|\\||\\s)${escaped}\\s*[:.\\-]?\\s*(.*)$`, "i");
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(re);
    if (!match) continue;
    const inline = cleanValue(match[1]?.split("|")[0]);
    if (rule.layout !== "below" && inline) return inline;
    const next = cleanValue(lines[index + 1]?.split("|")[0]);
    if (next) return next;
    if (inline) return inline;
  }
  return null;
}

function extractByAnchorRule(lines, rule) {
  const hint = escapeRuleLabel(rule.prevHint);
  if (!hint) return null;
  const re = new RegExp(hint, "i");
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (!re.test(lines[index])) continue;
    const next = cleanValue(lines[index + 1]);
    if (next) return next;
  }
  return null;
}

function trainingNameKey(name) {
  const norm = String(name || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\b(ADVOCATE|CA|FCA|BSC|LLP|M\s*S)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return norm.length >= 4 ? `NAME:${norm}` : null;
}

function applyTrainingRules(fields, rawText, training) {
  if (!training) return fields;
  const plain = String(rawText || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const supplierGstin = fields.supplier?.gstin || null;
  const supplierKey = supplierGstin || trainingNameKey(fields.supplier?.name);

  // 1. Apply supplier master profile for missing or noisy supplier/bank fields
  if (supplierKey && training.supplierProfiles?.[supplierKey]) {
    const profile = training.supplierProfiles[supplierKey];
    if (profile.name && (!fields.supplier.name || fields.supplier.name.length < 4)) fields.supplier.name = profile.name;
    if (profile.address && !fields.supplier.address) fields.supplier.address = profile.address;
    if (profile.phone && !fields.supplier.phone) fields.supplier.phone = profile.phone;
    if (profile.email && !fields.supplier.email) fields.supplier.email = profile.email;
    if (profile.bankName && !fields.bank.name) fields.bank.name = profile.bankName;
    if (profile.accountNumber && !fields.bank.accountNumber) fields.bank.accountNumber = profile.accountNumber;
    if (profile.ifsc && !fields.bank.ifsc) fields.bank.ifsc = profile.ifsc;
    if (profile.branch && !fields.bank.branch) fields.bank.branch = profile.branch;
  }

  // 2. Apply learned label rules (supplier-specific first, then global)
  const rules = [...(training.labelRules || [])].sort((a, b) => {
    const aMatch = a.scopeGstin && a.scopeGstin === supplierKey ? 1 : 0;
    const bMatch = b.scopeGstin && b.scopeGstin === supplierKey ? 1 : 0;
    return bMatch - aMatch || (b.hits || 0) - (a.hits || 0);
  });

  for (const rule of rules) {
    if (rule.scopeGstin && supplierKey && rule.scopeGstin !== supplierKey) continue;
    if (rule.scopeGstin && !supplierKey) continue;
    if (getFieldValue(fields, rule.fieldKey) != null) continue;
    const extracted = extractByLabelRule(plain, rule);
    if (extracted) setFieldValue(fields, rule.fieldKey, extracted);
  }

  // 3. Apply supplier layout anchor rules
  if (supplierKey) {
    for (const rule of training.anchorRules || []) {
      if (rule.scopeGstin !== supplierKey) continue;
      if (getFieldValue(fields, rule.fieldKey) != null) continue;
      const extracted = extractByAnchorRule(plain, rule);
      if (extracted) setFieldValue(fields, rule.fieldKey, extracted);
    }
  }

  // 4. Apply learned OCR token corrections
  for (const corr of training.tokenCorrections || []) {
    if (corr.scopeGstin && corr.scopeGstin !== supplierKey) continue;
    const current = getFieldValue(fields, corr.fieldKey);
    if (current != null && String(current).trim() === corr.from) {
      setFieldValue(fields, corr.fieldKey, corr.to);
    }
  }

  return fields;
}

export function revalidateFields(fields) {
  const taxRows = fields?.tax?.rows || [];
  const lines = fields?.lines || [];
  const input = {
    supplier: fields.supplier || emptyParty(),
    buyer: fields.buyer || emptyParty(),
    invoice: fields.invoice || {},
    lines,
    taxRows,
    totals: fields.totals || {},
    tds: fields.tds || null,
  };
  return {
    ...fields,
    checks: buildChecks(input),
    warnings: buildWarnings(input),
  };
}

function extractIrn(plain) {
  const joined = plain.join("\n");
  const direct = joined.match(/\b([0-9a-f]{64})\b/i);
  if (direct) return direct[1].toLowerCase();

  for (let index = 0; index < plain.length; index += 1) {
    if (!/\birn\b/i.test(plain[index])) continue;
    const windowText = `${plain[index]} ${plain[index + 1] || ""}`;
    const afterLabel = windowText.replace(/^.*?\birn\b[^0-9a-f]*/i, "");
    const hex = afterLabel.replace(/[^0-9a-f]/gi, "");
    if (hex.length >= 64) return hex.slice(0, 64).toLowerCase();
  }
  return null;
}

function extractRcm(plain) {
  for (const line of plain) {
    const match = line.match(/\b(?:reverse\s*charge(?:\s*mechanism|\s*applicable)?|tax\s*payable\s*on\s*reverse\s*charge)\b[^A-Za-z0-9]{0,12}(yes|no|y|n)\b/i);
    if (!match) continue;
    return /^y/i.test(match[1]);
  }
  return null;
}

function extractPlaceOfSupply(plain) {
  for (const line of plain) {
    const match = line.match(/\bplace\s*of\s*supply\b\s*[:\-]?\s*(.+)$/i);
    if (!match) continue;
    const raw = match[1].trim();
    const code = raw.match(/\b(\d{2})\b/);
    if (code) return code[1];
    const clean = raw.replace(/\s+/g, " ").slice(0, 32).trim();
    if (clean && clean !== "-" && clean !== "—") return clean;
  }
  return null;
}

export function parseInvoice(rawText, training = null) {
  const text = normalizeOcr(rawText);
  const marked = linesOf(text);
  const plain = marked.map(plainLine);
  const gstins = findGstins(plain);
  const headers = extractHeaders(marked);
  if (!headers.invoiceNumber) headers.invoiceNumber = bareInvoiceNumber(plain);
  const invoiceDate = parseDisplayDate(headers.invoiceDate);
  const supplier = extractSupplier(marked, gstins.supplier);
  const buyer = fillBuyerFromInvoiceLine(
    marked,
    fillBuyerAboveGstin(marked, {
      ...emptyParty(),
      ...extractBuyer(marked, gstins.buyer),
      phone: null,
      email: null,
    }),
    headers.invoiceNumber
  );
  const supplierColumn = partyFromColumn(marked, /^(?:from|seller|supplier)$/i);
  if (supplierColumn?.name) {
    supplier.name = supplierColumn.name;
    if (supplierColumn.address) supplier.address = supplierColumn.address;
    if (supplierColumn.email) supplier.email = supplierColumn.email;
    if (supplierColumn.phone) supplier.phone = supplierColumn.phone;
  }
  const buyerColumn = partyFromColumn(marked, /^(?:bill(?:ed)?\s*to|buyer|consignee)$/i);
  if (buyerColumn?.name && (buyerColumn.name.match(/[A-Za-z]/g) || []).length >= 3) {
    buyer.name = buyerColumn.name;
    if (buyerColumn.address) buyer.address = buyerColumn.address;
  }
  if (!supplier.name || /email|invoice|customer|mobile|gstin/i.test(supplier.name)) {
    const letterhead = letterheadName(marked);
    if (letterhead) supplier.name = letterhead;
  }
  const customer = valueAfter(marked, "customer\\s*name");
  if (customer && (!buyer.name || /customer|invoice|email|gstin/i.test(buyer.name))) buyer.name = customer;
  buyer.gstinBlank = !buyer.gstin && gstinLabelBlank(plain);
  const linesItems = extractLines(marked);
  const taxRows = extractTax(plain);
  const sharedRate = taxRows.length === 1 ? taxRows[0].taxRatePercent : null;
  if (sharedRate != null) {
    for (const line of linesItems) {
      if (line.taxRatePercent == null) line.taxRatePercent = sharedRate;
    }
  }
  const tds = extractTds(plain);
  const amountInWords = extractAmountInWords(plain);
  const netAmountCandidate =
    matchAmount(plain, /(?:nett?|nek)\s*(?:amount|amoi|amt)\s*[:\-]?\s*([0-9][0-9,.]*)/i) ??
    matchAmount(plain, /\b(?:total|remaining|payable|bill)\s*amount\s*[:\-]?\s*(?:rs\.?\s*)?([0-9][0-9,.]*)/i) ??
    matchAmount(plain, /amount\s*chargeable[^\d]{0,24}([0-9][0-9,.]*)/i) ??
    matchAmount(plain, /net\s*payable[^\d]{0,24}([0-9][0-9,.]*)/i) ??
    matchAmount(plain, /invoice\s*total[^\d]{0,24}([0-9][0-9,.]*)/i) ??
    grandTotal(plain) ??
    amountFromWords(amountInWords);
  const totals = {
    subTotal:
      matchAmount(plain, /sub\s*total\s*[:\-]?\s*([0-9][0-9,.]*)/i) ??
      matchAmount(plain, /gross\s*amount\s*[:\-]?\s*([0-9][0-9,.]*)/i),
    taxAmount:
      matchAmount(plain, /tax\s*amount\s*[:\-]?\s*([0-9][0-9,.]*)/i) ??
      matchAmount(plain, /\bgst\s*total\b(?:\s*\([^)]*\))?\s*([0-9][0-9,.]*)/i),
    discount: discountAmount(plain),
    netAmount: netAmountCandidate,
    roundOff: matchAmount(plain, /round(?:ing|\s*off)\s*:?\s*(-?[0-9][0-9,.]*)/i),
    amountInWords,
  };
  if (totals.subTotal != null && totals.netAmount != null && totals.subTotal > totals.netAmount * 2) {
    if (taxRows.length === 1 && taxRows[0].taxableValue != null && taxRows[0].taxableValue <= totals.netAmount) {
      totals.subTotal = taxRows[0].taxableValue;
    } else if (String(totals.subTotal).startsWith("2")) {
      const stripped = Number(String(totals.subTotal).slice(1));
      if (Number.isFinite(stripped) && stripped <= totals.netAmount + 10) {
        totals.subTotal = stripped;
      }
    }
  }
  const taxSum = round2(
    taxRows.reduce((sum, row) => sum + (row.cgstAmount || 0) + (row.sgstAmount || 0) + (row.igstAmount || 0), 0)
  );
  if (totals.subTotal == null) {
    const taxableLinesSum = round2(
      linesItems.filter((item) => item.taxRatePercent !== 0).reduce((sum, item) => sum + Number(item.amount || 0), 0)
    );
    if (taxableLinesSum > 0) {
      const agreesWithTax = !taxRows.length || taxRows.some((row) =>
        [
          [row.sgstRatePercent, row.sgstAmount],
          [row.cgstRatePercent, row.cgstAmount],
          [row.igstRatePercent, row.igstAmount],
        ].some(([rate, amount]) => rate && amount != null && Math.abs(round2((taxableLinesSum * rate) / 100) - amount) <= 2)
      );
      if (agreesWithTax) {
        totals.subTotal =
          !taxRows.length && totals.netAmount != null && Math.abs(taxableLinesSum - totals.netAmount) > 2
            ? totals.netAmount
            : taxableLinesSum;
      }
    } else if (taxRows.length === 1) {
      const row = taxRows[0];
      const derived = row.cgstAmount && row.cgstRatePercent
        ? round2((row.cgstAmount * 100) / row.cgstRatePercent)
        : row.sgstAmount && row.sgstRatePercent
          ? round2((row.sgstAmount * 100) / row.sgstRatePercent)
          : row.igstAmount && row.igstRatePercent
            ? round2((row.igstAmount * 100) / row.igstRatePercent)
            : null;
      if (derived != null && (totals.netAmount == null || derived <= totals.netAmount)) {
        totals.subTotal = derived;
      }
    }
  }
  if (totals.roundOff != null && Math.abs(totals.roundOff) > 10) {
    totals.roundOff = null;
  }
  if (
    totals.subTotal != null &&
    totals.netAmount != null &&
    Math.abs(totals.subTotal - totals.netAmount) <= 2 &&
    taxRows.length === 1 &&
    taxRows[0].taxableValue != null &&
    taxSum > 0 &&
    Math.abs(taxRows[0].taxableValue + taxSum - totals.netAmount) <= 2
  ) {
    totals.subTotal = taxRows[0].taxableValue;
  }
  const wordNet = amountFromWords(amountInWords);
  if (totals.taxAmount == null && taxSum) totals.taxAmount = taxSum;
  if (taxSum && totals.subTotal != null && totals.netAmount != null && totals.taxAmount != null) {
    const withLabel = Math.abs(totals.subTotal + totals.taxAmount + (totals.roundOff || 0) - totals.netAmount);
    const withRows = Math.abs(totals.subTotal + taxSum + (totals.roundOff || 0) - totals.netAmount);
    if (withRows + 0.5 < withLabel) totals.taxAmount = taxSum;
  }
  const discountAdjust = totals.discount == null ? 0 : -Math.abs(totals.discount);
  const expectedNet = totals.subTotal != null && taxRows.length
    ? round2(totals.subTotal + taxSum + discountAdjust + (totals.roundOff || 0))
    : null;
  for (const row of taxRows) {
    if (row.taxableValue != null || totals.subTotal == null) continue;
    const agrees = [
      [row.sgstRatePercent, row.sgstAmount],
      [row.cgstRatePercent, row.cgstAmount],
      [row.igstRatePercent, row.igstAmount],
    ].some(([rate, amount]) => rate && amount != null && Math.abs(round2((totals.subTotal * rate) / 100) - amount) <= 1);
    if (agrees) row.taxableValue = totals.subTotal;
  }
  if (totals.subTotal != null && totals.taxAmount != null && totals.netAmount != null) {
    const impliedRound = round2(totals.netAmount - totals.subTotal - totals.taxAmount - discountAdjust);
    const withRound = totals.subTotal + totals.taxAmount + discountAdjust + (totals.roundOff || 0);
    if (Math.abs(impliedRound) <= 1 && (totals.roundOff == null || Math.abs(withRound - totals.netAmount) > 1)) {
      totals.roundOff = impliedRound;
    }
  }
  if (expectedNet != null && wordNet != null && Math.abs(wordNet - expectedNet) <= 1) {
    if (totals.netAmount == null || Math.abs(totals.netAmount - expectedNet) > 1) totals.netAmount = wordNet;
  }
  const bank = extractBank(plain);
  const invoice = {
    documentType: /tax\s*invoice/i.test(text)
      ? "TAX INVOICE"
      : /sales\s*[il1]?nvoice/i.test(text)
        ? "SALES INVOICE"
        : /\binvoice\b/i.test(text)
          ? "INVOICE"
          : /^\s*bill\s*$/im.test(plain.join("\n")) || /\bno\.\s*\d+\s+bill\b/i.test(plain.join("\n"))
            ? "BILL"
            : null,
    number: headers.invoiceNumber || null,
    date: invoiceDate.raw,
    dateIso: invoiceDate.iso,
    irn: extractIrn(plain),
    rcm: extractRcm(plain),
    placeOfSupply: extractPlaceOfSupply(plain),
    dcNumber: headers.dcNumber || null,
    dcDate: headers.dcDate ? parseDisplayDate(headers.dcDate).raw : null,
    poNumber: headers.poNumber || null,
    poDate: headers.poDate ? parseDisplayDate(headers.poDate).raw : null,
    dispatchThrough: headers.dispatchThrough || null,
    destination: headers.destination || null,
    articleCount: headers.articleCount || null,
  };

  const fields = {
    supplier,
    buyer,
    invoice,
    lines: linesItems,
    tax: { rows: taxRows },
    totals,
    bank,
    tds,
    checks: buildChecks({
      supplier,
      buyer,
      invoice,
      lines: linesItems,
      taxRows,
      totals,
      tds,
    }),
    warnings: buildWarnings({
      supplier,
      buyer,
      invoice,
      lines: linesItems,
      taxRows,
      tds,
    }),
  };

  if (training) {
    const hasRules =
      (training.labelRules?.length || 0) > 0 ||
      (training.anchorRules?.length || 0) > 0 ||
      (training.tokenCorrections?.length || 0) > 0 ||
      Object.keys(training.supplierProfiles || {}).length > 0;
    if (hasRules) {
      applyTrainingRules(fields, rawText, training);
      return revalidateFields(fields);
    }
  }

  return fields;
}
