import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorker } from "tesseract.js";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cachePath = path.join(rootDir, ".cache");

let workerPromise;
let queue = Promise.resolve();

function scoreText(text) {
  let score = 0;
  if (/tax\s*invoice/i.test(text)) score += 4;
  if (/gstin/i.test(text)) score += 3;
  if (/invoice\s*no/i.test(text)) score += 2;
  if (/\b(cgst|sgst|igst)\b/i.test(text)) score += 2;
  if (/\d{2}[A-Z]{5}\d{4}/i.test(text)) score += 3;
  if (/nett?\s*amount|sub\s*total/i.test(text)) score += 1;
  return score;
}

async function getWorker() {
  if (!workerPromise) {
    fs.mkdirSync(cachePath, { recursive: true });
    workerPromise = createWorker("eng", 1, {
      cachePath,
      errorHandler: (error) => {
        console.error("OCR worker:", error);
      },
    });
  }
  return workerPromise;
}

async function recognizeWithMode(image, mode) {
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_pageseg_mode: mode,
    preserve_interword_spaces: "1",
    user_defined_dpi: "200",
  });
  const { data } = await worker.recognize(image);
  const text = data.text || "";
  const words = (data.words || [])
    .filter((word) => word?.text && word.bbox)
    .map((word) => ({
      text: String(word.text).trim(),
      confidence: typeof word.confidence === "number" ? word.confidence : 0,
      x0: word.bbox.x0,
      y0: word.bbox.y0,
      x1: word.bbox.x1,
      y1: word.bbox.y1,
    }))
    .filter((word) => word.text);
  return {
    text,
    words,
    confidence: Math.round(data.confidence || 0),
    mode,
    score: scoreText(text),
  };
}

async function recognizeDigitsNow(image) {
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_pageseg_mode: "7",
    tessedit_char_whitelist: "0123456789",
    user_defined_dpi: "300",
  });
  try {
    const { data } = await worker.recognize(image);
    return data.text || "";
  } finally {
    await worker.setParameters({
      tessedit_char_whitelist: "",
      tessedit_pageseg_mode: "6",
      preserve_interword_spaces: "1",
      user_defined_dpi: "200",
    });
  }
}

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => {},
    () => {}
  );
  return run;
}

export function recognizePage(image, mode = "6") {
  return enqueue(() => recognizeWithMode(image, mode));
}

export function recognizeDigits(image) {
  return enqueue(() => recognizeDigitsNow(image));
}

async function recognizeCharsetNow(image, whitelist) {
  const worker = await getWorker();
  await worker.setParameters({
    tessedit_pageseg_mode: "7",
    tessedit_char_whitelist: whitelist,
    user_defined_dpi: "300",
  });
  try {
    const { data } = await worker.recognize(image);
    return data.text || "";
  } finally {
    await worker.setParameters({
      tessedit_char_whitelist: "",
      tessedit_pageseg_mode: "6",
      preserve_interword_spaces: "1",
      user_defined_dpi: "200",
    });
  }
}

export function recognizeCharset(image, whitelist) {
  return enqueue(() => recognizeCharsetNow(image, whitelist));
}

export function scorePage(text) {
  return scoreText(text);
}

export async function closeWorker() {
  if (!workerPromise) return;
  const worker = await workerPromise;
  workerPromise = null;
  await worker.terminate();
}
