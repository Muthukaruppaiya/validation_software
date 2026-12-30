import { useEffect, useMemo, useState } from "react";
import VoucherControl from "./VoucherControl";
import FatranGenerator from "./FatranGenerator";
import RoleLogin from "./RoleLogin";
import ManagerApproval from "./ManagerApproval";
import ManagerMasters from "./ManagerMasters";
import SmoothToast from "./SmoothToast";
import {
  BuildingIcon,
  DatabaseIcon,
  ExpandIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  LogOutIcon,
  PlusCircleIcon,
  ShieldCheckIcon,
  SlidersIcon,
  StoreIcon,
  UploadFileIcon,
} from "./Icons";
import {
  checkHealth,
  clearTraining,
  extractFile,
  extractSample,
  fetchApprovalsApi,
  fetchStoresApi,
  fetchTraining,
  parseLedgerExcelApi,
  removeTrainingRule,
  revalidateInvoice,
  trainInvoice,
} from "./api";

const money = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function inr(value) {
  if (value == null || value === "") return "—";
  return money.format(value);
}

function percent(value) {
  if (value == null || value === "") return "—";
  return `${Number(value).toFixed(2)}%`;
}

function text(value) {
  if (value == null || value === "") return "—";
  return value;
}

const DEFAULT_CATALOG = [
  { key: "invoice.number", label: "Invoice number", group: "Invoice" },
  { key: "invoice.date", label: "Invoice date", group: "Invoice" },
  { key: "invoice.documentType", label: "Document type", group: "Invoice" },
  { key: "invoice.dcNumber", label: "D.C. number", group: "Invoice" },
  { key: "invoice.dcDate", label: "D.C. date", group: "Invoice" },
  { key: "invoice.poNumber", label: "P.O. number", group: "Invoice" },
  { key: "invoice.poDate", label: "P.O. date", group: "Invoice" },
  { key: "invoice.dispatchThrough", label: "Dispatch", group: "Invoice" },
  { key: "invoice.destination", label: "Destination", group: "Invoice" },
  { key: "invoice.articleCount", label: "No. of articles", group: "Invoice" },
  { key: "supplier.name", label: "Supplier name", group: "Supplier" },
  { key: "supplier.gstin", label: "Supplier GSTIN", group: "Supplier" },
  { key: "supplier.address", label: "Supplier address", group: "Supplier" },
  { key: "supplier.phone", label: "Supplier phone", group: "Supplier" },
  { key: "supplier.email", label: "Supplier email", group: "Supplier" },
  { key: "buyer.name", label: "Buyer name", group: "Buyer" },
  { key: "buyer.gstin", label: "Buyer GSTIN", group: "Buyer" },
  { key: "buyer.address", label: "Buyer address", group: "Buyer" },
  { key: "buyer.deliveryAddress", label: "Delivery address", group: "Buyer" },
  { key: "totals.subTotal", label: "Sub total", group: "Totals & TDS" },
  { key: "totals.taxAmount", label: "Tax amount", group: "Totals & TDS" },
  { key: "totals.roundOff", label: "Round off", group: "Totals & TDS" },
  { key: "totals.netAmount", label: "Nett amount", group: "Totals & TDS" },
  { key: "totals.amountInWords", label: "Amount in words", group: "Totals & TDS" },
  { key: "tds.section", label: "TDS section", group: "Totals & TDS" },
  { key: "tds.ratePercent", label: "TDS rate (%)", group: "Totals & TDS" },
  { key: "tds.amount", label: "TDS amount", group: "Totals & TDS" },
  { key: "bank.name", label: "Bank name", group: "Bank" },
  { key: "bank.accountNumber", label: "Account number", group: "Bank" },
  { key: "bank.ifsc", label: "IFSC", group: "Bank" },
  { key: "bank.branch", label: "Branch", group: "Bank" },
];

const READ_STEPS = [
  "Opening each page",
  "Reading supplier and buyer",
  "Reading the lines",
  "Checking tax and totals",
];

const SCAN_ROWS = [
  ["78%", "46px", "0.12s"],
  ["64%", "36px", "0.42s"],
  ["90%", "52px", "0.72s"],
  ["52%", "32px", "1.02s"],
  ["74%", "44px", "1.32s"],
  ["58%", "40px", "1.62s"],
];

function getFieldVal(fields, key) {
  if (!fields || !key) return null;
  const [section, prop] = key.split(".");
  return fields[section]?.[prop] ?? null;
}

function ReadingPopup({ name }) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setStep((current) => (current + 1) % READ_STEPS.length), 2400);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="busy-layer" role="status" aria-live="polite">
      <div className="busy-card">
        <div className="scan-layout">
          <div className="scan-sheet" aria-hidden="true">
            <span className="scan-beam" />
            <span className="scan-title" />
            <span className="scan-meta">
              <i />
              <i />
            </span>
            {SCAN_ROWS.map(([desc, amount, delay]) => (
              <span className="scan-row" key={delay}>
                <i className="scan-desc" style={{ width: desc, animationDelay: delay }} />
                <i className="scan-amt" style={{ width: amount, animationDelay: delay }} />
              </span>
            ))}
          </div>
          <ol className="scan-steps">
            {READ_STEPS.map((label, index) => (
              <li key={label} className={index === step ? "on" : index < step ? "done" : ""}>
                <span className="scan-mark" />
                {label}
              </li>
            ))}
          </ol>
        </div>
        <p className="eyebrow">Please wait</p>
        <h2>Reading the invoice</h2>
        <p className="busy-file">{name}</p>
        <p className="scan-status">{READ_STEPS[step]}</p>
        <div className="scan-track" aria-hidden="true">
          <span />
        </div>
      </div>
    </div>
  );
}

