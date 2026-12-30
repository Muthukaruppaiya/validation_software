import sharp from "sharp";
import { recognizeDigits } from "./ocr.js";

const VALID_LENGTHS = new Set([4, 6, 8]);

export function chooseHsnCode(read, previous) {
  const digits = String(read || "").replace(/\D/g, "");
  const prior = String(previous || "").replace(/\D/g, "");
  if (!digits) return null;
  if (prior && VALID_LENGTHS.has(prior.length)) return prior;

  const windows = [];
  for (const length of [8, 6, 4]) {
    for (let index = 0; index <= digits.length - length; index += 1) {
      windows.push(digits.slice(index, index + length));
    }
  }

  if (prior) {
    return windows.find((code) => code.endsWith(prior) && code.length > prior.length) || null;
  }
  return VALID_LENGTHS.has(digits.length) ? digits : windows[0] || null;
}

function digitsOf(text) {
  return String(text || "").replace(/\D/g, "");
}

function sameLine(a, b) {
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const height = Math.max(1, Math.min(a.y1 - a.y0, b.y1 - b.y0));
  return overlap > height * 0.35;
}

function findCodeWord(words, previous, used) {
  let match = -1;
  words.forEach((word, index) => {
    if (used.has(index) || match >= 0) return;
    const digits = digitsOf(word.text);
    if (digits.length >= 4 && (digits === previous || digits.includes(previous))) match = index;
  });
  return match;
}

async function readCodeCrop(image, width, height, box) {
  const left = Math.max(0, Math.floor(box.left));
  const top = Math.max(0, Math.floor(box.top));
  const right = Math.min(width, Math.ceil(box.right));
  const bottom = Math.min(height, Math.ceil(box.bottom));
  if (right - left < 12 || bottom - top < 12) return "";

  const crop = await sharp(image)
    .extract({ left, top, width: right - left, height: bottom - top })
    .resize({ width: Math.max((right - left) * 4, 280), kernel: "lanczos3" })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();
  return recognizeDigits(crop);
}

export async function refineHsnCodes(image, words, fields) {
  if (!image || !words?.length || !fields?.lines?.length) return fields;
  const meta = await sharp(image).metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (!width || !height) return fields;

  const used = new Set();
  for (let lineIndex = 0; lineIndex < fields.lines.length; lineIndex += 1) {
    const line = fields.lines[lineIndex];
    const previous = digitsOf(line.hsnSac);
    if (!previous || previous.length < 4 || VALID_LENGTHS.has(previous.length)) continue;

    const index = findCodeWord(words, previous, used);
    if (index < 0) continue;
    used.add(index);
    const word = words[index];
    const neighbor = words
      .filter((item, itemIndex) => itemIndex !== index && sameLine(item, word) && item.x1 <= word.x0 + 4)
      .sort((a, b) => b.x1 - a.x1)[0];
    const neighborIsBorder = neighbor && digitsOf(neighbor.text).length <= 1 && neighbor.text.trim().length <= 2;
    const left = neighbor && !neighborIsBorder ? neighbor.x1 + 2 : word.x0 - 90;

    const read = await readCodeCrop(image, width, height, {
      left,
      top: word.y0 - 8,
      right: word.x1 + 10,
      bottom: word.y1 + 8,
    });
    const code = chooseHsnCode(read, previous);
    if (!code) continue;

    line.hsnSac = code;
    const check = fields.checks?.find((item) => item.id === `hsn-${lineIndex}`);
    if (check) {
      check.label = `HSN ${code}`;
      check.status = "pass";
      check.detail = `${code} is an ${code.length}-digit code, re-read from the HSN column.`;
    }
  }

  return fields;
}
