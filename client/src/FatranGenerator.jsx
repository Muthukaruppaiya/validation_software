import { useEffect, useMemo, useState } from "react";
import { DatabaseIcon, DownloadIcon, SendIcon } from "./Icons";
import SearchSuggestSelect from "./SearchSuggestSelect";
import {
  exportFatranExcelApi,
  fetchMasters,
  importGlExcelMasters,
  previewFatranApi,
  sendToManagerApprovalApi,
} from "./api";

const money = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function fmt(val) {
  if (val == null || val === "") return "";
  const n = Number(val);
  return Number.isFinite(n) ? money.format(n) : String(val);
}

export default function FatranGenerator({
  pdfFields,
  invoiceFileName = "",
  invoicePreviews = [],
  session = null,
  onSentForApproval,
  onNotify,
}) {
  const [masters, setMasters] = useState(null);
  const [glQuery, setGlQuery] = useState("");
  const [supplierQuery, setSupplierQuery] = useState("");
  const [options, setOptions] = useState({});
  const [employeeNote, setEmployeeNote] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [lastPdfKey, setLastPdfKey] = useState("");

  const pdfKey = pdfFields
    ? `${pdfFields.supplier?.gstin || ""}|${pdfFields.invoice?.number || ""}|${pdfFields.totals?.netAmount ?? ""}`
    : "";

  if (pdfKey && pdfKey !== lastPdfKey) {
    setLastPdfKey(pdfKey);
    setOptions({});
    setGlQuery("");
    setSupplierQuery("");
    setStatus("");
    setError("");
  }

  useEffect(() => {
    fetchMasters()
      .then((data) => setMasters(data))
      .catch((err) => setError(err.message || "Could not load master data."));
  }, []);

  useEffect(() => {
    if (!pdfFields) return;
    let cancelled = false;
    previewFatranApi({ pdfFields, options })
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
          setError("");
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Could not build FATRAN preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [pdfFields, options]);

  const glSorted = useMemo(() => {
    const all = masters?.glCodes || [];
    return [...all].sort((a, b) => {
      if (a.prefix === "PL" && b.prefix !== "PL") return -1;
      if (a.prefix !== "PL" && b.prefix === "PL") return 1;
      return a.code.localeCompare(b.code);
    });
  }, [masters]);

  const filteredGlCodes = useMemo(() => {
    const q = glQuery.trim().toLowerCase();
    if (!q) return glSorted.slice(0, 120);
    return glSorted
      .filter((g) => g.code.toLowerCase().includes(q) || g.description.toLowerCase().includes(q))
      .slice(0, 120);
  }, [glSorted, glQuery]);

  const filteredSuppliers = useMemo(() => {
    const all = masters?.suppliers || [];
    const q = supplierQuery.trim().toLowerCase();
    if (!q) return all.slice(0, 100);
    return all
      .filter((s) => s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || (s.gstin || "").toLowerCase().includes(q))
      .slice(0, 100);
  }, [masters, supplierQuery]);

  async function handleGlImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await importGlExcelMasters(file);
      if (res.masters) setMasters(res.masters);
      setStatus(`Stored ${res.summary.glCodesImported} PL & GL codes (${res.summary.plCount} PL, ${res.summary.glCount} GL) in PostgreSQL.`);
      if (onNotify) {
        onNotify({
          emoji: "💾",
          title: "GL/PL Master Saved!",
          detail: `${res.summary.glCodesImported} codes stored in PostgreSQL`,
          tone: "success",
        });
      }
      if (pdfFields) {
        const refreshed = await previewFatranApi({ pdfFields, options });
        setPreview(refreshed);
      }
    } catch (err) {
      setError(err.message || "Could not import GL Excel.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    if (!preview?.rows?.length) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const { blob, filename } = await exportFatranExcelApi({
        pdfFields,
        options,
        rows: preview.rows,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatus(`Downloaded ${filename} (${preview.rows.length} FATRAN rows).`);
      if (onNotify) {
        onNotify({
          emoji: "📊",
          title: "FATRAN Excel Downloaded!",
          detail: `${filename} (${preview.rows.length} rows)`,
          tone: "info",
        });
      }
    } catch (err) {
      setError(err.message || "Download failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendToManager() {
    if (!preview?.rows?.length) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const m = preview.meta || {};
      const safeBill = String(m.billNo || "VOUCHER").replace(/[^A-Za-z0-9_-]+/g, "_");
      const res = await sendToManagerApprovalApi({
        loginType: session?.loginType || "HO",
        storeCode: session?.storeCode || "HO",
        storeName: session?.storeName || "Head Office (HO)",
        sourceType: "FATRAN",
        supplierCode: m.supplierCode || "",
        supplierName: m.supplierName || pdfFields?.supplier?.name || "",
        supplierGstin: m.supplierGstin || pdfFields?.supplier?.gstin || "",
        billNo: m.billNo || "",
        billDate: m.billDate || "",
        expenseGl: m.expenseGlCode || "",
        taxableValue: m.taxableValue || 0,
        taxAmount: (m.cgst || 0) + (m.sgst || 0) + (m.igst || 0),
        tdsAmount: m.tdsAmount || 0,
        netAmount: m.netAmount || 0,
        invoiceFilename: invoiceFileName || "invoice.pdf",
        invoicePreviews,
        invoiceFields: pdfFields,
        excelFilename: `FATRAN_${safeBill || "VOUCHER"}.xls`,
        excelRows: preview.rows,
        submittedBy: session?.loginType === "STORE" ? `${session.storeCode} Employee` : "HO Employee",
        employeeNote,
      });
      setStatus(`Sent to Manager for Approval (${res.request.requestNo}) with Invoice Copy & FATRAN Excel attached.`);
      setEmployeeNote("");
      if (onNotify) {
        onNotify({
          emoji: "🚀",
          title: "Saved & Sent for Manager Approval!",
          detail: `${res.request.requestNo} · Invoice Copy & FATRAN Excel attached`,
          tone: "success",
        });
      }
      if (onSentForApproval) onSentForApproval(res.counts);
    } catch (err) {
      setError(err.message || "Could not send to Manager for approval.");
    } finally {
      setBusy(false);
    }
  }

  const meta = preview?.meta || {};
  const glCount = masters?.glCodes?.length || 0;

  return (
    <div className="voucher-stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">PDF → FATRAN Excel Converter</p>
            <h2>Generate FATRAN Upload Sheet (.xls)</h2>
            <p className="mapper-sub">
              {masters?.dbConnected
                ? `PostgreSQL · ${masters.suppliers.length} suppliers · ${glCount} GL/PL codes`
                : "PostgreSQL loading…"}
            </p>
          </div>
          <div className="actions-inline">
            <label className="tab file-tab with-ico">
              <DatabaseIcon size={14} />
              Import GL/PL Excel
              <input type="file" accept=".xls,.xlsx" onChange={handleGlImport} hidden />
            </label>
            <button
              type="button"
              className="secondary-btn small-btn with-ico"
              disabled={!preview?.rows?.length || busy}
              onClick={handleDownload}
            >
              <DownloadIcon size={14} />
              {busy ? "Generating…" : "Download FATRAN (.xls)"}
            </button>
            <button
              type="button"
              className="primary-btn small-btn with-ico"
              disabled={!preview?.rows?.length || busy}
              onClick={handleSendToManager}
            >
              <SendIcon size={14} />
              Send to Manager
            </button>
          </div>
        </div>

        {status && <p className="notice">{status}</p>}
        {error && <p className="error">{error}</p>}

        {preview && (
          <>
            {preview.suggestions?.length > 0 && (
              <div className="fatran-suggest">
                <span className="drop-kicker">Suggested PL / GL Codes from DB:</span>
                <div className="chip-row">
                  {preview.suggestions.slice(0, 6).map((item) => (
                    <button
                      type="button"
                      key={item.code}
                      className={meta.expenseGlCode === item.code ? "chip on" : "chip"}
                      onClick={() => setOptions((prev) => ({ ...prev, expenseGlCode: item.code }))}
                      title={item.description}
                    >
                      <strong>{item.code}</strong> · {item.description}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="v-grid-2">
              <div className="v-field">
                <span>Expense / PL GL Code ({glCount} in DB)</span>
                <SearchSuggestSelect
                  items={glSorted}
                  value={meta.expenseGlCode || ""}
                  query={glQuery}
                  onQueryChange={setGlQuery}
                  getCode={(g) => g.code}
                  getLabel={(g) => g.description}
                  getGstin={() => ""}
                  getExtra={(g) => g.prefix}
                  onChange={(code) => setOptions((prev) => ({ ...prev, expenseGlCode: code }))}
                  placeholder="Type GL/PL code or description (e.g. PL7543A, REPAIR)…"
                  emptyText="No matching GL/PL code in PostgreSQL."
                />
                <select
                  className="field-select"
                  value={meta.expenseGlCode || ""}
                  onChange={(e) => setOptions((prev) => ({ ...prev, expenseGlCode: e.target.value }))}
                >
                  {meta.expenseGlCode && !(filteredGlCodes.some((g) => g.code === meta.expenseGlCode)) && (
                    <option value={meta.expenseGlCode}>
                      {meta.expenseGlCode} · {meta.expenseGlDescription || "Selected"}
                    </option>
                  )}
                  {filteredGlCodes.map((g) => (
                    <option key={g.code} value={g.code}>
                      {g.code} · {g.description}
                    </option>
                  ))}
                </select>
              </div>

              <div className="v-field">
                <span>Supplier ACCODE ({meta.supplierMatchedInDb ? "Matched in DB" : "Pick Vendor"})</span>
                <SearchSuggestSelect
                  items={masters?.suppliers || []}
                  value={meta.supplierCode || ""}
                  query={supplierQuery}
                  onQueryChange={setSupplierQuery}
                  onChange={(code) => setOptions((prev) => ({ ...prev, supplierCode: code }))}
                  placeholder="Type supplier name, CL code, or GSTIN…"
                  emptyText="No matching supplier or GSTIN in PostgreSQL."
                />
                <select
                  className="field-select"
                  value={meta.supplierCode || ""}
                  onChange={(e) => setOptions((prev) => ({ ...prev, supplierCode: e.target.value }))}
                >
                  <option value="">-- Select Supplier --</option>
                  {meta.supplierCode && !filteredSuppliers.some((s) => s.code === meta.supplierCode) && (
                    <option value={meta.supplierCode}>
                      {meta.supplierCode} · {meta.supplierName}
                    </option>
                  )}
                  {filteredSuppliers.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} · {s.name} ({s.gstin || "No GSTIN"})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="v-grid-3">
              <label className="v-field">
                <span>Reference No (Bill No)</span>
                <input
                  type="text"
                  className="text-input"
                  value={options.billNo ?? meta.billNo ?? ""}
                  onChange={(e) => setOptions((prev) => ({ ...prev, billNo: e.target.value }))}
                />
              </label>
              <label className="v-field">
                <span>Ref Date (YYYY-MM-DD)</span>
                <input
                  type="text"
                  className="text-input"
                  value={options.billDate ?? meta.billDate ?? ""}
                  onChange={(e) => setOptions((prev) => ({ ...prev, billDate: e.target.value }))}
                  placeholder="2026-11-25"
                />
              </label>
              <label className="v-field">
                <span>
                  TDS Rate (%) · GL {meta.tdsGlCode || "GL1955"}
                  {meta.tdsReason ? ` · ${meta.tdsReason}` : ""}
                </span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  className="text-input"
                  value={options.tdsRate ?? meta.tdsPercent ?? 0}
                  onChange={(e) => setOptions((prev) => ({ ...prev, tdsRate: Number(e.target.value || 0) }))}
                />
                <div className="chip-row">
                  {[0, 1, 1.5, 2, 10].map((rate) => (
                    <button
                      type="button"
                      key={rate}
                      className={Number(options.tdsRate ?? meta.tdsPercent ?? 0) === rate ? "chip on" : "chip"}
                      onClick={() => setOptions((prev) => ({ ...prev, tdsRate: rate }))}
                    >
                      {rate === 0 ? "0% Off" : `${rate}%`}
                    </button>
                  ))}
                </div>
              </label>
            </div>

            <label className="v-field">
              <span>Reference Narration</span>
              <input
                type="text"
                className="text-input"
                value={options.reference ?? meta.reference ?? ""}
                onChange={(e) => setOptions((prev) => ({ ...prev, reference: e.target.value }))}
              />
            </label>
          </>
        )}
      </section>

      {preview && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>FATRAN Ledger Preview</h2>
            </div>
            <span className={meta.balanced ? "pill good" : "pill bad"}>
              Dr ₹{fmt(meta.totalDebit)} / Cr ₹{fmt(meta.totalCredit)} · {meta.balanced ? "BALANCED" : "UNBALANCED"}
            </span>
          </div>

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
                {preview.rows.map((row, idx) => (
                  <tr key={`${row.accode}-${idx}`}>
                    <td>
                      <strong>{row.accode}</strong>
                      {row.note && <span className="cell-sub">{row.note}</span>}
                    </td>
                    <td className="num">{fmt(row.debit)}</td>
                    <td className="num">{fmt(row.credit)}</td>
                    <td>{row.reference}</td>
                    <td>{row.referenceNo || "—"}</td>
                    <td>{row.refDate || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {preview && (
        <section className="card action-bar-card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Step 3 · Manager Approval Submission</p>
              <h2>Save &amp; Send Invoice Copy + FATRAN Excel to Manager</h2>
            </div>
            <span className="meta-pill">Bill {meta.billNo || "—"} · Net ₹{fmt(meta.netAmount)}</span>
          </div>
          <label className="v-field">
            <span>Note for Manager (optional)</span>
            <input
              type="text"
              className="text-input"
              value={employeeNote}
              onChange={(e) => setEmployeeNote(e.target.value)}
              placeholder="Any remark for Manager approval…"
            />
          </label>
          <div className="actions">
            <button
              type="button"
              className="secondary-btn with-ico"
              disabled={!preview?.rows?.length || busy}
              onClick={handleDownload}
            >
              <DownloadIcon size={15} />
              Download FATRAN (.xls)
            </button>
            <button
              type="button"
              className="primary-btn with-ico"
              disabled={!preview?.rows?.length || busy}
              onClick={handleSendToManager}
            >
              <SendIcon size={15} />
              Save &amp; Send to Manager for Approval
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
