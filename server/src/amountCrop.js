import sharp from "sharp";
import { recognizeCharset } from "./ocr.js";

const MONEY = /^(?:\d{1,3}(?:,\d{2,3})*|\d+)\.\d{2}$/;
const LOOKALIKE = { 0: "o", 1: "i", 2: "z", 5: "s", 6: "g", 8: "b" };

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function cleanerAmount(original, reread) {
  const prior = String(original || "").trim();
  const match = String(reread || "").match(/\d{1,3}(?:,\d{2,3})*\.\d{2}|\d+\.\d{2}/);
  if (!match) return null;
  const next = match[0];
  if (!MONEY.test(next) || next === prior || MONEY.test(prior)) return null;
  const priorDigits = prior.replace(/\D/g, "");
  if (priorDigits.length < 4 || priorDigits !== next.replace(/\D/g, "")) return null;
  return next;
}

export function cleanerToken(original, reread) {
  const prior = String(original || "").trim();
  const next = String(reread || "").replace(/[^A-Za-z0-9]/g, "");
  if (!prior || !next || prior.toLowerCase() === next.toLowerCase()) return null;
  if (prior.length < 2 || prior.length > 12 || next.length !== prior.length) return null;
  let gainedLetter = false;
  for (let index = 0; index < prior.length; index += 1) {
    const from = prior[index];
    const to = next[index];
    if (from.toLowerCase() === to.toLowerCase()) continue;
    if (LOOKALIKE[from] !== to.toLowerCase()) return null;
    gainedLetter = true;
  }
  return gainedLetter ? next : null;
}

export function replaceOnce(text, original, cleaner) {
  const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(original)}(?![A-Za-z0-9])`);
  return String(text).replace(pattern, cleaner);
}

async function readCrop(image, meta, word, whitelist) {
  const width = meta.width || 0;
  const height = meta.height || 0;
  const left = Math.max(0, Math.floor(word.x0 - 6));
  const top = Math.max(0, Math.floor(word.y0 - 8));
  const right = Math.min(width, Math.ceil(word.x1 + 8));
  const bottom = Math.min(height, Math.ceil(word.y1 + 8));
  if (right - left < 8 || bottom - top < 8) return "";

  const crop = await sharp(image)
    .extract({ left, top, width: right - left, height: bottom - top })
    .resize({ width: Math.max((right - left) * 4, 320), kernel: "lanczos3" })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();
  return recognizeCharset(crop, whitelist);
}

function needsAmount(word) {
  const token = String(word.text || "").trim();
  const digits = token.replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 12) return false;
  if (/^\d{4}$|^\d{6}$|^\d{8}$/.test(token)) return false;
  if (MONEY.test(token)) return false;
  return /\d/.test(token);
}

function needsToken(word) {
  const token = String(word.text || "").trim();
  return token.length >= 2
    && token.length <= 12
    && /[A-Za-z]/.test(token)
    && /\d/.test(token)
    && (word.confidence ?? 100) < 72;
}

export async function refineAmountReads(image, words, text) {
  let next = String(text || "");
  if (!image || !words?.length || !next.trim()) return next;

  const amounts = words.filter(needsAmount)
    .sort((a, b) => (a.confidence ?? 100) - (b.confidence ?? 100))
    .slice(0, 8);
  const mixed = words.filter(needsToken)
    .sort((a, b) => (a.confidence ?? 100) - (b.confidence ?? 100))
    .slice(0, 4);
  if (!amounts.length && !mixed.length) return next;

  const meta = await sharp(image).metadata();
  for (const word of amounts) {
    const read = await readCrop(image, meta, word, "0123456789.,");
    const cleaner = cleanerAmount(word.text, read);
    if (cleaner) next = replaceOnce(next, word.text, cleaner);
  }
  for (const word of mixed) {
    const read = await readCrop(image, meta, word, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789");
    const cleaner = cleanerToken(word.text, read);
    if (cleaner) next = replaceOnce(next, word.text, cleaner);
  }
  return next;
}
