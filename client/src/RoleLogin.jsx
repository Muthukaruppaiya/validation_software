import { useState } from "react";
import { BuildingIcon, FileSpreadsheetIcon, ShieldCheckIcon, StoreIcon, UploadFileIcon } from "./Icons";

const FALLBACK_STORES = [
  { code: "STR-UKK", name: "Ukkadam Service Store", city: "Coimbatore" },
  { code: "STR-TPR", name: "Tirupur Branch Store", city: "Tirupur" },
  { code: "STR-MDU", name: "Thiruparankundram Store", city: "Madurai" },
  { code: "STR-POL", name: "Pollachi Branch Store", city: "Pollachi" },
  { code: "STR-SAL", name: "Salem Branch Store", city: "Salem" },
];

export default function RoleLogin({
  stores = [],
  onLogin,
  pendingCount = 0,
  dbConnected,
  online,
  scopePreview,
  onScopePreviewChange,
}) {
  const storeList = stores.length ? stores : FALLBACK_STORES;
  const [loginType, setLoginType] = useState(scopePreview?.loginType || "HO");
  const [selectedStoreCode, setSelectedStoreCode] = useState(
    scopePreview?.loginType === "STORE" && scopePreview?.storeCode ? scopePreview.storeCode : storeList[0]?.code || "STR-UKK"
  );

  const activeStore = storeList.find((s) => s.code === selectedStoreCode) || storeList[0];

  function handleSelectType(nextType) {
    setLoginType(nextType);
    if (onScopePreviewChange) {
      if (nextType === "HO") {
        onScopePreviewChange({ loginType: "HO", storeCode: "HO", storeName: "Head Office (HO)" });
      } else if (activeStore) {
        onScopePreviewChange({ loginType: "STORE", storeCode: activeStore.code, storeName: activeStore.name });
      }
    }
  }

  function handlePickStore(code) {
    setSelectedStoreCode(code);
    const chosen = storeList.find((s) => s.code === code);
    if (chosen && onScopePreviewChange) {
      onScopePreviewChange({ loginType: "STORE", storeCode: chosen.code, storeName: chosen.name });
    }
  }

  function enterRole(role) {
    if (loginType === "STORE" && !activeStore) return;
    const session =
      loginType === "HO"
        ? { loginType: "HO", storeCode: "HO", storeName: "Head Office (HO)", role }
        : { loginType: "STORE", storeCode: activeStore.code, storeName: activeStore.name, role };
    onLogin(session);
  }

  const scopeLabel = loginType === "HO" ? "Head Office (HO)" : `${activeStore?.code} · ${activeStore?.name}`;

  return (
    <section className="login-stage" aria-label="Workspace Login">
      <div className="login-split-card">
        <aside className="login-brand-pane">
          <div className="login-brand-top">
            <div className="login-brand-logo">
              <span className="brand-badge glass">AC</span>
              <div>
                <p className="login-kicker">ABT Finance Control</p>
                <h1>Invoice Portal</h1>
              </div>
            </div>

            <div className="brand-metrics">
              <div className="brand-metric">
                <strong className="with-ico"><BuildingIcon size={15} /> HO &amp; Store</strong>
                <span>Isolated Data</span>
              </div>
              <div className="brand-metric">
                <strong className="with-ico"><FileSpreadsheetIcon size={15} /> FATRAN .xls</strong>
                <span>PDF Conversion</span>
              </div>
              <div className="brand-metric">
                <strong className="with-ico"><ShieldCheckIcon size={15} /> 2-Way Review</strong>
                <span>Copy + Excel</span>
              </div>
            </div>
          </div>

          <div className="login-health-bar">
            <span className={dbConnected ? "health-chip ok" : "health-chip down"}>
              <i className="conn-dot" />
              {dbConnected ? "PostgreSQL" : "DB Offline"}
            </span>
            <span className={online ? "health-chip ok" : "health-chip down"}>
              <i className="conn-dot" />
              {online ? "API Online" : "API Offline"}
            </span>
          </div>
        </aside>

        <div className="login-form-pane">
          <div className="login-form-head">
            <p className="eyebrow">Select Login</p>
            <h2>{scopeLabel}</h2>
          </div>

          <div className="segmented-switch" role="tablist" aria-label="Login type">
            <button
              type="button"
              role="tab"
              aria-selected={loginType === "HO"}
              className={loginType === "HO" ? "seg-btn on" : "seg-btn"}
              onClick={() => handleSelectType("HO")}
            >
              <BuildingIcon size={15} />
              HO Login
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={loginType === "STORE"}
              className={loginType === "STORE" ? "seg-btn on" : "seg-btn"}
              onClick={() => handleSelectType("STORE")}
            >
              <StoreIcon size={15} />
              Store Login
            </button>
          </div>

          {loginType === "STORE" && (
            <div className="store-select-panel">
              <label className="v-field">
                <span className="with-ico"><StoreIcon size={14} /> Store</span>
                <select
                  className="field-select store-select-lg"
                  value={selectedStoreCode}
                  onChange={(e) => handlePickStore(e.target.value)}
                >
                  {storeList.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name} ({s.city})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="portal-btn-stack">
            <button type="button" className="portal-btn employee" onClick={() => enterRole("employee")}>
              <span className="portal-icon emp">
                <UploadFileIcon size={20} />
              </span>
              <div className="portal-btn-text">
                <div className="portal-btn-title">
                  <strong>Employee Account</strong>
                  <span className="pill neutral">Upload &amp; Export</span>
                </div>
              </div>
              <span className="portal-arrow">→</span>
            </button>

            <button type="button" className="portal-btn manager" onClick={() => enterRole("manager")}>
              <span className="portal-icon mgr">
                <ShieldCheckIcon size={20} />
              </span>
              <div className="portal-btn-text">
                <div className="portal-btn-title">
                  <strong>Manager Approval</strong>
                  <span className={pendingCount > 0 ? "pill warn" : "pill good"}>
                    {pendingCount} Pending
                  </span>
                </div>
              </div>
              <span className="portal-arrow">→</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
