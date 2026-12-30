function amountsIn(text) {
  const found = [];
  for (const match of String(text).matchAll(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/g)) {
    const value = Number(match[0].replace(/,/g, ""));
    if (Number.isFinite(value)) found.push(value);
  }
  return found;
}

function isNewItem(line, known) {
  if (line.length < 12) return false;
  if (/sub\s*total|grand\s*total|\bcgst\b|\bsgst\b|\bigst\b|taxable|rounding|amount\s*chargeable|nett?\s*amount/i.test(line)) {
    return false;
  }
  if (!/\b\d{4,8}\b/.test(line) || !/[A-Za-z]{3,}/.test(line)) return false;
  const amounts = amountsIn(line).filter((value) => value >= 1);
  if (!amounts.length) return false;
  return !amounts.some((value) => known.some((item) => Math.abs(item - value) <= 1));
}

export function mergeReadableLines(primary, alternate) {
  const base = String(primary || "");
  const known = amountsIn(base);
  const extra = [];
  for (const raw of String(alternate || "").split(/\n/)) {
    const line = raw.trim();
    if (!isNewItem(line, known)) continue;
    extra.push(line);
    known.push(...amountsIn(line));
  }
  if (!extra.length) return base;
  return `${base.replace(/\s*$/, "")}\n${extra.join("\n")}`;
}