function pagesUsed(pages, invoicePage) {
  const list = pages?.length ? pages : [invoicePage || 1];
  if (list.length === 1) return `Page ${list[0]}`;
  if (list.length === 2) return `Pages ${list[0]} and ${list[1]}`;
  return `Pages ${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

export default function App() {
  const [session, setSession] = useState(null); // null | { loginType, storeCode, storeName, role }
  const [scopePreview, setScopePreview] = useState({ loginType: "HO", storeCode: "HO", storeName: "Head Office (HO)" });
  const [stores, setStores] = useState([]);
  const [approvalCounts, setApprovalCounts] = useState({ total: 0, pending: 0, approved: 0, rejected: 0, pendingValue: 0 });
  const [toast, setToast] = useState(null);

  function notify(nextToast) {
    setToast({ id: Date.now() + Math.random(), ...nextToast });
  }
  const [file, setFile] = useState(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState("");
  const [excelFile, setExcelFile] = useState(null);
  const [importedVouchers, setImportedVouchers] = useState([]);
  const [previewDoc, setPreviewDoc] = useState("pdf");
  const [previewModal, setPreviewModal] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [draggingExcel, setDraggingExcel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [online, setOnline] = useState(true);
  const [dbConnected, setDbConnected] = useState(false);
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState(DEFAULT_CATALOG);
  const [training, setTraining] = useState(null);
  const [showTraining, setShowTraining] = useState(false);
  const [managerView, setManagerView] = useState("approvals");
  const [uploadExpanded, setUploadExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState("voucher");
  const [trainedNotice, setTrainedNotice] = useState("");
  const [pendingMappings, setPendingMappings] = useState([]);
  const [customValue, setCustomValue] = useState("");

  useEffect(() => {
    checkHealth()
      .then((health) => {
        setOnline(Boolean(health?.ok));
        setDbConnected(Boolean(health?.dbConnected));
      })
      .catch(() => {
        setOnline(false);
        setDbConnected(false);
      });
    fetchTraining()
      .then((data) => {
        if (Array.isArray(data.catalog) && data.catalog.length) setCatalog(data.catalog);
        if (data.training) setTraining(data.training);
      })
      .catch(() => {});
    fetchStoresApi()
      .then((data) => {
        if (Array.isArray(data?.stores)) setStores(data.stores);
      })
      .catch(() => {});
  }, []);

  const activeScope = session || scopePreview;
  const role = session?.role || null;

  useEffect(() => {
    fetchApprovalsApi({
      loginType: activeScope.loginType,
      storeCode: activeScope.storeCode,
    })
      .then((data) => {
        if (data?.counts) setApprovalCounts(data.counts);
      })
      .catch(() => {});
  }, [activeScope.loginType, activeScope.storeCode]);

  function resetWorkspaceState() {
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    setFile(null);
    setFilePreviewUrl("");
    setExcelFile(null);
    setImportedVouchers([]);
    setResult(null);
    setError("");
    setTrainedNotice("");
    setPendingMappings([]);
    setCustomValue("");
    setShowTraining(false);
    setManagerView("approvals");
    setPreviewModal(null);
    setUploadExpanded(true);
    setActiveTab("voucher");
  }

  useEffect(() => {
    return () => {
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    };
  }, [filePreviewUrl]);

  async function run(job, targetTab = "voucher") {
    setBusy(true);
    setError("");
    setTrainedNotice("");
    setPendingMappings([]);
    setCustomValue("");
    try {
      const next = await job();
      setResult(next);
      setPage(next.invoicePage || 1);
      if (next.training) setTraining(next.training);
      setOnline(true);
      setUploadExpanded(false);
      setActiveTab(targetTab);
    } catch (err) {
      setError(err.message || "Could not read the invoice.");
      if (/failed to fetch/i.test(err.message || "")) setOnline(false);
    } finally {
      setBusy(false);
    }
  }

  function takeFile(next) {
    if (!next) return;
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    setFilePreviewUrl(URL.createObjectURL(next));
    setFile(next);
    setResult(null);
    setError("");
    setTrainedNotice("");
    setPendingMappings([]);
  }

  async function takeExcelFile(next) {
    if (!next) return;
    setExcelFile(next);
    setError("");
    setTrainedNotice("");
    try {
      const res = await parseLedgerExcelApi(next);
      const list = res.vouchers?.length ? res.vouchers : res.voucher ? [res.voucher] : [];
      setImportedVouchers(list);
      setActiveTab("voucher");
      if (list.length) {
        const first = list[0];
        setTrainedNotice(
          `Imported ${list.length} Excel voucher${list.length === 1 ? "" : "s"} from ${next.name} (${first.billNo || "No bill no."} · ${first.supplierCode || "No vendor"}).`
        );
      }
    } catch (err) {
      setImportedVouchers([]);
      setError(err.message || "Could not read the Excel voucher file.");
    }
  }

  async function handleAssignField({ fieldKey, value, sourceValue, labelHint, autoTrain = true }) {
    if (!result || !fieldKey) return;
    const mapping = {
      fieldKey,
      value: value == null ? "" : String(value).trim(),
      sourceValue: sourceValue == null ? String(value || "").trim() : String(sourceValue).trim(),
      labelHint: labelHint || null,
    };
    try {
      if (autoTrain) {
        const res = await trainInvoice({
          supplierGstin: result.fields.supplier?.gstin,
          supplierName: result.fields.supplier?.name,
          rawText: result.sourceText || result.rawText || "",
          mappings: [mapping],
          fields: result.fields,
        });
        setResult((prev) => (prev ? { ...prev, fields: res.fields, candidates: res.candidates } : prev));
        if (res.training) setTraining(res.training);
        const label = catalog.find((item) => item.key === fieldKey)?.label || fieldKey;
        setTrainedNotice(`Assigned "${mapping.value}" to ${label} and trained for future bills.`);
      } else {
        const res = await revalidateInvoice({
          fields: result.fields,
          rawText: result.sourceText || result.rawText || "",
          mappings: [mapping],
        });
        setResult((prev) => (prev ? { ...prev, fields: res.fields, candidates: res.candidates } : prev));
        setPendingMappings((prev) => [...prev.filter((item) => item.fieldKey !== fieldKey), mapping]);
      }
    } catch (err) {
      setError(err.message || "Could not update the field.");
    }
  }

  async function handleSaveTraining() {
    if (!result) return;
    try {
      const res = await trainInvoice({
        supplierGstin: result.fields.supplier?.gstin,
        supplierName: result.fields.supplier?.name,
        rawText: result.sourceText || result.rawText || "",
        mappings: pendingMappings,
        fields: result.fields,
      });
      setResult((prev) => (prev ? { ...prev, fields: res.fields || prev.fields, candidates: res.candidates || prev.candidates } : prev));
      if (res.training) setTraining(res.training);
      setPendingMappings([]);
      setTrainedNotice("Saved supplier layout & field rules to training memory.");
    } catch (err) {
      setError(err.message || "Could not save training.");
    }
  }

  async function handleDeleteRule(ruleId) {
    try {
      const res = await removeTrainingRule(ruleId);
      if (res.training) setTraining(res.training);
    } catch (err) {
      setError(err.message || "Could not remove rule.");
    }
  }

  async function handleResetTraining() {
    try {
      const res = await clearTraining();
      if (res.training) setTraining(res.training);
      setTrainedNotice("Training memory cleared.");
    } catch (err) {
      setError(err.message || "Could not reset training.");
    }
  }

  const preview = result?.previews?.find((item) => item.page === page) || result?.previews?.[0];
  const ruleCount = (training?.labelRuleCount || 0) + (training?.anchorRuleCount || 0) + (training?.tokenCorrectionCount || 0);
  const failedPdfChecks = result?.fields?.checks?.filter((c) => c.status === "fail").length || 0;

  if (!session) {
    return (
      <div className="app app-login-bg">
        <RoleLogin
          stores={stores}
          scopePreview={scopePreview}
          onScopePreviewChange={setScopePreview}
          onLogin={(nextSession) => {
            resetWorkspaceState();
            setScopePreview({
              loginType: nextSession.loginType,
              storeCode: nextSession.storeCode,
              storeName: nextSession.storeName,
            });
            setSession(nextSession);
          }}
          pendingCount={approvalCounts.pending}
          dbConnected={dbConnected}
          online={online}
        />
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidenav" aria-label="Main navigation">
        <div className="sidenav-top">
          <div className="brand">
            <span className="brand-badge">AC</span>
            <div>
              <p className="eyebrow">ABT Control</p>
              <h1>Invoice Portal</h1>
            </div>
          </div>

          <div className={session.loginType === "STORE" ? "sidenav-scope store" : "sidenav-scope ho"}>
            <span className="with-ico">
              {session.loginType === "STORE" ? <StoreIcon size={14} /> : <BuildingIcon size={14} />}
              <strong>{session.loginType === "STORE" ? session.storeCode : "HO"}</strong>
            </span>
            <span className="sidenav-scope-name">{session.storeName}</span>
            <span className="role-pill">{role === "manager" ? "Manager" : "Employee"}</span>
          </div>

          <div className="sidenav-group">
            <span className="sidenav-label">Workspace</span>
            <button
              type="button"
              className={role === "employee" && !showTraining ? "nav-item on" : "nav-item"}
              onClick={() => {
                setShowTraining(false);
                setSession({ ...session, role: "employee" });
              }}
            >
              <UploadFileIcon size={16} />
              <span>Employee Upload</span>
            </button>

            <button
              type="button"
              className={role === "manager" && managerView === "approvals" ? "nav-item on" : "nav-item"}
              onClick={() => {
                setShowTraining(false);
                setManagerView("approvals");
                setSession({ ...session, role: "manager" });
              }}
            >
              <ShieldCheckIcon size={16} />
              <span>Manager Approvals</span>
              <span className={approvalCounts.pending > 0 ? "nav-badge warn" : "nav-badge"}>
                {approvalCounts.pending}
              </span>
            </button>

            <button
              type="button"
              className={role === "employee" && showTraining ? "nav-item on" : "nav-item"}
              onClick={() => {
                setSession({ ...session, role: "employee" });
                setShowTraining((open) => !open);
              }}
            >
              <SlidersIcon size={16} />
              <span>OCR Training</span>
              <span className="nav-badge">{ruleCount}</span>
            </button>
          </div>

          {role === "manager" && (
            <div className="sidenav-group">
              <span className="sidenav-label">Manager Only</span>
              <button
                type="button"
                className={managerView === "approvals" ? "nav-item on" : "nav-item"}
                onClick={() => setManagerView("approvals")}
              >
                <ShieldCheckIcon size={16} />
                <span>Approval Queue</span>
                <span className={approvalCounts.pending > 0 ? "nav-badge warn" : "nav-badge"}>
                  {approvalCounts.pending}
                </span>
              </button>
              <button
                type="button"
                className={managerView === "masters" ? "nav-item on" : "nav-item"}
                onClick={() => setManagerView("masters")}
              >
                <PlusCircleIcon size={16} />
                <span>Add GL / Supplier / TDS</span>
                <span className="nav-badge ok">
                  <DatabaseIcon size={11} />
                </span>
              </button>
            </div>
          )}

          {role === "employee" && result && (
            <div className="sidenav-group">
              <span className="sidenav-label">Invoice Tools</span>
              <button
                type="button"
                className={!showTraining && activeTab === "voucher" ? "nav-item on" : "nav-item"}
                onClick={() => {
                  setShowTraining(false);
                  setActiveTab("voucher");
                }}
              >
                <ShieldCheckIcon size={16} />
                <span>Control Validation</span>
                {excelFile && <span className="nav-badge ok">XLS</span>}
              </button>

              <button
                type="button"
                className={!showTraining && activeTab === "fatran" ? "nav-item on" : "nav-item"}
                onClick={() => {
                  setShowTraining(false);
                  setActiveTab("fatran");
                }}
              >
                <FileSpreadsheetIcon size={16} />
                <span>PDF → FATRAN Excel</span>
              </button>

              <button
                type="button"
                className={!showTraining && activeTab === "fields" ? "nav-item on" : "nav-item"}
                onClick={() => {
                  setShowTraining(false);
                  setActiveTab("fields");
                }}
              >
                <FileTextIcon size={16} />
                <span>PDF Extracted Fields</span>
                {failedPdfChecks > 0 && <span className="nav-badge warn">{failedPdfChecks}</span>}
              </button>

              <button
                type="button"
                className={!showTraining && activeTab === "map" ? "nav-item on" : "nav-item"}
                onClick={() => {
                  setShowTraining(false);
                  setActiveTab("map");
                }}
              >
                <SlidersIcon size={16} />
                <span>Map &amp; Train OCR</span>
              </button>

              <button
                type="button"
                className={uploadExpanded ? "nav-item on" : "nav-item"}
                onClick={() => setUploadExpanded((open) => !open)}
              >
                <UploadFileIcon size={16} />
                <span>{uploadExpanded ? "Hide Upload Box" : "Upload / Change Files"}</span>
              </button>
            </div>
          )}
        </div>

        <div className="sidenav-foot">
          <div className="sidenav-health">
            <span className={dbConnected ? "conn-pill ok" : "conn-pill down"}>
              <i className="conn-dot" />
              {dbConnected ? "PostgreSQL" : "DB Offline"}
            </span>
            <span className={online ? "conn-pill ok" : "conn-pill down"}>
              <i className="conn-dot" />
              {online ? "API" : "Offline"}
            </span>
          </div>
          <button
            type="button"
            className="nav-item logout"
            onClick={() => {
              resetWorkspaceState();
              setSession(null);
            }}
          >
            <LogOutIcon size={16} />
            <span>Switch Store / Login</span>
          </button>
        </div>
      </aside>

      <main className="main-stage">
      <SmoothToast key={toast?.id || "idle"} toast={toast} onClose={() => setToast(null)} />
      {role === "manager" && session && managerView === "approvals" && (
        <ManagerApproval
          session={session}
          onCountsChange={setApprovalCounts}
          onNotify={notify}
          onOpenMasters={() => setManagerView("masters")}
        />
      )}
      {role === "manager" && session && managerView === "masters" && (
        <ManagerMasters session={session} onNotify={notify} />
      )}

      {role === "employee" && showTraining && (
        <TrainingPanel
          training={training}
          catalog={catalog}
          onDeleteRule={handleDeleteRule}
          onReset={handleResetTraining}
          onClose={() => setShowTraining(false)}
        />
      )}

      {role === "employee" && (uploadExpanded || !result) && (
        <section className="upload-panel">
          <div className="upload-grid">
            <label
              className={dragging ? "drop drop-on" : file ? "drop drop-ready" : "drop"}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                takeFile(event.dataTransfer.files?.[0]);
              }}
            >
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.tif,.tiff,application/pdf,image/*"
                onChange={(event) => takeFile(event.target.files?.[0])}
              />
              <span className="drop-kicker with-ico"><FileTextIcon size={14} /> 1 · Invoice Copy</span>
              <span className="drop-title">{file ? file.name : "Drop or browse PDF"}</span>
              <span className="drop-hint">
                {file ? `${Math.ceil(file.size / 1024)} KB` : "PDF / Image"}
              </span>
            </label>

            <label
              className={draggingExcel ? "drop drop-on" : excelFile ? "drop drop-ready" : "drop"}
              onDragOver={(event) => {
                event.preventDefault();
                setDraggingExcel(true);
              }}
              onDragLeave={() => setDraggingExcel(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDraggingExcel(false);
                takeExcelFile(event.dataTransfer.files?.[0]);
              }}
            >
              <input
                type="file"
                accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(event) => takeExcelFile(event.target.files?.[0])}
              />
              <span className="drop-kicker with-ico"><FileSpreadsheetIcon size={14} /> 2 · Excel Voucher</span>
              <span className="drop-title">{excelFile ? excelFile.name : "Drop or browse Excel"}</span>
              <span className="drop-hint">
                {importedVouchers.length
                  ? `${importedVouchers.length} voucher${importedVouchers.length === 1 ? "" : "s"} (${importedVouchers[0].billNo || "—"})`
                  : "XLS / XLSX / CSV"}
              </span>
            </label>
          </div>
          <div className="upload-footer">
            <div className="actions">
              <button type="button" className="primary-btn" disabled={!file || busy} onClick={() => run(() => extractFile(file))}>
                {busy ? "Reading invoice…" : excelFile ? "Extract & Validate PDF + Excel" : "Extract & Validate PDF"}
              </button>
              {file && !excelFile && (
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={busy}
                  onClick={() => run(() => extractFile(file), "fatran")}
                >
                  Convert PDF → FATRAN Excel
                </button>
              )}
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => run(extractSample)}>
                Try sample bill
              </button>
            </div>
          </div>
          {error && <p className="error">{error}</p>}
          {trainedNotice && <p className="notice">{trainedNotice}</p>}
        </section>
      )}

      {role === "employee" && !uploadExpanded && (error || trainedNotice) && (
        <div className="banner-stack">
          {error && <p className="error">{error}</p>}
          {trainedNotice && <p className="notice">{trainedNotice}</p>}
        </div>
      )}

      {role === "employee" && busy && <ReadingPopup name={file ? file.name : "Sample bill"} />}

      {role === "employee" && !result && (file || importedVouchers.length > 0) && (
        <CompactSelectionBar
          file={file}
          excelFile={excelFile}
          importedVouchers={importedVouchers}
          onPreview={(kind) => setPreviewModal(kind)}
        />
      )}

      {role === "employee" && previewModal && (
        <PreviewModal
          kind={previewModal}
          onChangeKind={setPreviewModal}
          file={file}
          filePreviewUrl={filePreviewUrl}
          result={result}
          page={page}
          excelFile={excelFile}
          importedVouchers={importedVouchers}
          onClose={() => setPreviewModal(null)}
        />
      )}

      {role === "employee" && result && (
        <section className="workspace">
          <article className="sheet">
            <div className="sheet-head">
              <div>
                <p className="eyebrow">Document Preview</p>
                <h2>{previewDoc === "excel" && excelFile ? excelFile.name : result.fileName}</h2>
              </div>
              <span className="meta-pill">
                {previewDoc === "excel" && importedVouchers.length
                  ? `${importedVouchers.length} Excel voucher${importedVouchers.length === 1 ? "" : "s"}`
                  : `${pagesUsed(result.invoicePages, result.invoicePage)} / ${result.pageCount}${
                      result.ocr?.find((item) => item.used)?.mode === "text"
                        ? " · PDF text"
                        : result.ocr?.find((item) => item.used)
                          ? ` · OCR ${result.ocr.find((item) => item.used).confidence}%`
                          : ""
                    }`}
              </span>
            </div>
            {(result.previews?.length > 1 || importedVouchers.length > 0 || result.previews?.length > 0) && (
              <div className="page-tabs">
                <button
                  type="button"
                  className="tab with-ico"
                  onClick={() => setPreviewModal(previewDoc)}
                >
                  <ExpandIcon size={14} />
                  Open Popup Preview
                </button>
                {importedVouchers.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={previewDoc === "pdf" ? "tab on" : "tab"}
                      onClick={() => setPreviewDoc("pdf")}
                    >
                      PDF Copy
                    </button>
                    <button
                      type="button"
                      className={previewDoc === "excel" ? "tab on" : "tab"}
                      onClick={() => setPreviewDoc("excel")}
                    >
                      Excel Sheet
                    </button>
                  </>
                )}
                {previewDoc === "pdf" &&
                  result.previews?.length > 1 &&
                  result.previews.map((item) => (
                    <button
                      type="button"
                      key={item.page}
                      className={item.page === page ? "tab on" : "tab"}
                      onClick={() => setPage(item.page)}
                    >
                      Page {item.page}
                      {item.used ? " · fields" : ""}
                    </button>
                  ))}
              </div>
            )}
            <div className="sheet-frame">
              {previewDoc === "excel" && importedVouchers.length ? (
                <ExcelPreviewTable vouchers={importedVouchers} />
              ) : (
                preview && <img src={preview.image} alt={`Invoice page ${preview.page}`} />
              )}
            </div>
          </article>

          <div className="right-pane">
            {activeTab === "voucher" && (
              <div className="tab-body">
                <VoucherControl
                  pdfFields={result.fields}
                  pdfPreviews={result.previews || []}
                  invoiceFileName={result.fileName || file?.name || ""}
                  importedVouchers={importedVouchers}
                  excelFileName={excelFile?.name || ""}
                  session={session}
                  onBackToUpload={() => {
                    setResult(null);
                    setUploadExpanded(true);
                    setError("");
                    setTrainedNotice("");
                  }}
                  onSentForApproval={(nextCounts) => {
                    if (nextCounts) setApprovalCounts(nextCounts);
                  }}
                  onNotify={notify}
                />
              </div>
            )}

            {activeTab === "fatran" && (
              <div className="tab-body">
                <FatranGenerator
                  pdfFields={result.fields}
                  invoiceFileName={result.fileName || file?.name || ""}
                  invoicePreviews={result.previews || []}
                  session={session}
                  onSentForApproval={(nextCounts) => {
                    if (nextCounts) setApprovalCounts(nextCounts);
                  }}
                  onNotify={notify}
                />
              </div>
            )}

            {activeTab === "fields" && (
              <div className="tab-body">
                <Checks checks={result.fields.checks} warnings={result.fields.warnings} />
                <Lines lines={result.fields.lines} />
                <Tax fields={result.fields} onAssign={handleAssignField} />
                <div className="pair">
                  <Party title="Supplier" party={result.fields.supplier} onAssign={handleAssignField} />
                  <Party title="Buyer" party={result.fields.buyer} onAssign={handleAssignField} />
                </div>
                <InvoiceMeta invoice={result.fields.invoice} onAssign={handleAssignField} />
                <Totals totals={result.fields.totals} bank={result.fields.bank} onAssign={handleAssignField} />
              </div>
            )}

            {activeTab === "map" && (
              <div className="tab-body">
                <FieldMapper
                  fields={result.fields}
                  candidates={result.candidates || []}
                  catalog={catalog}
                  customValue={customValue}
                  onCustomValueChange={setCustomValue}
                  onAssign={handleAssignField}
                  onSaveTraining={handleSaveTraining}
                  pendingCount={pendingMappings.length}
                />
                <RawText rawText={result.rawText} onPickLine={(line) => setCustomValue(line)} />
              </div>
            )}
          </div>
        </section>
      )}
      </main>
    </div>
  );
}

function CompactSelectionBar({ file, excelFile, importedVouchers, onPreview }) {
  return (
    <section className="compact-preview-bar">
      {file && (
        <div className="compact-chip-card">
          <div className="compact-chip-info">
            <span className="drop-kicker">PDF Ready</span>
            <strong>{file.name}</strong>
            <span className="mapper-sub">{Math.ceil(file.size / 1024)} KB</span>
          </div>
          <button type="button" className="secondary-btn small-btn" onClick={() => onPreview("pdf")}>
            Preview PDF
          </button>
        </div>
      )}
      {importedVouchers.length > 0 && (
        <div className="compact-chip-card">
          <div className="compact-chip-info">
            <span className="drop-kicker">Excel Ready</span>
            <strong>{excelFile?.name || "Excel Voucher"}</strong>
            <span className="mapper-sub">
              {importedVouchers.length} voucher{importedVouchers.length === 1 ? "" : "s"} ·{" "}
              {importedVouchers[0].billNo || "—"} ({importedVouchers[0].supplierCode || "No vendor"})
            </span>
          </div>
          <button type="button" className="secondary-btn small-btn" onClick={() => onPreview("excel")}>
            Preview Excel
          </button>
        </div>
      )}
    </section>
  );
}

function PreviewModal({
  kind,
  onChangeKind,
  file,
  filePreviewUrl,
  result,
  page,
  excelFile,
  importedVouchers,
  onClose,
}) {
  const hasPdf = Boolean((file && filePreviewUrl) || result?.previews?.length);
  const hasExcel = importedVouchers.length > 0;
  const activeKind = kind === "excel" && hasExcel ? "excel" : hasPdf ? "pdf" : "excel";
  const isPdfFile = file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name));
  const resultPreview = result?.previews?.find((item) => item.page === page) || result?.previews?.[0];

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="busy-layer" role="dialog" aria-modal="true" aria-label="Document preview" onClick={onClose}>
      <div className="preview-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="preview-modal-head">
          <div>
            <p className="eyebrow">Document Preview</p>
            <h2>
              {activeKind === "excel"
                ? excelFile?.name || "Excel Voucher"
                : file?.name || result?.fileName || "Invoice PDF"}
            </h2>
          </div>
          <div className="actions-inline">
            {hasPdf && (
              <button
                type="button"
                className={activeKind === "pdf" ? "tab on" : "tab"}
                onClick={() => onChangeKind("pdf")}
              >
                PDF Preview
              </button>
            )}
            {hasExcel && (
              <button
                type="button"
                className={activeKind === "excel" ? "tab on" : "tab"}
                onClick={() => onChangeKind("excel")}
              >
                Excel Preview
              </button>
            )}
            <button type="button" className="ghost-btn small-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        <div className="preview-modal-body">
          {activeKind === "excel" ? (
            <ExcelPreviewTable vouchers={importedVouchers} />
          ) : filePreviewUrl ? (
            isPdfFile ? (
              <iframe className="pdf-embed" src={filePreviewUrl} title="Invoice PDF preview" />
            ) : (
              <img className="modal-img" src={filePreviewUrl} alt={file?.name || "Invoice"} />
            )
          ) : (
            resultPreview && <img className="modal-img" src={resultPreview.image} alt={`Invoice page ${resultPreview.page}`} />
          )}
        </div>
      </div>
    </div>
  );
}

function ExcelPreviewTable({ vouchers }) {
  return (
    <div className="excel-preview-list">
      {vouchers.map((v, vIdx) => (
        <div key={`${v.voucherNo}-${vIdx}`} className="excel-voucher-block">
          <div className="excel-voucher-head">
            <strong>
              Bill {v.billNo || "—"} · {v.supplierCode || "No vendor"}
            </strong>
            <span>
              Dr {inr(v.ledgerSummary?.totalDebit)} / Cr {inr(v.ledgerSummary?.totalCredit)}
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
                  <th>REF NO</th>
                  <th>REF DATE</th>
                </tr>
              </thead>
              <tbody>
                {(v.ledgerRows || []).map((row, idx) => (
                  <tr key={`${row.accode}-${idx}`}>
                    <td><strong>{row.accode}</strong></td>
                    <td className="num">{row.debit ? inr(row.debit) : ""}</td>
                    <td className="num">{row.credit ? inr(row.credit) : ""}</td>
                    <td>{row.reference}</td>
                    <td>{row.referenceNo}</td>
                    <td>{row.refDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

function GroupedFieldSelect({ catalog, fields, value, onChange, ariaLabel }) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const item of catalog) {
      if (!map.has(item.group)) map.set(item.group, []);
      map.get(item.group).push(item);
    }
    return [...map.entries()];
  }, [catalog]);

  return (
    <select className="field-select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel}>
      <option value="">Select field name…</option>
      {groups.map(([group, items]) => (
        <optgroup key={group} label={group}>
          {items.map((item) => {
            const current = getFieldVal(fields, item.key);
            const missingTag = current == null || current === "" ? " (missing)" : "";
            return (
              <option key={item.key} value={item.key}>
                {item.label}
                {missingTag}
              </option>
            );
          })}
        </optgroup>
      ))}
    </select>
  );
}

function FieldMapper({
  fields,
  candidates,
  catalog,
  customValue,
  onCustomValueChange,
  onAssign,
  onSaveTraining,
  pendingCount,
}) {
  const [filter, setFilter] = useState("unassigned");
  const [autoTrain, setAutoTrain] = useState(true);
  const [customFieldKey, setCustomFieldKey] = useState("");
  const [rowEdits, setRowEdits] = useState({});
  const [rowSelections, setRowSelections] = useState({});

  const missingKeyFields = useMemo(() => {
    const important = [
      "invoice.number",
      "invoice.date",
      "supplier.name",
      "supplier.gstin",
      "buyer.gstin",
      "totals.subTotal",
      "totals.taxAmount",
      "totals.netAmount",
    ];
    return catalog.filter((item) => important.includes(item.key) && getFieldVal(fields, item.key) == null);
  }, [catalog, fields]);

  const visibleCandidates = useMemo(() => {
    if (filter === "all") return candidates;
    return candidates.filter((item) => !item.matchedField);
  }, [candidates, filter]);

  const labelFor = (key) => catalog.find((item) => item.key === key)?.label || key;

  return (
    <section className="card mapper-card">
      <div className="card-head">
        <div>
          <h2>Map &amp; train fields</h2>
          <p className="mapper-sub">
            If OCR missed an invoice number or detail, choose the field name from the dropdown for any detected value.
          </p>
        </div>
        <div className="mapper-controls">
          <label className="train-toggle">
            <input type="checkbox" checked={autoTrain} onChange={(e) => setAutoTrain(e.target.checked)} />
            Train automatically
          </label>
          <button type="button" className="secondary-btn small-btn" onClick={onSaveTraining}>
            {pendingCount ? `Train (${pendingCount})` : "Train from bill"}
          </button>
        </div>
      </div>

      {missingKeyFields.length > 0 && (
        <div className="missing-strip">
          <span>Missing:</span>
          {missingKeyFields.map((item) => (
            <button
              type="button"
              key={item.key}
              className="missing-chip"
              onClick={() => setCustomFieldKey(item.key)}
              title="Select this field in the custom mapper below"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <div className="custom-assign">
        <input
          type="text"
          className="value-input"
          value={customValue}
          onChange={(e) => onCustomValueChange(e.target.value)}
          placeholder="Type or click an OCR line below to assign a value…"
        />
        <GroupedFieldSelect
          catalog={catalog}
          fields={fields}
          value={customFieldKey}
          onChange={setCustomFieldKey}
          ariaLabel="Field name for custom value"
        />
        <button
          type="button"
          className="primary-btn small-btn"
          disabled={!customValue.trim() || !customFieldKey}
          onClick={() => {
            onAssign({ fieldKey: customFieldKey, value: customValue, sourceValue: customValue, autoTrain });
            onCustomValueChange("");
            setCustomFieldKey("");
          }}
        >
          Assign
        </button>
      </div>

      <div className="mapper-tabs">
        <button
          type="button"
          className={filter === "unassigned" ? "tab on" : "tab"}
          onClick={() => setFilter("unassigned")}
        >
          Unassigned ({candidates.filter((c) => !c.matchedField).length})
        </button>
        <button type="button" className={filter === "all" ? "tab on" : "tab"} onClick={() => setFilter("all")}>
          All detected ({candidates.length})
        </button>
      </div>

      {visibleCandidates.length === 0 ? (
        <p className="empty">No unassigned values detected. Use the box above or click any OCR line to assign manually.</p>
      ) : (
        <div className="candidate-list">
          {visibleCandidates.slice(0, 18).map((cand) => {
            const editedValue = rowEdits[cand.id] ?? cand.value;
            const selectedField = rowSelections[cand.id] ?? cand.matchedField ?? "";
            return (
              <div key={cand.id} className="candidate-row">
                <div className="candidate-main">
                  <input
                    type="text"
                    className="value-input compact"
                    value={editedValue}
                    onChange={(e) => setRowEdits((prev) => ({ ...prev, [cand.id]: e.target.value }))}
                    aria-label={`Value ${cand.value}`}
                  />
                  <div className="candidate-meta">
                    <span className="kind-badge">{cand.kind}</span>
                    {cand.labelHint && <span className="hint-text">near &ldquo;{cand.labelHint}&rdquo;</span>}
                    {cand.matchedField && <span className="matched-badge">mapped: {labelFor(cand.matchedField)}</span>}
                  </div>
                </div>
                <div className="candidate-actions">
                  <GroupedFieldSelect
                    catalog={catalog}
                    fields={fields}
                    value={selectedField}
                    onChange={(nextKey) => setRowSelections((prev) => ({ ...prev, [cand.id]: nextKey }))}
                    ariaLabel={`Choose field name for ${cand.value}`}
                  />
                  <button
                    type="button"
                    className="primary-btn small-btn"
                    disabled={!selectedField || !editedValue.trim()}
                    onClick={() =>
                      onAssign({
                        fieldKey: selectedField,
                        value: editedValue,
                        sourceValue: cand.value,
                        labelHint: cand.labelHint,
                        autoTrain,
                      })
                    }
                  >
                    Assign
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TrainingPanel({ training, catalog, onDeleteRule, onReset, onClose }) {
  const labelFor = (key) => catalog.find((item) => item.key === key)?.label || key;
  const labelRules = training?.labelRules || [];
  const anchorRules = training?.anchorRules || [];
  const profiles = training?.supplierProfiles || [];
  const corrections = training?.tokenCorrections || [];
  const empty = !labelRules.length && !anchorRules.length && !profiles.length && !corrections.length;

  return (
    <section className="card training-panel">
      <div className="card-head">
        <div>
          <h2>Trained invoice memory</h2>
          <p className="mapper-sub">
            {training?.samplesTrained || 0} training update{(training?.samplesTrained || 0) === 1 ? "" : "s"} saved locally
            for future invoice recognition.
          </p>
        </div>
        <div className="actions-inline">
          {!empty && (
            <button type="button" className="secondary-btn small-btn" onClick={onReset}>
              Clear all
            </button>
          )}
          <button type="button" className="tab" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {empty ? (
        <p className="empty">No rules trained yet. Assign any missed field from the dropdown to teach the system.</p>
      ) : (
        <div className="rule-list">
          {labelRules.map((rule) => (
            <div key={rule.id} className="rule-row">
              <span>
                Label <strong>&ldquo;{rule.label}&rdquo;</strong> ({rule.layout}) &rarr;{" "}
                <strong>{labelFor(rule.fieldKey)}</strong>
                {rule.scopeGstin ? ` · ${rule.scopeGstin}` : " · All suppliers"}
              </span>
              <button type="button" className="tab" onClick={() => onDeleteRule(rule.id)}>
                Remove
              </button>
            </div>
          ))}
          {corrections.map((corr) => (
            <div key={corr.id} className="rule-row">
              <span>
                OCR fix <strong>{corr.from}</strong> &rarr; <strong>{corr.to}</strong> ({labelFor(corr.fieldKey)})
              </span>
              <button type="button" className="tab" onClick={() => onDeleteRule(corr.id)}>
                Remove
              </button>
            </div>
          ))}
          {profiles.map((profile) => (
            <div key={profile.gstin} className="rule-row">
              <span>
                Supplier profile <strong>{profile.gstin}</strong> ({profile.name || "Unnamed"})
              </span>
              <button type="button" className="tab" onClick={() => onDeleteRule(`supplier:${profile.gstin}`)}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function RawText({ rawText, onPickLine }) {
  const lines = useMemo(
    () =>
      String(rawText || "")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !/^-{3,}\s*page\s+\d+/i.test(line)),
    [rawText]
  );

  return (
    <details className="raw card">
      <summary>OCR text (click any line to pick value for field mapping)</summary>
      <div className="ocr-lines">
        {lines.map((line, index) => (
          <button
            type="button"
            key={`${index}-${line.slice(0, 16)}`}
            className="ocr-line-btn"
            onClick={() => onPickLine(line)}
            title="Click to copy this line into the field mapper"
          >
            {line}
          </button>
        ))}
      </div>
    </details>
  );
}

function checkValue(check) {
  const read = check.detail.match(/^Read as (.+)\.$/);
  if (read) return read[1];
  const code = check.detail.match(/^([A-Z0-9]{4,}) is /);
  if (code) return code[1];
  if (/^No TDS/i.test(check.detail)) return "Not on this bill";
  if (check.id === "supply-type") return /inter-state/i.test(check.detail) ? "Inter-state" : "Intra-state";
  if (check.id === "line-items") return check.detail.replace(/\.$/, "");
  if (/gstin/i.test(check.id)) return check.detail.replace(/\.$/, "");
  const amount = check.detail.match(/(\d{1,3}(?:,\d{2,3})*\.\d{2})/);
  if (amount) return amount[1];
  return check.detail.replace(/\.$/, "");
}

function Checks({ checks, warnings }) {
  const failed = checks.filter((check) => check.status === "fail").length;
  const extra = (warnings || []).filter((warning) => !checks.some((check) => check.detail === warning));
  return (
    <section className="card">
      <div className="card-head">
        <h2>PDF Extraction Summary</h2>
        <span className={failed ? "pill bad" : "pill good"}>{failed ? `${failed} to review` : "All fields read"}</span>
      </div>
      <div className="field-grid">
        {checks.map((check) => (
          <article key={check.id} className={`field-box ${check.status}`} title={check.detail}>
            <header>
              <span>{check.label}</span>
              <em className={`mark ${check.status}`}>{check.status === "fail" ? "Check" : check.status === "skip" ? "—" : "OK"}</em>
            </header>
            <strong>{checkValue(check)}</strong>
          </article>
        ))}
      </div>
      {extra.length > 0 && (
        <ul className="warnings">
          {extra.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Tax({ fields, onAssign }) {
  const rows = fields.tax.rows;
  return (
    <section className="card">
      <div className="card-head">
        <h2>GST and TDS</h2>
      </div>
      {rows.length === 0 ? (
        <p className="empty">Tax breakup was not read from this copy.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Tax</th>
              <th>Rate</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <TaxRows key={`${row.taxRatePercent}-${index}`} row={row} />
            ))}
          </tbody>
        </table>
      )}
      <dl className="grid">
        <Field label="TDS section" value={fields.tds?.section} fieldKey="tds.section" onAssign={onAssign} />
        <Field
          label="TDS rate"
          value={fields.tds ? percent(fields.tds.ratePercent) : null}
          rawValue={fields.tds?.ratePercent}
          fieldKey="tds.ratePercent"
          onAssign={onAssign}
        />
        <Field
          label="TDS amount"
          value={fields.tds ? inr(fields.tds.amount) : null}
          rawValue={fields.tds?.amount}
          fieldKey="tds.amount"
          onAssign={onAssign}
        />
      </dl>
    </section>
  );
}

function TaxRows({ row }) {
  return (
    <>
      <tr>
        <td>Taxable value{row.taxRatePercent != null ? ` @ ${percent(row.taxRatePercent)}` : ""}</td>
        <td>{percent(row.taxRatePercent)}</td>
        <td className="num">{inr(row.taxableValue)}</td>
      </tr>
      <tr>
        <td>CGST</td>
        <td>{percent(row.cgstRatePercent)}</td>
        <td className="num">{inr(row.cgstAmount)}</td>
      </tr>
      <tr>
        <td>SGST</td>
        <td>{percent(row.sgstRatePercent)}</td>
        <td className="num">{inr(row.sgstAmount)}</td>
      </tr>
      <tr>
        <td>IGST</td>
        <td>{percent(row.igstRatePercent)}</td>
        <td className="num">{inr(row.igstAmount)}</td>
      </tr>
    </>
  );
}

function Party({ title, party, onAssign }) {
  const prefix = title.toLowerCase();
  return (
    <section className="card">
      <h2>{title}</h2>
      <dl className="stack">
        <Field label="Name" value={party.name} fieldKey={`${prefix}.name`} onAssign={onAssign} />
        <Field label="GSTIN" value={party.gstin} fieldKey={`${prefix}.gstin`} onAssign={onAssign} />
        <Field label="State code" value={party.stateCode} />
        <Field label="Address" value={party.address} fieldKey={`${prefix}.address`} onAssign={onAssign} />
        {title === "Supplier" && <Field label="Phone" value={party.phone} fieldKey="supplier.phone" onAssign={onAssign} />}
        {title === "Supplier" && <Field label="Email" value={party.email} fieldKey="supplier.email" onAssign={onAssign} />}
        {title === "Buyer" && (
          <Field label="Delivery address" value={party.deliveryAddress} fieldKey="buyer.deliveryAddress" onAssign={onAssign} />
        )}
      </dl>
    </section>
  );
}

function InvoiceMeta({ invoice, onAssign }) {
  return (
    <section className="card">
      <h2>Invoice</h2>
      <dl className="grid">
        <Field label="Type" value={invoice.documentType} fieldKey="invoice.documentType" onAssign={onAssign} />
        <Field label="Invoice number" value={invoice.number} fieldKey="invoice.number" onAssign={onAssign} />
        <Field label="Invoice date" value={invoice.date} fieldKey="invoice.date" onAssign={onAssign} />
        <Field label="D.C. number" value={invoice.dcNumber} fieldKey="invoice.dcNumber" onAssign={onAssign} />
        <Field label="D.C. date" value={invoice.dcDate} fieldKey="invoice.dcDate" onAssign={onAssign} />
        <Field label="P.O. number" value={invoice.poNumber} fieldKey="invoice.poNumber" onAssign={onAssign} />
        <Field label="P.O. date" value={invoice.poDate} fieldKey="invoice.poDate" onAssign={onAssign} />
        <Field label="Dispatch" value={invoice.dispatchThrough} fieldKey="invoice.dispatchThrough" onAssign={onAssign} />
        <Field label="Destination" value={invoice.destination} fieldKey="invoice.destination" onAssign={onAssign} />
        <Field label="No. of articles" value={invoice.articleCount} fieldKey="invoice.articleCount" onAssign={onAssign} />
      </dl>
    </section>
  );
}

function Lines({ lines }) {
  return (
    <section className="card">
      <div className="card-head">
        <h2>Line items</h2>
        <span className={lines.length ? "pill good" : "pill bad"}>
          {lines.length === 1 ? "1 line" : `${lines.length} lines`}
        </span>
      </div>
      {lines.length === 0 ? (
        <p className="empty">No goods line was read.</p>
      ) : (
        lines.map((line, index) => (
          <article key={`${line.hsnSac}-${index}`} className="line-card">
            {lines.length > 1 && <p className="line-index">Line {index + 1}</p>}
            <div className="field-grid">
              <LineField label="Description" value={line.description} wide />
              <LineField label="HSN / SAC" value={line.hsnSac} />
              <LineField
                label="Quantity"
                value={line.quantity == null ? null : `${line.quantity}${line.unit ? ` ${line.unit}` : ""}`}
              />
              <LineField label="Rate" value={inr(line.rate)} />
              <LineField label="Tax" value={percent(line.taxRatePercent)} />
              <LineField label="Amount" value={inr(line.amount)} />
            </div>
          </article>
        ))
      )}
    </section>
  );
}

function LineField({ label, value, wide }) {
  const missing = value == null || value === "" || value === "—";
  return (
    <div className={wide ? "field-box wide" : "field-box"}>
      <header>
        <span>{label}</span>
      </header>
      <strong className={missing ? "missing" : ""}>{text(value)}</strong>
    </div>
  );
}

function Totals({ totals, bank, onAssign }) {
  return (
    <div className="pair">
      <section className="card">
        <h2>Totals</h2>
        <dl className="stack">
          <Field label="Sub total" value={inr(totals.subTotal)} rawValue={totals.subTotal} fieldKey="totals.subTotal" onAssign={onAssign} />
          <Field label="Tax amount" value={inr(totals.taxAmount)} rawValue={totals.taxAmount} fieldKey="totals.taxAmount" onAssign={onAssign} />
          <Field
            label="Round off"
            value={totals.roundOff == null ? null : inr(totals.roundOff)}
            rawValue={totals.roundOff}
            fieldKey="totals.roundOff"
            onAssign={onAssign}
          />
          <Field label="Nett amount" value={inr(totals.netAmount)} rawValue={totals.netAmount} fieldKey="totals.netAmount" onAssign={onAssign} />
          <Field label="Amount in words" value={totals.amountInWords} fieldKey="totals.amountInWords" onAssign={onAssign} />
        </dl>
      </section>
      <section className="card">
        <h2>Bank</h2>
        <dl className="stack">
          <Field label="Bank" value={bank.name} fieldKey="bank.name" onAssign={onAssign} />
          <Field label="Account number" value={bank.accountNumber} fieldKey="bank.accountNumber" onAssign={onAssign} />
          <Field label="IFSC" value={bank.ifsc} fieldKey="bank.ifsc" onAssign={onAssign} />
          <Field label="Branch" value={bank.branch} fieldKey="bank.branch" onAssign={onAssign} />
        </dl>
      </section>
    </div>
  );
}

function Field({ label, value, rawValue, fieldKey, onAssign }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const missing = value == null || value === "" || value === "—";

  function startEdit() {
    setDraft(rawValue != null ? String(rawValue) : missing ? "" : String(value));
    setEditing(true);
  }

  function commitEdit() {
    setEditing(false);
    if (fieldKey && onAssign && draft.trim() !== String(rawValue ?? (missing ? "" : value))) {
      onAssign({ fieldKey, value: draft.trim(), sourceValue: draft.trim(), autoTrain: true });
    }
  }

  return (
    <div className="field-row">
      <dt>{label}</dt>
      {editing ? (
        <dd className="inline-edit">
          <input
            type="text"
            className="value-input compact"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitEdit();
              if (e.key === "Escape") setEditing(false);
            }}
            autoFocus
          />
          <button type="button" className="tab on" onClick={commitEdit}>
            Save
          </button>
        </dd>
      ) : (
        <dd className={missing ? "missing editable" : "editable"}>
          <span>{text(value)}</span>
          {fieldKey && onAssign && (
            <button type="button" className="edit-link" onClick={startEdit} title={`Edit ${label}`}>
              {missing ? "Set" : "Edit"}
            </button>
          )}
        </dd>
      )}
    </div>
  );
}
