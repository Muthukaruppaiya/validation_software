import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftIcon,
  BuildingIcon,
  CheckCircleIcon,
  ClockIcon,
  DownloadIcon,
  ExpandIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  PlusCircleIcon,
  RefreshIcon,
  SearchIcon,
  StoreIcon,
  XCircleIcon,
} from "./Icons";
import { exportFatranExcelApi, fetchApprovalsApi, reviewApprovalApi } from "./api";

const money = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function fmt(val) {
  if (val == null || val === "") return "";
  const n = Number(val);
  return Number.isFinite(n) ? money.format(n) : String(val);
}

function fmtDateTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusPillClass(status) {
  if (status === "Approved") return "pill good";
  if (status === "Rejected") return "pill bad";
  return "pill warn";
}

export default function ManagerApproval({ session, onCountsChange, onNotify, onOpenMasters }) {
  const loginType = session?.loginType || "HO";
  const storeCode = session?.storeCode || "HO";
  const storeName = session?.storeName || "Head Office (HO)";

  const [filter, setFilter] = useState("Pending Approval");
  const [search, setSearch] = useState("");
  const [requests, setRequests] = useState([]);
  const [counts, setCounts] = useState({ total: 0, pending: 0, approved: 0, rejected: 0, pendingValue: 0 });
  const [selectedId, setSelectedId] = useState(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [zoomCopy, setZoomCopy] = useState(false);
  const [managerNote, setManagerNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refreshQueue(activeFilter = filter, resetSelection = false) {
    setBusy(true);
    setError("");
    try {
      const data = await fetchApprovalsApi({
        status: activeFilter === "ALL" ? "" : activeFilter,
        loginType,
        storeCode,
      });
      setRequests(data.requests || []);
      if (data.counts) {
        setCounts(data.counts);
        if (onCountsChange) onCountsChange(data.counts);
      }
      if (resetSelection) {
        setSelectedId(null);
        setPageIdx(0);
        setManagerNote("");
      }
    } catch (err) {
      setError(err.message || "Could not load approval requests.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchApprovalsApi({
      status: filter === "ALL" ? "" : filter,
      loginType,
      storeCode,
    })
      .then((data) => {
        if (cancelled) return;
        setRequests(data.requests || []);
        if (data.counts) {
          setCounts(data.counts);
          if (onCountsChange) onCountsChange(data.counts);
        }
        setSelectedId(null);
        setPageIdx(0);
        setManagerNote("");
        setError("");
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Could not load approval requests.");
      });
    return () => {
      cancelled = true;
    };
  }, [filter, loginType, storeCode, onCountsChange]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) =>
      [r.requestNo, r.supplierCode, r.supplierName, r.billNo, r.expenseGl]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [requests, search]);

  const selected = selectedId != null ? requests.find((r) => r.id === selectedId) || null : null;
  const previews = selected?.invoicePreviews || [];
  const activePreview = previews[pageIdx] || previews[0] || null;
  const rows = selected?.excelRows || [];
  const totalDr = rows.reduce((s, r) => s + Number(r.debit || 0), 0);
  const totalCr = rows.reduce((s, r) => s + Number(r.credit || 0), 0);
  const balanced = rows.length > 0 && Math.abs(totalDr - totalCr) <= 0.01;

  async function handleDecision(decision) {
    if (!selected) return;
    if (decision === "Rejected" && !managerNote.trim()) {
      setError("Please enter a rejection reason in Manager Remarks before rejecting.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await reviewApprovalApi(selected.id, decision, managerNote, { loginType, storeCode });
      setNotice(`${res.request.requestNo} (${res.request.billNo || res.request.supplierName}) marked as ${res.request.status}.`);
      if (onNotify) {
        onNotify(
          res.request.status === "Approved"
            ? {
                emoji: "🎉",
                title: "Bill Approved!",
                detail: `${res.request.requestNo} · ${res.request.billNo || res.request.supplierName}`,
                tone: "success",
              }
            : {
                emoji: "🛑",
                title: "Bill Rejected",
                detail: `${res.request.requestNo} · ${res.request.billNo || res.request.supplierName}`,
                tone: "warn",
              }
        );
      }
      await refreshQueue(filter, true);
    } catch (err) {
      setError(err.message || "Could not save manager decision.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadExcel() {
    if (!selected || !rows.length) return;
    setBusy(true);
    setError("");
    try {
      const { blob, filename } = await exportFatranExcelApi({
        rows,
        options: { billNo: selected.billNo || selected.requestNo },
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = selected.excelFilename || filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      if (onNotify) {
        onNotify({
          emoji: "📊",
          title: "Excel Downloaded!",
          detail: selected.excelFilename || filename,
          tone: "info",
        });
      }
    } catch (err) {
      setError(err.message || "Could not download Excel.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="manager-shell">
      <section className="card manager-bar">
        <div>
          <p className="eyebrow">
            {loginType === "STORE" ? `Store Manager · ${storeCode}` : "HO Manager"}
          </p>
          <h2>{storeName} — Approvals</h2>
        </div>

        <div className="actions-inline">
          {onOpenMasters && (
            <button
              type="button"
              className="secondary-btn small-btn with-ico"
              onClick={onOpenMasters}
            >
              <PlusCircleIcon size={15} />
              Add GL / Supplier / TDS
            </button>
          )}
          <div className="scope-badge-card">
            <span className="drop-kicker">Isolated Scope</span>
            <strong className="with-ico">
              {loginType === "STORE" ? <StoreIcon size={15} /> : <BuildingIcon size={15} />}
              {loginType === "STORE" ? `${storeCode} · ${storeName}` : "HO · Head Office"}
            </strong>
          </div>
        </div>
      </section>

      {!selected && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card warn">
              <span className="kpi-label"><ClockIcon size={15} /> Pending Approval</span>
              <strong>{counts.pending}</strong>
            </div>
            <div className="kpi-card accent">
              <span className="kpi-label"><FileSpreadsheetIcon size={15} /> Pending Value</span>
              <strong>₹{fmt(counts.pendingValue)}</strong>
            </div>
            <div className="kpi-card good">
              <span className="kpi-label"><CheckCircleIcon size={15} /> Approved</span>
              <strong>{counts.approved}</strong>
            </div>
            <div className="kpi-card bad">
              <span className="kpi-label"><XCircleIcon size={15} /> Rejected</span>
              <strong>{counts.rejected}</strong>
            </div>
          </div>

          <section className="card">
            <div className="list-toolbar">
              <div className="manager-filters">
                {[
                  { key: "Pending Approval", label: `Pending (${counts.pending})` },
                  { key: "Approved", label: `Approved (${counts.approved})` },
                  { key: "Rejected", label: `Rejected (${counts.rejected})` },
                  { key: "ALL", label: `All (${counts.total})` },
                ].map((tab) => (
                  <button
                    type="button"
                    key={tab.key}
                    className={filter === tab.key ? "tab on" : "tab"}
                    onClick={() => {
                      setFilter(tab.key);
                      setNotice("");
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="actions-inline">
                <div className="search-input-wrap">
                  <SearchIcon size={14} />
                  <input
                    type="text"
                    className="text-input search-compact"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search bill no, vendor, GL…"
                  />
                </div>
                <button
                  type="button"
                  className="tab with-ico"
                  disabled={busy}
                  onClick={() => refreshQueue(filter, false)}
                >
                  <RefreshIcon size={14} />
                  Refresh
                </button>
              </div>
            </div>

            {error && <p className="error">{error}</p>}
            {notice && <p className="notice">{notice}</p>}

            {!filteredRequests.length ? (
              <div className="empty-queue">
                <h3>No records ({filter === "ALL" ? "All" : filter})</h3>
              </div>
            ) : (
              <div className="table-wrap approval-table-wrap">
                <table className="approval-list-table">
                  <thead>
                    <tr>
                      <th>Request No</th>
                      <th>Supplier</th>
                      <th>Bill No &amp; Date</th>
                      <th>Expense GL</th>
                      <th>Source</th>
                      <th className="num">Net Payable</th>
                      <th>Status</th>
                      <th>Submitted</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRequests.map((item) => (
                      <tr
                        key={item.id}
                        className="clickable-row"
                        onClick={() => {
                          setSelectedId(item.id);
                          setPageIdx(0);
                          setManagerNote("");
                          setError("");
                          setNotice("");
                        }}
                      >
                        <td><strong>{item.requestNo}</strong></td>
                        <td>
                          <strong>{item.supplierName || "Supplier"}</strong>
                          <span className="cell-sub">
                            {item.supplierCode || "—"} {item.supplierGstin ? `· ${item.supplierGstin}` : ""}
                          </span>
                        </td>
                        <td>
                          <strong>{item.billNo || "—"}</strong>
                          <span className="cell-sub">{item.billDate || "—"}</span>
                        </td>
                        <td><strong>{item.expenseGl || "—"}</strong></td>
                        <td>
                          <span className="kind-badge">
                            {item.sourceType === "FATRAN" ? "FATRAN" : "Validation"}
                          </span>
                        </td>
                        <td className="num"><strong>₹{fmt(item.netAmount)}</strong></td>
                        <td>
                          <span className={statusPillClass(item.status)}>{item.status}</span>
                        </td>
                        <td>{fmtDateTime(item.createdAt)}</td>
                        <td className="num">
                          <span className="open-link-pill">Inspect →</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {selected && (
        <div className="review-pane">
          <div className="detail-nav-bar">
            <button
              type="button"
              className="secondary-btn small-btn with-ico"
              onClick={() => {
                setSelectedId(null);
                setError("");
                setNotice("");
              }}
            >
              <ArrowLeftIcon size={15} />
              Back to Approval List
            </button>
            <span className={statusPillClass(selected.status)}>{selected.status}</span>
          </div>

          {error && <p className="error">{error}</p>}
          {notice && <p className="notice">{notice}</p>}

          <section className="card review-summary-card">
            <div className="card-head">
              <div>
                <div className="review-title-row">
                  <span className="eyebrow">
                    {selected.requestNo} · {selected.storeName} ({selected.storeCode}) · {selected.sourceType}
                  </span>
                </div>
                <h2>
                  {selected.supplierCode ? `${selected.supplierCode} · ` : ""}
                  {selected.supplierName || "Supplier"}
                </h2>
                <p className="mapper-sub">
                  GSTIN: <code>{selected.supplierGstin || "—"}</code> · Bill No:{" "}
                  <strong>{selected.billNo || "—"}</strong> · Date: <strong>{selected.billDate || "—"}</strong> ·
                  Expense GL: <strong>{selected.expenseGl || "—"}</strong>
                </p>
              </div>
              <div className="review-amounts">
                <span>Taxable: <strong>₹{fmt(selected.taxableValue)}</strong></span>
                <span>GST: <strong>₹{fmt(selected.taxAmount)}</strong></span>
                <span>TDS: <strong>₹{fmt(selected.tdsAmount)}</strong></span>
                <span className="net-badge">Net Payable: ₹{fmt(selected.netAmount)}</span>
              </div>
            </div>
            {selected.employeeNote && (
              <p className="employee-remark">
                <strong>Employee Note:</strong> {selected.employeeNote}
              </p>
            )}
          </section>

          <div className="side-by-side-review">
            <section className="card review-doc-card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">1 · Uploaded Invoice Copy</p>
                  <h3 className="with-ico"><FileTextIcon size={16} /> {selected.invoiceFilename || "Invoice PDF"}</h3>
                </div>
                <div className="actions-inline">
                  {previews.length > 1 &&
                    previews.map((p, idx) => (
                      <button
                        type="button"
                        key={p.page || idx}
                        className={pageIdx === idx ? "tab on" : "tab"}
                        onClick={() => setPageIdx(idx)}
                      >
                        P{p.page || idx + 1}
                      </button>
                    ))}
                  {activePreview && (
                    <button type="button" className="tab with-ico" onClick={() => setZoomCopy(true)}>
                      <ExpandIcon size={14} />
                      Full View
                    </button>
                  )}
                </div>
              </div>
              <div className="review-copy-frame">
                {activePreview?.image ? (
                  <img src={activePreview.image} alt={`Submitted invoice page ${activePreview.page || 1}`} />
                ) : (
                  <div className="empty-copy">No preview image attached for this invoice.</div>
                )}
              </div>
            </section>

            <section className="card review-excel-card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">2 · Submitted Excel Voucher</p>
                  <h3 className="with-ico"><FileSpreadsheetIcon size={16} /> {selected.excelFilename || `FATRAN_${selected.billNo || selected.requestNo}.xls`}</h3>
                </div>
                <div className="actions-inline">
                  <span className={balanced ? "pill good" : "pill bad"}>
                    Dr ₹{fmt(totalDr)} / Cr ₹{fmt(totalCr)}
                  </span>
                  <button
                    type="button"
                    className="secondary-btn small-btn with-ico"
                    disabled={!rows.length || busy}
                    onClick={handleDownloadExcel}
                  >
                    <DownloadIcon size={14} />
                    Download .xls
                  </button>
                </div>
              </div>

              {rows.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>ACCODE</th>
                        <th className="num">DEBIT</th>
                        <th className="num">CREDIT</th>
                        <th>REFERENCE</th>
                        <th>REF NO</th>
                        <th>REF DATE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, idx) => (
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
              ) : (
                <p className="mapper-sub">No Excel ledger lines attached.</p>
              )}
            </section>
          </div>

          <section className="card manager-decision-card">
            <div className="card-head">
              <h2>Manager Decision</h2>
              {selected.reviewedAt && (
                <span className="meta-pill">Reviewed {fmtDateTime(selected.reviewedAt)}</span>
              )}
            </div>

            {selected.managerNote && selected.status !== "Pending Approval" && (
              <p className="employee-remark">
                <strong>Previous Manager Remarks:</strong> {selected.managerNote}
              </p>
            )}

            <label className="v-field">
              <span>Manager Remarks (optional to approve, required to reject)</span>
              <input
                type="text"
                className="text-input"
                value={managerNote}
                onChange={(e) => setManagerNote(e.target.value)}
                placeholder="Add approval comment or rejection reason…"
              />
            </label>

            <div className="actions">
              <button
                type="button"
                className="primary-btn with-ico"
                disabled={busy}
                onClick={() => handleDecision("Approved")}
              >
                <CheckCircleIcon size={16} />
                Approve Invoice &amp; Excel
              </button>
              <button
                type="button"
                className="danger-btn with-ico"
                disabled={busy}
                onClick={() => handleDecision("Rejected")}
              >
                <XCircleIcon size={16} />
                Reject
              </button>
            </div>
          </section>
        </div>
      )}

      {zoomCopy && activePreview?.image && (
        <div className="busy-layer" role="dialog" aria-modal="true" onClick={() => setZoomCopy(false)}>
          <div className="preview-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="preview-modal-head">
              <div>
                <p className="eyebrow">Invoice Copy · {selected.requestNo}</p>
                <h2>{selected.invoiceFilename || "Invoice PDF"}</h2>
              </div>
              <button type="button" className="tab" onClick={() => setZoomCopy(false)}>
                Close
              </button>
            </div>
            <div className="preview-modal-body single">
              <img src={activePreview.image} alt="Invoice full size" className="modal-pdf-img" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
