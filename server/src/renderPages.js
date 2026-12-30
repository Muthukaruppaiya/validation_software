import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import sharp from "sharp";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const MAX_PAGES = 5;
const OCR_DPI = 200;

if (!globalThis.DOMMatrix) globalThis.DOMMatrix = DOMMatrix;
if (!globalThis.ImageData) globalThis.ImageData = ImageData;
if (!globalThis.Path2D) globalThis.Path2D = Path2D;

function isPdf(buffer, filename, mime) {
  if (mime === "application/pdf" || /\.pdf$/i.test(filename || "")) return true;
  return buffer.subarray(0, 5).toString("utf8").startsWith("%PDF");
}

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
    return { canvas, context: canvas.getContext("2d") };
  }

  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = Math.max(1, Math.ceil(width));
    canvasAndContext.canvas.height = Math.max(1, Math.ceil(height));
  }

  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
  }
}

async function prepareForOcr(png) {
  return sharp(png)
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 1 })
    .png()
    .toBuffer();
}

async function makePreview(png) {
  const jpeg = await sharp(png).resize({ width: 1000, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

async function fromImage(buffer) {
  const png = await sharp(buffer).rotate().png().toBuffer();
  return [
    {
      page: 1,
      ocrImage: await prepareForOcr(png),
      preview: await makePreview(png),
    },
  ];
}

function textFromItems(items) {
  const rows = [];
  for (const item of items || []) {
    if (!item.str || !item.str.trim()) continue;
    const y = item.transform[5];
    const x = item.transform[4];
    let row = rows.find((entry) => Math.abs(entry.y - y) <= 2);
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }
    row.items.push({ x, end: x + (item.width || item.str.length * 4), str: item.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      let text = "";
      let end = 0;
      for (const item of row.items) {
        if (text) text += item.x - end > 36 ? "  " : " ";
        text += item.str.trim();
        end = Math.max(end, item.end);
      }
      return text.trim();
    })
    .filter(Boolean)
    .join("\n");
}

async function fromPdf(buffer) {
  const canvasFactory = new NodeCanvasFactory();
  const doc = await getDocument({
    data: new Uint8Array(buffer),
    canvasFactory,
    disableWorker: true,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;

  const pageCount = doc.numPages;
  const limit = Math.min(pageCount, MAX_PAGES);
  const pages = [];

  for (let number = 1; number <= limit; number += 1) {
    const page = await doc.getPage(number);
    const viewport = page.getViewport({ scale: OCR_DPI / 72 });
    const canvasAndContext = canvasFactory.create(viewport.width, viewport.height);
    await page.render({
      canvasContext: canvasAndContext.context,
      viewport,
      canvasFactory,
    }).promise;
    const png = canvasAndContext.canvas.toBuffer("image/png");
    const content = await page.getTextContent();
    canvasFactory.destroy(canvasAndContext);
    pages.push({
      page: number,
      text: textFromItems(content.items),
      ocrImage: await prepareForOcr(png),
      preview: await makePreview(png),
    });
  }

  await doc.destroy();
  return { pages, pageCount, truncated: pageCount > MAX_PAGES };
}

export async function renderDocument(buffer, filename, mime) {
  if (isPdf(buffer, filename, mime)) return fromPdf(buffer);
  const pages = await fromImage(buffer);
  return { pages, pageCount: 1, truncated: false };
}
