import sharp from "sharp";
import { recognizeCharset, recognizePage } from "./ocr.js";
import { extractProfessionalLines, setFieldValue } from "./parseInvoice.js";

function oneCharacterApart(original, next) {
  if (!original || !next || original.length !== next.length || original.length < 4) return false;
  let diffs = 0;
  for (let index = 0; index < original.length; index += 1) {
    if (original[index].toUpperCase() !== next[index].toUpperCase()) diffs += 1;
  }
  return diffs === 1;
}

export async function refinePrintedInvoiceNumber(image, words, text) {
  const match = String(text || "").match(/invoice\s*no\.?\s*[:\-]?\s*([A-Z0-9-]{4,24})/i);
  if (!match || !image || !words?.length) return text;
  const token = match[1];
  const word = words.find((item) => item.text.replace(/[^A-Z0-9-]/gi, "").toUpperCase() === token.toUpperCase());
  if (!word) return text;

  const meta = await sharp(image).metadata();
  const left = Math.max(0, Math.floor(word.x0 - 8));
  const top = Math.max(0, Math.floor(word.y0 - 8));
  const right = Math.min(meta.width || 0, Math.ceil(word.x1 + 12));
  const bottom = Math.min(meta.height || 0, Math.ceil(word.y1 + 8));
  if (right - left < 12 || bottom - top < 10) return text;

  const crop = await sharp(image)
    .extract({ left, top, width: right - left, height: bottom - top })
    .resize({ width: Math.max((right - left) * 4, 360) })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();
  const read = await recognizeCharset(crop, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-");
  const next = String(read || "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!oneCharacterApart(token, next)) return text;
  return text.replace(token, next);
}

export async function readItemBand(image, words) {
  if (!image || !words?.length) return "";
  const anchor = words.find((word) => /breakup/i.test(word.text))
    || words.find((word) => /^hsn$/i.test(word.text));
  if (!anchor) return "";

  const meta = await sharp(image).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  const top = Math.max(0, Math.floor(anchor.y0 - 100));
  const bottom = Math.min(height, Math.floor(anchor.y1 + 280));
  if (!width || bottom - top < 40) return "";

  const crop = await sharp(image)
    .extract({ left: 0, top, width, height: bottom - top })
    .resize({ width: Math.max(width, 1800) })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();
  const result = await recognizePage(crop, "4");
  return result.text || "";
}

export async function refineHeaderDate(image, fields) {
  if (!image || fields?.invoice?.date) return fields;
  const meta = await sharp(image).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (!width || !height) return fields;

  const crop = await sharp(image)
    .extract({
      left: Math.floor(width * 0.56),
      top: Math.floor(height * 0.065),
      width: Math.floor(width * 0.40),
      height: Math.floor(height * 0.10),
    })
    .resize({ width: 1400 })
    .grayscale()
    .normalize()
    .threshold(165)
    .png()
    .toBuffer();

  const res = await recognizePage(crop, "6");
  const dateMatch = String(res.text || "").match(
    /(\d{1,2}[\/\-.]\d{1,2}[\/\-.](?:20\d{2}|\d{2})|\d{1,2}[\/\-. ](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\/\-. ](?:20\d{2}|\d{2}))/i
  );
  if (dateMatch) {
    setFieldValue(fields, "invoice.date", dateMatch[1]);
  }
  return fields;
}

function groupWordsIntoRows(words = []) {
  const clean = [...words]
    .filter((w) => w && w.text && String(w.text).trim())
    .map((w) => ({
      text: String(w.text).trim(),
      x0: w.x0 ?? 0,
      yMid: ((w.y0 ?? 0) + (w.y1 ?? 0)) / 2,
    }))
    .sort((a, b) => a.yMid - b.yMid || a.x0 - b.x0);

  const rows = [];
  for (const w of clean) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(w.yMid - last.yMid) <= 18) {
      last.words.push(w);
      last.yMid = (last.yMid * (last.words.length - 1) + w.yMid) / last.words.length;
    } else {
      rows.push({ yMid: w.yMid, words: [w] });
    }
  }
  return rows.map((row) =>
    row.words
      .sort((a, b) => a.x0 - b.x0)
      .map((w) => w.text)
      .join(" ")
      .replace(/(\d)\s*\/\s*-/g, "$1/-")
      .replace(/\s+/g, " ")
      .trim()
  );
}

export async function refineSparseTableLines(image, fields, sourceText = "") {
  if (!image || !fields) return fields;
  const lineSum = (fields.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
  const net = fields.totals?.netAmount;
  const needsLines =
    (!fields.lines?.length &&
      /\b(?:particulars|candidate|towards\s+professional|advocate|chartered\s+accountant|udin)\b/i.test(sourceText)) ||
    (!fields.tax?.rows?.length &&
      net != null &&
      fields.lines?.length > 0 &&
      Math.abs(lineSum - net) > 2);
  if (!needsLines) return fields;

  const meta = await sharp(image).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (!width || !height) return fields;

  const crop = await sharp(image)
    .extract({
      left: Math.floor(width * 0.06),
      top: Math.floor(height * 0.25),
      width: Math.floor(width * 0.88),
      height: Math.floor(height * 0.44),
    })
    .resize({ width: 2200 })
    .grayscale()
    .normalize()
    .threshold(145)
    .png()
    .toBuffer();

  const res = await recognizePage(crop, "11");
  const rowStrings = groupWordsIntoRows(res.words || []);
  const recovered = extractProfessionalLines(["Particulars", ...rowStrings]);
  if (!recovered.length) return fields;

  const recSum = recovered.reduce((s, l) => s + Number(l.amount || 0), 0);
  const betterCount = recovered.length > (fields.lines?.length || 0);
  const closerSum =
    net != null && Math.abs(recSum - net) + 1 < Math.abs(lineSum - net);
  if (betterCount || closerSum) {
    fields.lines = recovered;
  }
  return fields;
}
