import { refineAmountReads } from "./amountCrop.js";
import { extractCandidates } from "./candidates.js";
import { chooseRead, textFromWords } from "./chooseRead.js";
import {
  readItemBand,
  refineHeaderDate,
  refinePrintedInvoiceNumber,
  refineSparseTableLines,
} from "./pageRefine.js";
import { refineBuyerGstin } from "./buyerGstin.js";
import { refineHsnCodes } from "./hsnColumn.js";
import { mergeReadableLines } from "./mergeLines.js";
import { recognizePage, scorePage } from "./ocr.js";
import { gstinChecksumOk, parseInvoice, revalidateFields } from "./parseInvoice.js";
import { renderDocument } from "./renderPages.js";
import { loadMasterDataFromDb } from "./masterData.js";
import { loadTraining, summarizeTraining } from "./trainingStore.js";

const GENERIC_HEADER_WORDS = new Set([
  "TAX INVOICE",
  "SALES INVOICE",
  "INVOICE",
  "ORIGINAL FOR RECIPIENT",
  "ORIGINAL FOR BUYER",
  "DUPLICATE FOR TRANSPORTER",
  "COIMBATORE",
  "CHENNAI",
  "TAMIL NADU",
  "INDIA",
]);

function normAlphaNumWords(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function sameGstinOrPan(a, b) {
  const x = String(a || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const y = String(b || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!x || !y) return false;
  if (x === y) return true;
  // Same 10-char PAN (chars 2..12) e.g. noisy ABT MARUTI GSTIN 33AABCA8398BKZA vs 33AABCA8398K1ZA
  if (x.length >= 12 && y.length >= 12) {
    const panX = x.slice(2, 12);
    const panY = y.slice(2, 12);
    let diffs = 0;
    for (let i = 0; i < 10; i++) {
      if (panX[i] !== panY[i]) diffs++;
    }
    if (diffs <= 1) return true;
  }
  return false;
}

function cleanLegalTokens(value) {
  return normAlphaNumWords(value)
    .replace(/\b(?:ADVOCATE|ADVOCATES|CA|FCA|BSC|LLP|M\s*S|FOR|PVT|PRIVATE|LTD|LIMITED)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function findMasterSupplierInHeader(sourceText, masters, currentSupplierName) {
  const suppliers = masters?.suppliers || [];
  if (!suppliers.length) return null;
  const companyNorm = normAlphaNumWords(masters?.company?.name);
  const stopRe = /\b(bill\s*to|billed\s*to|ship\s*to|consignee|buyer|description\s+of|particulars|sl\.?\s*no)\b/i;
  const lines = String(sourceText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const stopIdx = lines.findIndex((l) => stopRe.test(l));
  const topLines = stopIdx > 0 ? lines.slice(0, stopIdx) : lines.slice(0, 18);
  const footerSigLines = lines
    .slice(-14)
    .filter((l) => /(?:m\/s|for\s+|advocate|legal|consult|chartered)/i.test(l));
  const emailParts = [...String(sourceText || "").matchAll(/([A-Z0-9._%+-]+)@[A-Z0-9.-]+\.[A-Z]{2,}/gi)]
    .map((m) => m[1].toUpperCase().replace(/[^A-Z]/g, ""))
    .filter((p) => p.length >= 6 && !p.includes("ABTMARUTI"));

  const headerLines = [...topLines, ...footerSigLines]
    .map((l) => normAlphaNumWords(l))
    .filter((l) => l.length >= 5 && !GENERIC_HEADER_WORDS.has(l) && (!companyNorm || !l.includes(companyNorm)));
  if (currentSupplierName) {
    const cur = normAlphaNumWords(currentSupplierName);
    if (cur.length >= 5 && !GENERIC_HEADER_WORDS.has(cur)) headerLines.unshift(cur);
  }
  if (!headerLines.length && !emailParts.length) return null;

  let bestMatch = null;
  let bestScore = 0;
  for (const sup of suppliers) {
    const sName = normAlphaNumWords(sup.name);
    const sCore = cleanLegalTokens(sup.name);
    const sCoreCompact = sCore.replace(/\s+/g, "");
    if (sName.length < 5 || (companyNorm && sName === companyNorm)) continue;
    for (const line of headerLines) {
      const lCore = cleanLegalTokens(line);
      let score = 0;
      if (line === sName || (sCore.length >= 6 && lCore === sCore)) score = 100;
      else if (line.includes(sName) && sName.length >= 6) score = 80;
      else if (sCore.length >= 8 && lCore.includes(sCore)) score = 78;
      else if (sName.includes(line) && line.length >= 8 && line.split(" ").length >= 1) score = 60;
      else if (sCore.length >= 8) {
        const coreTokens = sCore.split(" ").filter((t) => t.length >= 4);
        if (coreTokens.length >= 2 && coreTokens.every((t) => lCore.includes(t))) score = 75;
      }
      if (!score) continue;
      if (sup.gstin && gstinChecksumOk(sup.gstin)) score += 10;
      if (score > bestScore) {
        bestScore = score;
        bestMatch = sup;
      }
    }
    if (sCoreCompact.length >= 7 && emailParts.some((e) => e.includes(sCoreCompact) || sCoreCompact.includes(e))) {
      const eScore = sup.gstin && gstinChecksumOk(sup.gstin) ? 85 : 75;
      if (eScore > bestScore) {
        bestScore = eScore;
        bestMatch = sup;
      }
    }
  }
  return bestScore >= 60 ? bestMatch : null;
}

async function recoverSupplierFromDb(fields, sourceText) {
  let masters;
  try {
    masters = await loadMasterDataFromDb();
  } catch {
    return fields;
  }
  if (!masters?.dbConnected || !masters.suppliers?.length) return fields;

  let changed = false;
  const company = masters.company || {};
  const matched = findMasterSupplierInHeader(sourceText, masters, fields.supplier?.name);

  if (matched) {
    const curNameNorm = normAlphaNumWords(fields.supplier?.name);
    const matchedNorm = normAlphaNumWords(matched.name);
    if (!curNameNorm || curNameNorm.length < 4 || curNameNorm !== matchedNorm) {
      fields.supplier.name = matched.name;
      changed = true;
    }

    const supGstin = fields.supplier?.gstin || "";
    const supIsBuyer = company.gstin && sameGstinOrPan(supGstin, company.gstin);
    const supInvalid = !supGstin || !gstinChecksumOk(supGstin) || supIsBuyer;
    if (supInvalid && matched.gstin && gstinChecksumOk(matched.gstin)) {
      if (supIsBuyer && !fields.buyer?.gstin) {
        fields.buyer.gstin = company.gstin;
        fields.buyer.stateCode = company.stateCode || company.gstin.slice(0, 2);
      }
      fields.supplier.gstin = matched.gstin;
      fields.supplier.stateCode = matched.stateCode || matched.gstin.slice(0, 2);
      changed = true;
    }
  }

  if (company.gstin && (!fields.buyer?.gstin || !gstinChecksumOk(fields.buyer.gstin))) {
    const compactText = String(sourceText || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const companyPan = company.gstin.slice(2, 12);
    const companyWords = normAlphaNumWords(company.name);
    if ((companyPan && compactText.includes(companyPan)) || (companyWords && normAlphaNumWords(sourceText).includes(companyWords))) {
      fields.buyer.gstin = company.gstin;
      fields.buyer.stateCode = company.stateCode || company.gstin.slice(0, 2);
      changed = true;
    }
  }

  return changed ? revalidateFields(fields) : fields;
}

function isAnchor(page) {
  return page.score >= 4 || /tax\s*invoice|sales\s*invoice/i.test(page.text || "");
}

export function isContinuation(page) {
  const text = page.text || "";
  if (text.trim().length < 30) return false;
  if (/purchase\s*order/i.test(text) && !/sales\s*invoice|tax\s*invoice|description of goods/i.test(text)) return false;
  const signals = [/description of goods/i, /\bhsn\b/i, /\b(cgst|sgst|igst)\b/i, /continued/i, /quantity/i, /amount/i]
    .filter((pattern) => pattern.test(text)).length;
  const goodsRow = /(?:^|\n)\s*\d{4,8}\s+\S[^\n]{2,80}\d+\.\d{2}/.test(text);
  const moneyTotal = /sub\s*total|grand\s*total|nett?\s*(?:amount|amoi)|taxable/i.test(text) && /\d+\.\d{2}/.test(text);
  return signals >= 2 || goodsRow || moneyTotal || (page.score >= 4 && signals >= 1);
}

export async function extractInvoice(buffer, filename, mime) {
  let rendered;
  try {
    rendered = await renderDocument(buffer, filename, mime);
  } catch (error) {
    const failure = new Error("Could not open this file. Upload a PDF or a clear photo of the invoice.");
    failure.status = 400;
    failure.cause = error;
    throw failure;
  }

  const recognized = [];
  let anchorIndex = -1;
  let closed = false;
  for (const page of rendered.pages) {
    if (closed) {
      recognized.push({
        page: page.page,
        text: "",
        words: [],
        image: null,
        confidence: 0,
        mode: "skipped",
        score: 0,
        preview: page.preview,
        continuation: false,
      });
      continue;
    }
    const embedded = (page.text || "").trim();
    const embeddedScore = embedded ? scorePage(embedded) : 0;
    const useText = embeddedScore >= 4 || /tax\s*invoice|sales\s*invoice/i.test(embedded);
    const result = useText
      ? { text: embedded, words: [], confidence: 99, mode: "text", score: Math.max(embeddedScore, 4) }
      : await recognizePage(page.ocrImage, "6");
    const record = {
      page: page.page,
      text: result.text,
      words: result.words || [],
      image: page.ocrImage,
      confidence: result.confidence,
      mode: result.mode,
      score: result.score,
      preview: page.preview,
      continuation: false,
    };
    if (anchorIndex < 0 && isAnchor(record)) {
      anchorIndex = recognized.length;
    } else if (anchorIndex >= 0) {
      record.continuation = isContinuation(record);
      if (!record.continuation) closed = true;
    }
    recognized.push(record);
  }

  let bestIndex = anchorIndex >= 0 ? anchorIndex : 0;
  if (anchorIndex < 0) {
    recognized.forEach((page, index) => {
      if (page.score > recognized[bestIndex].score) bestIndex = index;
    });
  }
  const follow = recognized[bestIndex + 1];
  if (follow?.text && isContinuation(follow)) follow.continuation = true;

  let spareRead = "";
  if (recognized[bestIndex] && recognized[bestIndex].score < 10) {
    const alternate = await recognizePage(rendered.pages[bestIndex].ocrImage, "4");
    if (alternate.score > recognized[bestIndex].score) {
      recognized[bestIndex] = {
        ...recognized[bestIndex],
        text: alternate.text,
        words: alternate.words || [],
        confidence: alternate.confidence,
        mode: alternate.mode,
        score: alternate.score,
      };
    } else {
      spareRead = alternate.text || "";
    }
  }

  const best = recognized[bestIndex];
  const usedPages = recognized.filter((page, index) => index === bestIndex || page.continuation);
  for (const page of usedPages) {
    if (!page.image || page.mode === "text") continue;
    const candidates = [];
    const ordered = textFromWords(page.words);
    if (ordered && ordered !== page.text) {
      candidates.push({
        text: ordered,
        words: page.words,
        confidence: page.confidence,
        mode: page.mode,
        score: scorePage(ordered),
      });
    }
    if (page.confidence < 92) {
      const alternate = await recognizePage(page.image, "3");
      if (alternate?.text) candidates.push(alternate);
    }
    const chosen = chooseRead(page, candidates);
    if (chosen?.text && chosen.text !== page.text) {
      page.text = chosen.text;
      if (chosen.words?.length) page.words = chosen.words;
      page.confidence = chosen.confidence || page.confidence;
      page.mode = chosen.mode || page.mode;
      page.score = chosen.score || scorePage(chosen.text);
    }
  }
  for (const page of usedPages) {
    if (!page.image || page.confidence >= 64) continue;
    const other = page.page === best?.page && spareRead
      ? spareRead
      : page.mode === "4"
        ? ""
        : (await recognizePage(page.image, "4")).text;
    if (other) page.text = mergeReadableLines(page.text, other);
    page.text = await refineAmountReads(page.image, page.words, page.text);
  }
  for (const page of usedPages) {
    if (!page.image || page.confidence < 64) continue;
    page.text = await refineAmountReads(page.image, page.words, page.text);
  }
  for (const page of usedPages) {
    if (!page.image || !page.words?.length) continue;
    page.text = await refinePrintedInvoiceNumber(page.image, page.words, page.text);
  }
  const invoicePage = best?.page || 1;

  const rawText = recognized
    .map((page) => `----- Page ${page.page} -----\n${page.text.trim()}`)
    .join("\n\n");
  let sourceText = usedPages.some((page) => page.text.trim())
    ? usedPages.map((page) => page.text).filter(Boolean).join("\n\n")
    : rawText;
  const training = loadTraining();
  let fields = parseInvoice(sourceText, training);
  if ((!fields.lines.length || !fields.tax.rows.length) && best?.image && best.words?.length) {
    const extra = await readItemBand(best.image, best.words);
    if (extra.trim()) {
      sourceText = `${sourceText}\n${extra}`;
      fields = parseInvoice(sourceText, training);
    }
  }
  if (!fields.invoice?.date && best?.image) {
    await refineHeaderDate(best.image, fields);
  }
  if (best?.image && (!fields.lines.length || (!fields.tax?.rows?.length && fields.totals?.netAmount != null))) {
    await refineSparseTableLines(best.image, fields, sourceText);
  }
  fields = revalidateFields(fields);
  for (const page of usedPages) {
    if (!page.image) continue;
    if (!fields.buyer?.gstin) await refineBuyerGstin(page.image, page.words, fields);
    await refineHsnCodes(page.image, page.words, fields);
  }
  fields = await recoverSupplierFromDb(fields, sourceText);

  if (best && best.confidence < 55) {
    fields.warnings.unshift("The scan is hard to read. Check the separated fields against the invoice.");
  }
  if (!recognized.some((page) => page.score > 0)) {
    fields.warnings.unshift("No page looked like a tax invoice. Fields were read from the whole file.");
  }
  if (rendered.truncated) {
    fields.warnings.push("Only the first 5 pages were read.");
  }

  return {
    fileName: filename || "invoice",
    pageCount: rendered.pageCount,
    invoicePage,
    invoicePages: usedPages.map((page) => page.page),
    ocr: recognized.map((page) => ({
      page: page.page,
      confidence: page.confidence,
      mode: page.mode,
      score: scorePage(page.text),
      used: usedPages.some((item) => item.page === page.page),
    })),
    previews: recognized.map((page) => ({
      page: page.page,
      image: page.preview,
      used: usedPages.some((item) => item.page === page.page),
    })),
    rawText,
    sourceText,
    fields,
    candidates: extractCandidates(sourceText, fields),
    training: summarizeTraining(training),
  };
}
