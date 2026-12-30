import sharp from "sharp";
import { recognizePage } from "./ocr.js";
import { parseInvoice } from "./parseInvoice.js";

export function buyerGstinFromText(text, supplierGstin) {
  const parsed = parseInvoice(text);
  return [parsed.buyer?.gstin, parsed.supplier?.gstin].find((value) => value && value !== supplierGstin) || null;
}

function partyAnchor(words) {
  const named = words.find((word) => /^(consignee|billed)$/i.test(word.text));
  if (named) return named;
  const bill = words.find((word) => /^bill$/i.test(word.text));
  if (!bill) return null;
  const to = words.find(
    (word) => /^to$/i.test(word.text) && word.x0 >= bill.x0 - 8 && Math.abs(word.y0 - bill.y0) < 24
  );
  return to ? bill : null;
}

export async function refineBuyerGstin(image, words, fields) {
  if (!image || !words?.length || fields.buyer?.gstin) return;
  const anchor = partyAnchor(words);
  if (!anchor) return;
  const meta = await sharp(image).metadata();
  const top = Math.min((meta.height || 1) - 80, Math.max(0, Math.floor(anchor.y0 + 50)));
  const height = Math.min(150, (meta.height || 0) - top);
  const width = Math.max(1, Math.round((meta.width || 0) * 0.62));
  if (!meta.width || height < 40) return;
  const crop = await sharp(image)
    .extract({ left: 0, top, width, height })
    .resize({ width: Math.min(meta.width * 3, 3200) })
    .grayscale()
    .normalize()
    .sharpen()
    .png()
    .toBuffer();
  const read = await recognizePage(crop, "6");
  const gstin = buyerGstinFromText(read.text || "", fields.supplier?.gstin);
  if (!gstin) return;
  fields.buyer.gstin = gstin;
  fields.buyer.stateCode = gstin.slice(0, 2);
  const check = fields.checks?.find((item) => item.id === "buyer-gstin");
  if (check) {
    check.status = "pass";
    check.detail = gstin;
  }
  if (Array.isArray(fields.warnings)) {
    fields.warnings = fields.warnings.filter((warning) => !/buyer gstin/i.test(warning));
  }
}
