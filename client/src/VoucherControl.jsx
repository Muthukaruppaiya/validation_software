import { useEffect, useMemo, useState } from "react";
import { DatabaseIcon, FileSpreadsheetIcon, RefreshIcon, SendIcon, ShieldCheckIcon } from "./Icons";
import SearchSuggestSelect from "./SearchSuggestSelect";
import {
  fetchMasters,
  importExcelMasters,
  importGlExcelMasters,
  parseLedgerExcelApi,
  parseLedgerTextApi,
  saveExpenseGlApi,
  saveSupplierApi,
  sendToManagerApprovalApi,
  submitVoucherApi,
  validateVoucherApi,
} from "./api";

const money = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function fmt(val) {
  if (val == null || val === "") return "—";
  const num = Number(val);
  return Number.isFinite(num) ? money.format(num) : String(val);
}

function normalizeVendorName(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|AND|CO|M\/S)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchSupplierFromPdf(suppliers, pdfFields) {
  if (!suppliers?.length || !pdfFields?.supplier) return null;
  const pdfGstin = String(pdfFields.supplier.gstin || "").trim().toUpperCase();
  if (pdfGstin) {
    const byGstin = suppliers.find((s) => s.gstin.toUpperCase() === pdfGstin);
    if (byGstin) return byGstin;
    const pdfPan = pdfGstin.length >= 12 ? pdfGstin.slice(2, 12) : "";
    if (pdfPan) {
      const byPan = suppliers.find((s) => s.pan && s.pan.toUpperCase() === pdfPan);
      if (byPan) return byPan;
    }
  }
  const pdfNameNorm = normalizeVendorName(pdfFields.supplier.name);
  if (pdfNameNorm.length >= 4) {
    const exactName = suppliers.find((s) => normalizeVendorName(s.name) === pdfNameNorm);
    if (exactName) return exactName;
    const pdfTokens = pdfNameNorm.split(" ").filter((t) => t.length >= 3);
    let best = null;
    let bestScore = 0;
    for (const s of suppliers) {
      const supNorm = normalizeVendorName(s.name);
      if (!supNorm) continue;
      if (supNorm.includes(pdfNameNorm) || pdfNameNorm.includes(supNorm)) return s;
      if (pdfTokens.length >= 2) {
        const hits = pdfTokens.filter((tok) => supNorm.includes(tok)).length;
        const score = hits / pdfTokens.length;
        if (score >= 0.75 && hits >= 2 && score > bestScore) {
          best = s;
          bestScore = score;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function emptyVoucher(pdfFields) {
  return {
    voucherNo: `V-${new Date().getFullYear()}-000001`,
    postingDate: new Date().toISOString().slice(0, 10),
    billType: "Tax invoice",
    supplierCode: "",
    supplierGstin: pdfFields?.supplier?.gstin || "",
    billNo: pdfFields?.invoice?.number || "",
    billDate: pdfFields?.invoice?.dateIso || "",
    irn: pdfFields?.invoice?.irn || "",
    expenseNatureCode: "",
    glCode: "",
    sacHsn: pdfFields?.lines?.[0]?.hsnSac || "",
    taxableValue: pdfFields?.totals?.subTotal ?? 0,
    gstRate: pdfFields?.tax?.rows?.[0]?.taxRatePercent ?? 18,
    cgst: pdfFields?.tax?.rows?.[0]?.cgstAmount ?? 0,
    sgst: pdfFields?.tax?.rows?.[0]?.sgstAmount ?? 0,
    igst: pdfFields?.tax?.rows?.[0]?.igstAmount ?? 0,
    rcm: Boolean(pdfFields?.invoice?.rcm),
    itcCategory: "Eligible",
    tdsSection: pdfFields?.tds?.section || "",
    tdsRate: pdfFields?.tds?.ratePercent ?? 0,
    tdsAmount: pdfFields?.tds?.amount ?? 0,
    placeOfSupply: pdfFields?.invoice?.placeOfSupply || pdfFields?.buyer?.stateCode || "33",
  };
}

export default function VoucherControl({
  pdfFields,
  pdfPreviews = [],
  invoiceFileName = "",
  importedVouchers = [],
  excelFileName = "",
  session = null,
  onBackToUpload,
  onSentForApproval,
  onNotify,
}) {
  const [masters, setMasters] = useState(null);
  const [selectedVoucherNo, setSelectedVoucherNo] = useState("");
  const [voucher, setVoucher] = useState(() => importedVouchers[0] || emptyVoucher(pdfFields));
  const [supplierFilter, setSupplierFilter] = useState("");
  const [report, setReport] = useState(null);
  const [activeTag, setActiveTag] = useState(null);
  const [showTagDetails, setShowTagDetails] = useState(false);
  const [mismatchContinued, setMismatchContinued] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerText, setLedgerText] = useState("");
  const [glRegName, setGlRegName] = useState("");
  const [newSupCode, setNewSupCode] = useState("");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonDraft, setJsonDraft] = useState(() => JSON.stringify(emptyVoucher(pdfFields), null, 2));
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [prevSyncKey, setPrevSyncKey] = useState("");

  const syncKey = importedVouchers.length
    ? `xl:${excelFileName}:${importedVouchers.map((v) => v.voucherNo).join(",")}:${pdfFields?.invoice?.number || ""}`
    : pdfFields && masters?.suppliers?.length && !selectedVoucherNo
      ? `pdf:${masters.suppliers.length}:${pdfFields.supplier?.gstin || ""}:${pdfFields.supplier?.name || ""}:${pdfFields.invoice?.number || ""}:${pdfFields.totals?.subTotal ?? ""}`
      : "";

  if (syncKey && syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    setMismatchContinued(false);
    if (importedVouchers.length) {
      const pdfBill = String(pdfFields?.invoice?.number || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      const match = pdfBill
        ? importedVouchers.find(
            (item) =>
              String(item.billNo || "")
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, "") === pdfBill
          )
        : null;
      const chosen = match || importedVouchers[0];
      setVoucher(chosen);
      setSelectedVoucherNo(chosen.voucherNo || "");
      setJsonDraft(JSON.stringify(chosen, null, 2));
      setStatusMessage(
        `Loaded Excel voucher ${chosen.billNo || chosen.voucherNo}${excelFileName ? ` from ${excelFileName}` : ""}.`
      );
    } else if (pdfFields && masters?.suppliers?.length) {
      const matchedSup = matchSupplierFromPdf(masters.suppliers, pdfFields);
      const next = {
        ...emptyVoucher(pdfFields),
        voucherNo: pdfFields.invoice?.number ? `V-${pdfFields.invoice.number}` : emptyVoucher(pdfFields).voucherNo,
        supplierCode: matchedSup?.code || "",
        supplierGstin: matchedSup?.gstin || pdfFields.supplier?.gstin || "",
      };
      setVoucher(next);
      setJsonDraft(JSON.stringify(next, null, 2));
      if (matchedSup) {
        setStatusMessage(`Auto-selected vendor ${matchedSup.code} · ${matchedSup.name} from PDF.`);
      }
    }
  }

  useEffect(() => {
    fetchMasters()
      .then((data) => {
        setMasters(data);
        if (data.dbConnected) {
          console.info(`[DB] Connected: ${data.suppliers?.length || 0} suppliers, ${data.taxGlRules?.length || 0} tax GL rules, ${data.tdsRules?.length || 0} TDS rules`);
        } else {
          console.warn(`[DB] Not connected: ${data.dbError || "check server/.env"}`);
        }
        const first = data.incomingVouchers?.[0] || null;
        if (first) {
          setSelectedVoucherNo(first.voucherNo);
          setVoucher(first);
          setJsonDraft(JSON.stringify(first, null, 2));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!voucher) return;
    let cancelled = false;
    validateVoucherApi({ voucher, pdfFields })
      .then((res) => {
        if (!cancelled) {
          setReport(res);
          setErrorMessage("");
        }
      })
      .catch((err) => {
        if (!cancelled) setErrorMessage(err.message || "Validation failed.");
      });
    return () => {
      cancelled = true;
    };
  }, [voucher, pdfFields]);

  useEffect(() => {
    if (activeTag == null) return;
    const onKey = (event) => {
      if (event.key === "Escape") setActiveTag(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTag]);

  const selectedSupplierCode = voucher?.supplierCode || "";
  const filteredSuppliers = useMemo(() => {
    const list = masters?.suppliers || [];
    const q = supplierFilter.trim().toLowerCase();
    const selected = selectedSupplierCode
      ? list.find((s) => s.code.toUpperCase() === String(selectedSupplierCode).toUpperCase())
      : null;
    const base = q
      ? list.filter(
          (s) =>
            s.code.toLowerCase().includes(q) ||
            s.name.toLowerCase().includes(q) ||
            s.gstin.toLowerCase().includes(q)
        )
      : list;
    const sliced = base.slice(0, 120);
    if (selected && !sliced.some((s) => s.code === selected.code)) {
      return [selected, ...sliced];
    }
    return sliced;
  }, [masters, supplierFilter, selectedSupplierCode]);

  if (!masters) return null;

  function selectIncoming(voucherNo) {
    setSelectedVoucherNo(voucherNo);
    const found =
      importedVouchers.find((item) => item.voucherNo === voucherNo) ||
      masters.incomingVouchers.find((item) => item.voucherNo === voucherNo);
    const next = found || emptyVoucher(pdfFields);
    setVoucher(next);
    setJsonDraft(JSON.stringify(next, null, 2));
    setStatusMessage("");
    setErrorMessage("");
  }

  function updateField(patch) {
    setStatusMessage("");
    setErrorMessage("");
    setVoucher((prev) => {
      const next = { ...prev, ...patch };
      setJsonDraft(JSON.stringify(next, null, 2));
      return next;
    });
  }

  function fillFromPdf() {
    if (!pdfFields) return;
    const matchedSup = matchSupplierFromPdf(masters.suppliers, pdfFields);
    const next = {
      ...emptyVoucher(pdfFields),
      voucherNo: voucher.voucherNo || `V-${new Date().getFullYear()}-000001`,
      supplierCode: matchedSup?.code || voucher.supplierCode || "",
      supplierGstin: matchedSup?.gstin || pdfFields.supplier?.gstin || "",
    };
    setVoucher(next);
    setJsonDraft(JSON.stringify(next, null, 2));
    setStatusMessage(
      matchedSup
        ? `Auto-selected vendor ${matchedSup.code} · ${matchedSup.name} from PDF.`
        : "Loaded fields from uploaded PDF into voucher."
    );
  }

  function onExpenseChange(expenseCode) {
    const exp = masters.expenseNatures.find((item) => item.code === expenseCode);
    if (!exp) {
      updateField({ expenseNatureCode: expenseCode });
      return;
    }
    const supplier = masters.suppliers.find((s) => s.code === voucher.supplierCode);
    const pos = voucher.placeOfSupply || pdfFields?.buyer?.stateCode || masters.company.stateCode;
    const intra = supplier && pos && supplier.stateCode === pos;
    const rate = exp.gstRates[0] ?? 18;
    const base = Number(voucher.taxableValue || 0);
    const cgst = intra ? Math.round(((base * (rate / 2)) / 100) * 100) / 100 : 0;
    const sgst = cgst;
    const igst = !intra ? Math.round(((base * rate) / 100) * 100) / 100 : 0;
    const tdsRate = supplier?.tdsExempt ? 0 : (supplier?.lowerTdsRate ?? exp.tdsRate ?? 0);
    const tdsAmount =
      exp.tdsSection && (!exp.tdsThreshold || base >= exp.tdsThreshold)
        ? Math.round(((base * tdsRate) / 100) * 100) / 100
        : 0;

    updateField({
      expenseNatureCode: exp.code,
      glCode: exp.glCode,
      sacHsn: exp.sacHsnCodes[0] || voucher.sacHsn || "",
      gstRate: rate,
      cgst,
      sgst,
      igst,
      rcm: exp.rcmRequired,
      itcCategory: exp.itcCategory,
      tdsSection: exp.tdsSection || "",
      tdsRate,
      tdsAmount,
    });
  }

  function applyJson() {
    try {
      const parsed = JSON.parse(jsonDraft);
      setVoucher(parsed);
      setJsonOpen(false);
      setStatusMessage("Loaded custom API voucher JSON.");
      setErrorMessage("");
    } catch {
      setErrorMessage("Invalid JSON format in API voucher payload.");
    }
  }

  async function handleExcelUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const res = await importExcelMasters(file);
      if (res.masters) setMasters(res.masters);
      setStatusMessage(
        `Imported ${res.summary.suppliersImported} suppliers, ${res.summary.taxGlRulesImported} tax GL rules, and ${res.summary.tdsRulesImported} TDS rules into PostgreSQL.`
      );
    } catch (err) {
      setErrorMessage(err.message || "Excel import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGlExcelUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const res = await importGlExcelMasters(file);
      if (res.masters) setMasters(res.masters);
      setStatusMessage(
        `Stored ${res.summary.glCodesImported} PL & GL codes (${res.summary.plCount} PL, ${res.summary.glCount} GL) in PostgreSQL.`
      );
    } catch (err) {
      setErrorMessage(err.message || "GL Excel import failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      if (action === "validate") {
        const res = await validateVoucherApi({ voucher, pdfFields });
        setReport(res);
        setStatusMessage(
          res.summary.hardStopCount === 0
            ? "Validation passed with 0 HARD STOP errors."
            : `Validation found ${res.summary.hardStopCount} HARD STOP error(s).`
        );
      } else {
        const res = await submitVoucherApi({
          voucher,
          pdfFields,
          action,
          overrideReason,
          loginType: session?.loginType || "HO",
          storeCode: session?.storeCode || "HO",
        });
        setReport(res.report);
        let msg = `${res.status} (${res.auditEntry.voucherNo})`;
        if (action === "submit") {
          const approvalRows = Array.isArray(voucher.ledgerRows) && voucher.ledgerRows.length
            ? voucher.ledgerRows
            : (res.report?.accounting?.lines || []).map((line) => ({
                accode: String(line.account || "").split(" · ")[0].trim(),
                debit: line.dr || null,
                credit: line.cr || null,
                reference: String(line.account || "").split(" · ")[1] || voucher.glCode || "VOUCHER",
                referenceNo: voucher.billNo || "",
                refDate: voucher.billDate || "",
              }));
          const aprRes = await sendToManagerApprovalApi({
            loginType: session?.loginType || "HO",
            storeCode: session?.storeCode || "HO",
            storeName: session?.storeName || "Head Office (HO)",
            sourceType: "VOUCHER_CONTROL",
            supplierCode: res.report?.computed?.supplier?.code || voucher.supplierCode || "",
            supplierName: res.report?.computed?.supplier?.name || pdfFields?.supplier?.name || "",
            supplierGstin: res.report?.computed?.supplier?.gstin || pdfFields?.supplier?.gstin || "",
            billNo: voucher.billNo || "",
            billDate: voucher.billDate || "",
            expenseGl: voucher.glCode || "",
            taxableValue: Number(voucher.taxableValue || 0),
            taxAmount: Number(voucher.cgst || 0) + Number(voucher.sgst || 0) + Number(voucher.igst || 0),
            tdsAmount: Number(voucher.tdsAmount || 0),
            netAmount: Number(res.report?.computed?.netPayable || voucher.taxableValue || 0),
            invoiceFilename: invoiceFileName || "invoice.pdf",
            invoicePreviews: pdfPreviews,
            invoiceFields: pdfFields,
            excelFilename: excelFileName || `${voucher.billNo || voucher.voucherNo || "VOUCHER"}.xls`,
            excelRows: approvalRows,
            validationSummary: res.report?.summary || null,
            submittedBy: session?.loginType === "STORE" ? `${session.storeCode} Employee` : "HO Employee",
            employeeNote: overrideReason || "",
          });
          msg = `${res.status} & Sent to Manager (${aprRes.request.requestNo}) with Invoice Copy & Excel.`;
          if (onNotify) {
            onNotify({
              emoji: "🚀",
              title: "Saved & Sent for Approval!",
              detail: `${aprRes.request.requestNo} · ${voucher.billNo || ""}`,
              tone: "success",
            });
          }
          if (onSentForApproval) onSentForApproval(aprRes.counts);
        } else if (action === "draft" && onNotify) {
          onNotify({
            emoji: "💾",
            title: "Bill Saved as Draft!",
            detail: `${voucher.billNo || res.auditEntry.voucherNo}`,
            tone: "info",
          });
        }
        setStatusMessage(msg);
        const freshMasters = await fetchMasters();
        setMasters(freshMasters);
      }
    } catch (err) {
      setErrorMessage(err.message || "Could not complete voucher action.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshDb() {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const freshMasters = await fetchMasters();
      setMasters(freshMasters);
      if (freshMasters.dbConnected) {
        setStatusMessage(`Connected to PostgreSQL (${freshMasters.suppliers.length} suppliers loaded).`);
      } else {
        setErrorMessage(`PostgreSQL not connected: ${freshMasters.dbError || "check server/.env"}`);
      }
    } catch (err) {
      setErrorMessage(err.message || "Could not refresh DB.");
    } finally {
      setBusy(false);
    }
  }

  async function handleParseLedgerText() {
    if (!ledgerText.trim()) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const res = await parseLedgerTextApi(ledgerText, { postingDate: voucher.postingDate });
      setVoucher(res.voucher);
      setJsonDraft(JSON.stringify(res.voucher, null, 2));
      setLedgerOpen(false);
      setStatusMessage(
        `Parsed ${res.voucher.ledgerRows?.length || 0} ledger lines (${res.voucher.supplierCode || "No vendor"} · GL ${res.voucher.glCode || "—"}).`
      );
    } catch (err) {
      setErrorMessage(err.message || "Could not parse ledger rows.");
    } finally {
      setBusy(false);
    }
  }

  async function handleParseLedgerExcel(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const res = await parseLedgerExcelApi(file);
      setVoucher(res.voucher);
      setJsonDraft(JSON.stringify(res.voucher, null, 2));
      setLedgerOpen(false);
      setStatusMessage(`Loaded ${res.voucher.ledgerRows?.length || 0} ledger lines from ${file.name}.`);
    } catch (err) {
      setErrorMessage(err.message || "Could not read ledger Excel.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePdfSupplier() {
    const code = newSupCode.trim().toUpperCase();
    const name = (pdfFields?.supplier?.name || "").trim();
    const gstin = (pdfFields?.supplier?.gstin || "").trim().toUpperCase();
    if (!code || !name) {
      setErrorMessage("Enter a supplier A/C code (e.g. CLL0099) to register.");
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await saveSupplierApi({ code, name, gstin, role: session?.role || "employee" });
      if (res.masters) setMasters(res.masters);
      updateField({ supplierCode: code, supplierGstin: gstin });
      setNewSupCode("");
      if (onNotify) {
        onNotify({
          emoji: "💾",
          title: "Supplier Registered in PostgreSQL!",
          detail: `${code} · ${name}`,
          tone: "success",
        });
      }
    } catch (err) {
      setErrorMessage(err.message || "Could not save supplier.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterGl() {
    if (!voucher.glCode) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const sacList = pdfFields?.lines?.map((l) => l.hsnSac).filter(Boolean) || (voucher.sacHsn ? [voucher.sacHsn] : []);
      const res = await saveExpenseGlApi({
        code: voucher.glCode,
        glCode: voucher.glCode,
        name: glRegName.trim() || voucher.ledgerSummary?.reference || voucher.glCode,
        glName: glRegName.trim() || voucher.ledgerSummary?.reference || voucher.glCode,
        sacHsnCodes: sacList,
        gstRates: [Number(voucher.gstRate || 18)],
        tdsSection: voucher.tdsSection || (voucher.tdsRate ? (Number(voucher.tdsRate) === 10 ? "194J" : "194C") : null),
        tdsRate: Number(voucher.tdsRate || 0),
        itcCategory: voucher.itcCategory || "Eligible",
        rcmRequired: Boolean(voucher.rcm),
        role: session?.role || "employee",
      });
      if (res.masters) setMasters(res.masters);
      setGlRegName("");
      setStatusMessage(`Saved GL ${voucher.glCode} to PostgreSQL Expense GL Master.`);
    } catch (err) {
      setErrorMessage(err.message || "Could not save GL rule.");
    } finally {
      setBusy(false);
    }
  }

  const isManager = session?.role === "manager";
  const supplier = report?.computed?.supplier || masters.suppliers.find((s) => s.code === voucher.supplierCode);
  const summary = report?.summary;
  const accounting = report?.accounting;
  const findings = report?.findings || [];
  const activeFinding = findings.find((item) => item.tag === activeTag) || null;
  const vendorCheck = report?.vendorCheck;
  const showMismatchGate = Boolean(
    importedVouchers.length > 0 && pdfFields && vendorCheck?.mismatch && !mismatchContinued
  );

  if (showMismatchGate) {
    return (
      <section className="card mismatch-gate">
        <div className="card-head">
          <div>
            <p className="eyebrow">Step 1 · Vendor Cross-Check Failed</p>
            <h2>Excel CL Code &amp; Invoice PDF Vendor Do Not Match</h2>
          </div>
          <span className="pill bad">MISMATCH</span>
        </div>

        <p className="error">{vendorCheck.reason}</p>

        <div className="v-grid-2">
          <div className="mismatch-box excel">
            <span className="drop-kicker">Excel Voucher ({excelFileName || "Imported"})</span>
            <strong>{vendorCheck.excel.code || "—"} · {vendorCheck.excel.name}</strong>
            <span className="mapper-sub">GSTIN: {vendorCheck.excel.gstin}</span>
          </div>
          <div className="mismatch-box pdf">
            <span className="drop-kicker">Uploaded Invoice PDF</span>
            <strong>
              {vendorCheck.pdf.matchedCode ? `${vendorCheck.pdf.matchedCode} · ` : ""}
              {vendorCheck.pdf.matchedName || vendorCheck.pdf.name}
            </strong>
            <span className="mapper-sub">
              PDF Name: {vendorCheck.pdf.name} · GSTIN: {vendorCheck.pdf.gstin}
            </span>
          </div>
        </div>

        <p className="mapper-sub">
          Click <strong>Check</strong> to return to the upload page and choose the correct Excel or PDF, or click{" "}
          <strong>Continue</strong> to proceed to validation anyway.
        </p>

        <div className="actions">
          <button
            type="button"
            className="secondary-btn"
            onClick={() => {
              if (onBackToUpload) onBackToUpload();
            }}
          >
            Check (Re-upload Files)
          </button>
          <button
            type="button"
            className="primary-btn"
            onClick={() => setMismatchContinued(true)}
          >
            Continue
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="voucher-stack">
      <section className="card voucher-header-card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Expense Bill Voucher</p>
            <h2>{voucher.voucherNo}</h2>
            <p className="mapper-sub">
              {masters.dbConnected
                ? `PostgreSQL · ${masters.suppliers.length} suppliers · ${masters.glCodes?.length || 0} GL/PL codes · ${masters.taxGlRules.length} GST GLs · ${masters.tdsRules.length} TDS rules`
                : `DB Offline: ${masters.dbError || "check server/.env"}`}
            </p>
          </div>
          <div className="voucher-badges">
            <span className={summary?.hardStopCount ? "pill bad" : "pill good"}>
              HARD STOP: {summary?.hardStopCount ?? 0}
            </span>
            <span className={summary?.warningCount ? "pill warn" : "pill good"}>
              WARNING: {summary?.warningCount ?? 0}
            </span>
            <span className="pill good">PASSED: {summary?.passedCount ?? 0}</span>
          </div>
        </div>

        <div className="voucher-toolbar">
          <label className="toolbar-field">
            <span>
              Voucher Source ({importedVouchers.length} Excel · {masters.incomingVouchers.length} API)
            </span>
            <select
              className="field-select"
              value={selectedVoucherNo}
              onChange={(e) => selectIncoming(e.target.value)}
            >
              <option value="">New / PDF-Matched Voucher…</option>
              {importedVouchers.map((item) => (
                <option key={`xl-${item.voucherNo}`} value={item.voucherNo}>
                  [Excel] {item.billNo || item.voucherNo} · {item.supplierCode || "No vendor"} · ₹{fmt(item.taxableValue)}
                </option>
              ))}
              {masters.incomingVouchers.map((item) => (
                <option key={item.voucherNo} value={item.voucherNo}>
                  {item.voucherNo} · {item.supplierCode} · Bill {item.billNo}
                </option>
              ))}
            </select>
          </label>
          <div className="toolbar-actions">
            {pdfFields && (
              <button type="button" className="tab" onClick={fillFromPdf}>
                Fill from PDF
              </button>
            )}
            <button type="button" className="tab with-ico" onClick={handleRefreshDb} disabled={busy}>
              <RefreshIcon size={14} />
              Refresh DB
            </button>
            <button type="button" className={ledgerOpen ? "tab on with-ico" : "tab with-ico"} onClick={() => setLedgerOpen((o) => !o)}>
              <FileSpreadsheetIcon size={14} />
              Paste Ledger
            </button>
            <label className="tab file-tab with-ico">
              <DatabaseIcon size={14} />
              Import Masters
              <input type="file" accept=".xls,.xlsx" onChange={handleExcelUpload} hidden />
            </label>
            <label className="tab file-tab with-ico">
              <DatabaseIcon size={14} />
              Import GL/PL Excel
              <input type="file" accept=".xls,.xlsx" onChange={handleGlExcelUpload} hidden />
            </label>
            <button type="button" className={jsonOpen ? "tab on" : "tab"} onClick={() => setJsonOpen((open) => !open)}>
              API JSON
            </button>
          </div>
        </div>

        {ledgerOpen && (
          <div className="json-box">
            <p className="mapper-sub">
              Paste rows directly from Excel (<code>ACCODE  DEBIT  CREDIT  REFERENCE  REFERENCE NO  REF DATE</code>) or upload an Excel voucher sheet.
            </p>
            <textarea
              rows={6}
              className="json-textarea"
              value={ledgerText}
              onChange={(e) => setLedgerText(e.target.value)}
              placeholder={"ACCODE\tDEBIT\tCREDIT\tREFERENCE\tREFERENCE NO\tREF DATE\nCLS0075\t11\t\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26\nGL1955\t\t11\tRS.1100 ADVERTISING MATERIAL\t26-1424\t25 Nov 26"}
            />
            <div className="actions-inline">
              <button type="button" className="primary-btn small-btn" disabled={!ledgerText.trim() || busy} onClick={handleParseLedgerText}>
                Parse &amp; Validate Ledger
              </button>
              <label className="tab file-tab">
                Upload Voucher (.xls/.xlsx)
                <input type="file" accept=".xls,.xlsx" onChange={handleParseLedgerExcel} hidden />
              </label>
            </div>
          </div>
        )}

        {jsonOpen && (
          <div className="json-box">
            <textarea
              rows={8}
              className="json-textarea"
              value={jsonDraft}
              onChange={(e) => setJsonDraft(e.target.value)}
            />
            <div className="actions-inline">
              <button type="button" className="primary-btn small-btn" onClick={applyJson}>
                Apply JSON payload
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Control Tags (Click any point to inspect or edit)</h2>
            <p className="mapper-sub">Click Point 1–10 to open its data, PDF comparison, and controls in a popup.</p>
          </div>
        </div>
        <div className="finding-list">
          {findings.map((item) => (
            <button
              type="button"
              key={`${item.tag}-${item.title}`}
              className={`finding-row finding-btn ${item.status}`}
              onClick={() => {
                setActiveTag(item.tag);
                setShowTagDetails(false);
              }}
            >
              <span className="tag-num">{item.tag}</span>
              <div className="finding-body">
                <div className="finding-head">
                  <strong>{item.title}</strong>
                  <span className={`level-badge ${item.level.toLowerCase().replace(/[^a-z]/g, "")}`}>
                    {item.level}
                  </span>
                </div>
                <p>{item.message}</p>
              </div>
              <span className="finding-right">
                <em className={`mark ${item.status}`}>
                  {item.status === "fail" ? "Blocked" : item.status === "warn" ? "Warning" : "OK"}
                </em>
                <span className="open-hint">Open</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="card action-bar-card">
        <div className="card-head">
          <h2>11 · Maker → Checker → Approver</h2>
          <span className="meta-pill">Net Payable: ₹{fmt(report?.computed?.netPayable)}</span>
        </div>
        {summary?.requiresWarningReason && (
          <label className="v-field">
            <span>Warning / override reason (required to submit)</span>
            <input
              type="text"
              className="value-input"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Enter reason for warning / GSTR-2B pending / override…"
            />
          </label>
        )}
        <div className="actions">
          <button type="button" className="secondary-btn with-ico" disabled={busy} onClick={() => runAction("validate")}>
            <ShieldCheckIcon size={15} />
            Validate
          </button>
          <button
            type="button"
            className="secondary-btn"
            disabled={busy || (summary?.hardStopCount || 0) > 0}
            onClick={() => runAction("draft")}
          >
            Save as draft
          </button>
          <button
            type="button"
            className="primary-btn with-ico"
            disabled={busy || (summary?.hardStopCount || 0) > 0}
            onClick={() => runAction("submit")}
          >
            <SendIcon size={15} />
            Submit for approval
          </button>
        </div>
        {errorMessage && <p className="error">{errorMessage}</p>}
        {statusMessage && <p className="notice">{statusMessage}</p>}
      </section>

      {activeTag != null && activeFinding && (
        <div className="busy-layer" role="dialog" aria-modal="true" aria-label={`Tag ${activeTag} details`} onClick={() => setActiveTag(null)}>
          <div className="tag-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="preview-modal-head">
              <div className="tag-modal-title">
                <span className={`tag-num ${activeFinding.status}`}>{activeFinding.tag}</span>
                <div>
                  <div className="finding-head">
                    <h2>{activeFinding.title}</h2>
                    <span className={`level-badge ${activeFinding.level.toLowerCase().replace(/[^a-z]/g, "")}`}>
                      {activeFinding.level}
                    </span>
                  </div>
                  <p className="mapper-sub">{activeFinding.message}</p>
                </div>
              </div>
              <div className="actions-inline">
                <button
                  type="button"
                  className={showTagDetails ? "tab on" : "tab"}
                  onClick={() => setShowTagDetails((v) => !v)}
                >
                  {showTagDetails ? "Hide Details" : "Details"}
                </button>
                <button
                  type="button"
                  className="tab"
                  disabled={activeTag <= 1}
                  onClick={() => {
                    setActiveTag((t) => Math.max(1, t - 1));
                    setShowTagDetails(false);
                  }}
                >
                  ← Prev
                </button>
                <button
                  type="button"
                  className="tab"
                  disabled={activeTag >= 10}
                  onClick={() => {
                    setActiveTag((t) => Math.min(10, t + 1));
                    setShowTagDetails(false);
                  }}
                >
                  Next →
                </button>
                <button
                  type="button"
                  className="ghost-btn small-btn"
                  onClick={() => {
                    setActiveTag(null);
                    setShowTagDetails(false);
                  }}
                >
                  Close
                </button>
              </div>
            </div>

            <div className="tag-modal-body">
              {showTagDetails && (
                <TagDetailsBox
                  tag={activeTag}
                  finding={activeFinding}
                  report={report}
                  voucher={voucher}
                  pdfFields={pdfFields}
                  supplier={supplier}
                  masters={masters}
                />
              )}
              {activeTag === 1 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <div className="v-field">
                      <span>Search &amp; Suggest Vendor (Name, A/C Code, or GSTIN)</span>
                      <SearchSuggestSelect
                        items={masters.suppliers}
                        value={voucher.supplierCode || ""}
                        query={supplierFilter}
                        onQueryChange={setSupplierFilter}
                        onChange={(code) => updateField({ supplierCode: code })}
                        placeholder={`Type letter or GSTIN (e.g. LOTUS or 33AA…) · ${masters.suppliers.length} DB`}
                        emptyText="No matching supplier or GSTIN in PostgreSQL."
                      />
                    </div>
                    <label className="v-field">
                      <span>Vendor (PostgreSQL master list)</span>
                      <select
                        className="field-select"
                        value={voucher.supplierCode || ""}
                        onChange={(e) => updateField({ supplierCode: e.target.value })}
                      >
                        <option value="">Select vendor ({masters.suppliers.length} in DB)…</option>
                        {filteredSuppliers.map((item) => (
                          <option key={item.code} value={item.code}>
                            {item.code} · {item.name} ({item.gstin || "No GSTIN"})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="v-locked">
                      <span>GSTIN · Status</span>
                      <strong>{supplier ? `${supplier.gstin || "—"} · ${supplier.gstinStatus}` : "Not in master"}</strong>
                    </div>
                    <div className="v-locked">
                      <span>State · PAN</span>
                      <strong>{supplier ? `${supplier.stateName || "—"} (${supplier.stateCode || "—"}) · ${supplier.pan || "—"}` : "—"}</strong>
                    </div>
                  </div>
                  {!supplier && (pdfFields?.supplier?.name || pdfFields?.supplier?.gstin) && (
                    isManager ? (
                      <div className="gl-save-bar">
                        <input
                          type="text"
                          className="value-input"
                          value={newSupCode}
                          onChange={(e) => setNewSupCode(e.target.value.toUpperCase())}
                          placeholder={`Add "${pdfFields.supplier.name || "Vendor"}" (${pdfFields.supplier.gstin || "No GSTIN"}) — enter CL code…`}
                        />
                        <button
                          type="button"
                          className="secondary-btn small-btn"
                          disabled={busy || !newSupCode.trim()}
                          onClick={handleSavePdfSupplier}
                        >
                          Save Supplier to DB
                        </button>
                      </div>
                    ) : (
                      <p className="manager-only-note">
                        PDF Vendor &ldquo;{pdfFields.supplier.name || "Vendor"}&rdquo; ({pdfFields.supplier.gstin || "No GSTIN"}) is not in PostgreSQL. Only <strong>Manager Role</strong> can add new Supplier Codes.
                      </p>
                    )
                  )}
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["Supplier GSTIN"]} />
                </div>
              )}

              {activeTag === 2 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <label className="v-field">
                      <span>Bill no.</span>
                      <input
                        type="text"
                        className="value-input"
                        value={voucher.billNo || ""}
                        onChange={(e) => updateField({ billNo: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>Bill date</span>
                      <input
                        type="date"
                        className="value-input"
                        value={voucher.billDate || ""}
                        onChange={(e) => updateField({ billDate: e.target.value })}
                      />
                    </label>
                  </div>
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["Bill No. / Date"]} />
                </div>
              )}

              {activeTag === 3 && (
                <div className="tag-detail-stack">
                  <label className="v-field">
                    <span>IRN (e-invoice 64-char)</span>
                    <input
                      type="text"
                      className="value-input"
                      value={voucher.irn || ""}
                      onChange={(e) => updateField({ irn: e.target.value })}
                      placeholder={supplier?.eInvoiceApplicable ? "64-char IRN mandatory for this vendor" : "Optional for non e-invoice vendor"}
                    />
                  </label>
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["IRN"]} />
                </div>
              )}

              {activeTag === 4 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <label className="v-field">
                      <span>Expense nature / TDS category</span>
                      <select
                        className="field-select"
                        value={voucher.expenseNatureCode || ""}
                        onChange={(e) => onExpenseChange(e.target.value)}
                      >
                        <option value="">Select registered GL / TDS rule…</option>
                        {masters.expenseNatures.map((item) => (
                          <option key={item.code} value={item.code}>
                            {item.name} (GL {item.glCode}{item.tdsRate ? ` · TDS ${item.tdsRate}%` : ""})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="v-field">
                      <span>GL code</span>
                      <input
                        type="text"
                        className="value-input"
                        value={voucher.glCode || ""}
                        onChange={(e) => updateField({ glCode: e.target.value })}
                      />
                    </label>
                  </div>
                  {report?.summary?.glUnregistered && voucher.glCode && (
                    isManager ? (
                      <div className="gl-save-bar">
                        <input
                          type="text"
                          className="value-input"
                          value={glRegName}
                          onChange={(e) => setGlRegName(e.target.value)}
                          placeholder={`Description for ${voucher.glCode} (e.g. Advertising Material)…`}
                        />
                        <button type="button" className="primary-btn small-btn" disabled={busy} onClick={handleRegisterGl}>
                          Save {voucher.glCode} to DB
                        </button>
                      </div>
                    ) : (
                      <p className="manager-only-note">
                        GL <strong>{voucher.glCode}</strong> is not in Expense GL Master. Only <strong>Manager Role</strong> can add new GL codes.
                      </p>
                    )
                  )}
                  <div className="v-grid-3">
                    <label className="v-field">
                      <span>SAC / HSN</span>
                      <input
                        type="text"
                        className="value-input"
                        value={voucher.sacHsn || ""}
                        onChange={(e) => updateField({ sacHsn: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>Taxable value (₹)</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.taxableValue ?? ""}
                        onChange={(e) => updateField({ taxableValue: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>GST rate %</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.gstRate ?? ""}
                        onChange={(e) => updateField({ gstRate: e.target.value })}
                      />
                    </label>
                  </div>
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["GL / Taxable / HSN"]} />
                </div>
              )}

              {activeTag === 5 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <div className="v-locked">
                      <span>Supply type (locked)</span>
                      <strong>{report?.computed?.supplyType || "—"}</strong>
                    </div>
                    <div className="v-locked">
                      <span>Supplier State → Place of Supply</span>
                      <strong>
                        {supplier?.stateCode || pdfFields?.supplier?.stateCode || "—"} →{" "}
                        {voucher.placeOfSupply || pdfFields?.buyer?.stateCode || masters.company.stateCode}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {activeTag === 6 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-3">
                    <label className="v-field">
                      <span>CGST ({report?.computed?.cgstGl || "GL7306"}) ₹</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.cgst ?? 0}
                        onChange={(e) => updateField({ cgst: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>SGST ({report?.computed?.sgstGl || "GL7307"}) ₹</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.sgst ?? 0}
                        onChange={(e) => updateField({ sgst: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>IGST ({report?.computed?.igstGl || "GL7308"}) ₹</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.igst ?? 0}
                        onChange={(e) => updateField({ igst: e.target.value })}
                      />
                    </label>
                  </div>
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["GST Total"]} />
                </div>
              )}

              {activeTag === 7 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <div className="v-locked">
                      <span>ITC Category (locked)</span>
                      <strong>{report?.computed?.expectedItcCategory || voucher.itcCategory || "—"}</strong>
                    </div>
                    <div className="v-locked">
                      <span>GSTR-2B Status</span>
                      <strong>{report?.computed?.gstr2bMatched ? "Matched ✓" : "Pending"}</strong>
                    </div>
                  </div>
                </div>
              )}

              {activeTag === 8 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-2">
                    <div className="v-locked">
                      <span>RCM Flag (locked)</span>
                      <strong>{report?.computed?.expectedRcm ? "Yes (locked)" : "No (forward charge)"}</strong>
                    </div>
                    <div className="v-locked">
                      <span>PDF Reverse Charge</span>
                      <strong>
                        {pdfFields?.invoice?.rcm === true
                          ? "Yes"
                          : pdfFields?.invoice?.rcm === false
                            ? "No"
                            : "Not printed on PDF"}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {activeTag === 9 && (
                <div className="tag-detail-stack">
                  <div className="v-grid-3">
                    <label className="v-field">
                      <span>TDS Section</span>
                      <input
                        type="text"
                        className="value-input"
                        value={voucher.tdsSection || ""}
                        onChange={(e) => updateField({ tdsSection: e.target.value })}
                        placeholder="e.g. 194C / 194J"
                      />
                    </label>
                    <label className="v-field">
                      <span>TDS Rate %</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.tdsRate ?? 0}
                        onChange={(e) => updateField({ tdsRate: e.target.value })}
                      />
                    </label>
                    <label className="v-field">
                      <span>TDS Amount ({report?.computed?.tdsGl || "GL1955"}) ₹</span>
                      <input
                        type="number"
                        className="value-input"
                        value={voucher.tdsAmount ?? 0}
                        onChange={(e) => updateField({ tdsAmount: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="v-locked highlight">
                    <span>Net payable to vendor</span>
                    <strong>₹{fmt(report?.computed?.netPayable)}</strong>
                  </div>
                  <ComparisonSnippet comparisons={report?.comparisons} fields={["TDS / Net Payable", "Vendor Gross Credit"]} />
                </div>
              )}

              {activeTag === 10 && (
                <div className="tag-detail-stack">
                  <label className="v-field">
                    <span>Posting date</span>
                    <input
                      type="date"
                      className="value-input"
                      value={voucher.postingDate || ""}
                      onChange={(e) => updateField({ postingDate: e.target.value })}
                    />
                  </label>
                  {accounting && (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Account</th>
                            <th className="num">Dr ₹</th>
                            <th className="num">Cr ₹</th>
                          </tr>
                        </thead>
                        <tbody>
                          {accounting.lines.map((line, index) => (
                            <tr key={`${line.account}-${index}`}>
                              <td>
                                {line.account}
                                {line.detail ? ` (${line.detail})` : ""}
                              </td>
                              <td className="num">{line.dr ? fmt(line.dr) : ""}</td>
                              <td className="num">{line.cr ? fmt(line.cr) : ""}</td>
                            </tr>
                          ))}
                          <tr className="total-row">
                            <td><strong>Total (Dr = Cr)</strong></td>
                            <td className="num"><strong>{fmt(accounting.totalDr)}</strong></td>
                            <td className="num"><strong>{fmt(accounting.totalCr)}</strong></td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                  {voucher.ledgerRows?.length > 0 && (
                    <details className="raw">
                      <summary>Imported Excel Rows ({voucher.ledgerRows.length})</summary>
                      <div className="table-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th>ACCODE</th>
                              <th className="num">DEBIT</th>
                              <th className="num">CREDIT</th>
                              <th>REFERENCE</th>
                              <th>REFERENCE NO</th>
                              <th>REF DATE</th>
                            </tr>
                          </thead>
                          <tbody>
                            {voucher.ledgerRows.map((row, idx) => (
                              <tr key={`${row.accode}-${idx}`}>
                                <td><strong>{row.accode}</strong></td>
                                <td className="num">{row.debit ? fmt(row.debit) : ""}</td>
                                <td className="num">{row.credit ? fmt(row.credit) : ""}</td>
                                <td>{row.reference}</td>
                                <td>{row.referenceNo}</td>
                                <td>{row.refDate}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TagDetailsBox({ tag, finding, report, voucher, pdfFields, supplier, masters }) {
  const detailsByTag = {
    1: {
      rule: "Supplier must exist in PostgreSQL master list with Active GSTIN and valid 10-char PAN, matching the PDF supplier GSTIN.",
      compared: `Voucher: ${voucher.supplierCode || "None"} (${supplier?.gstin || "—"}) · PDF GSTIN: ${pdfFields?.supplier?.gstin || "Not read"} · Status: ${supplier?.gstinStatus || "Missing"}`,
      action:
        finding.status === "pass"
          ? "No action needed. Supplier verified in PostgreSQL."
          : "Select the matching Active supplier from the PostgreSQL master dropdown or update the supplier GSTIN in the master.",
    },
    2: {
      rule: "Blocks duplicate (vendor + normalized bill no. + FY) including cancelled bills; warns if another bill has the same vendor, date, and amount.",
      compared: `Voucher Bill: ${voucher.billNo || "—"} (${voucher.billDate || "—"}) · PDF Bill: ${pdfFields?.invoice?.number || "Not read"} (${pdfFields?.invoice?.dateIso || "Not read"})`,
      action:
        finding.status === "warn"
          ? "Warning: Verify this is not a duplicate entry for the same date and amount, then enter a reason in Section 11 before submitting."
          : finding.status === "fail"
            ? "Correct the Bill No. / Bill Date to match the PDF or remove the duplicate bill."
            : "No duplicate found and bill details match.",
    },
    3: {
      rule: "64-character hex IRN is mandatory for e-invoice-enabled vendors and must be unique and match the PDF IRN.",
      compared: `Voucher IRN: ${voucher.irn ? `${voucher.irn.slice(0, 16)}… (${voucher.irn.length} chars)` : "None"} · PDF IRN: ${pdfFields?.invoice?.irn ? `${pdfFields.invoice.irn.slice(0, 16)}…` : "Not printed"}`,
      action:
        finding.status === "pass"
          ? "IRN requirement satisfied."
          : "Enter the exact 64-character IRN from the invoice PDF.",
    },
    4: {
      rule: "Expense GL / Expense Nature drives expected HSN/SAC, GST rate, TDS, ITC, and RCM. Taxable value must match PDF Sub total within ₹1.",
      compared: `Voucher GL: ${voucher.glCode || "—"} · Taxable ₹${fmt(voucher.taxableValue)} · PDF Sub total: ₹${fmt(pdfFields?.totals?.subTotal)} · PDF HSN: ${pdfFields?.lines?.[0]?.hsnSac || "Not read"}`,
      action:
        finding.status === "warn"
          ? report?.summary?.glUnregistered
            ? `Warning: GL ${voucher.glCode} is not saved in PostgreSQL Expense GL Master yet. Click "Save ${voucher.glCode} to DB" below or verify the GL code and add a reason before submitting.`
            : "Warning: SAC/HSN or GST rate differs from the GL master rule. Verify and enter a warning reason in Section 11."
          : finding.status === "fail"
            ? "Fix the GL code or Taxable value so it matches the PDF Sub total."
            : "Expense GL and taxable value verified.",
    },
    5: {
      rule: "Vendor state vs. Place of Supply automatically locks CGST + SGST (intra-state) or IGST (inter-state).",
      compared: `Supply Type: ${report?.computed?.supplyType || "—"} · Supplier State: ${supplier?.stateCode || "—"} · Place of Supply: ${voucher.placeOfSupply || masters?.company?.stateCode || "—"}`,
      action:
        finding.status === "pass"
          ? "Tax heads match supply type."
          : "Remove disallowed tax heads (e.g., IGST on intra-state or CGST/SGST on inter-state).",
    },
    6: {
      rule: "Entered CGST/SGST/IGST must match system calculation within ₹1 (CGST must equal SGST) and match the PDF tax total.",
      compared: `Entered: C ₹${fmt(voucher.cgst)}, S ₹${fmt(voucher.sgst)}, I ₹${fmt(voucher.igst)} · Expected: C ₹${fmt(report?.computed?.expectedCgst)}, S ₹${fmt(report?.computed?.expectedSgst)}, I ₹${fmt(report?.computed?.expectedIgst)} · PDF Tax: ₹${fmt(pdfFields?.totals?.taxAmount)}`,
      action:
        finding.status === "pass"
          ? "GST amounts match rate and PDF."
          : "Update CGST, SGST, or IGST amounts to match the expected calculation and PDF.",
    },
    7: {
      rule: "ITC category (Eligible / Blocked Sec 17(5) / RCM) is locked by Expense Nature; ITC is held with a warning until matched in GSTR-2B.",
      compared: `Expected ITC: ${report?.computed?.expectedItcCategory || "Eligible"} · GSTR-2B: ${report?.computed?.gstr2bMatched ? "Matched ✓" : "Pending"}`,
      action:
        finding.status === "warn"
          ? "Warning: This bill is not yet reflected in GSTR-2B (or is RCM pending cash payment). Enter a confirmation/override reason in Section 11 to submit."
          : finding.status === "fail"
            ? "Reset ITC category to match the Expense Nature rule."
            : "ITC eligible and matched in GSTR-2B.",
    },
    8: {
      rule: "RCM flag is locked by Expense Nature / PDF Reverse Charge indicator. Under RCM, pay vendor base only.",
      compared: `Voucher RCM: ${voucher.rcm ? "Yes" : "No"} · Expected RCM: ${report?.computed?.expectedRcm ? "Yes" : "No"} · PDF RCM: ${pdfFields?.invoice?.rcm === true ? "Yes" : pdfFields?.invoice?.rcm === false ? "No" : "Not printed"}`,
      action:
        finding.status === "pass"
          ? "RCM flag is compliant."
          : "Correct the RCM setting to match the Expense Nature / PDF Reverse Charge requirement.",
    },
    9: {
      rule: "TDS section, rate, and amount are derived from PERCENTAGE/GL rules or PAN 4th character (1% Individual/HUF, 2% Company/Firm under 194C) and credited to TDS GL.",
      compared: `Entered: ${voucher.tdsSection || "None"} ${voucher.tdsRate || 0}% ₹${fmt(voucher.tdsAmount)} (${report?.computed?.tdsGl || "GL1955"}) · Expected: ${report?.computed?.expectedTdsSection || "None"} ${report?.computed?.expectedTdsRate || 0}% ₹${fmt(report?.computed?.expectedTdsAmount)}`,
      action:
        finding.status === "pass"
          ? "TDS calculation and TDS GL posting verified."
          : "Adjust TDS section, rate, or amount to match the system rule and ensure vendor TDS debit equals GL1955 credit.",
    },
    10: {
      rule: "Posting period must be open in PostgreSQL company settings, and total Debits must equal total Credits (Dr = Cr).",
      compared: `Posting Date: ${voucher.postingDate || "—"} · Total Dr: ₹${fmt(report?.accounting?.totalDr)} · Total Cr: ₹${fmt(report?.accounting?.totalCr)}`,
      action:
        finding.status === "pass"
          ? "Posting period is open and entry is balanced."
          : "Use an open posting period or balance the Debit and Credit amounts.",
    },
  };

  const info = detailsByTag[tag] || {
    rule: finding.title,
    compared: finding.message,
    action: "Review the values below.",
  };

  return (
    <div className={`tag-details-box ${finding.status}`}>
      <div className="tag-details-row">
        <strong>Why this status appeared:</strong>
        <span>{finding.message}</span>
      </div>
      <div className="tag-details-row">
        <strong>Control rule:</strong>
        <span>{info.rule}</span>
      </div>
      <div className="tag-details-row">
        <strong>Values checked:</strong>
        <span>{info.compared}</span>
      </div>
      <div className="tag-details-row">
        <strong>Recommended action:</strong>
        <span>{info.action}</span>
      </div>
    </div>
  );
}

function ComparisonSnippet({ comparisons, fields }) {
  const rows = (comparisons || []).filter((c) => fields.includes(c.field));
  if (!rows.length) return null;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Field</th>
            <th>Voucher / Excel</th>
            <th>Uploaded PDF</th>
            <th>Expected Rule</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.field}>
              <td><strong>{row.field}</strong></td>
              <td>{row.apiValue}</td>
              <td>{row.pdfValue}</td>
              <td>{row.expectedValue}</td>
              <td>
                <em className={`mark ${row.status}`}>
                  {row.status === "fail" ? "Mismatch" : row.status === "warn" ? "Warning" : "OK"}
                </em>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
