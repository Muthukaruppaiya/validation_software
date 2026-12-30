import fs from "node:fs";
import path from "node:path";
import { extractInvoice } from "./extractInvoice.js";
import { closeWorker } from "./ocr.js";

const filePath = process.argv[2];
if (!filePath) {
  console.error("Usage: npm run extract -w server -- <invoice.pdf>");
  process.exit(1);
}

const absolute = path.resolve(filePath);
const buffer = fs.readFileSync(absolute);
const mime = /\.pdf$/i.test(absolute) ? "application/pdf" : "application/octet-stream";
const result = await extractInvoice(buffer, path.basename(absolute), mime);
const { previews, ...printable } = result;
console.log(JSON.stringify({ ...printable, previewCount: previews.length }, null, 2));
await closeWorker();
