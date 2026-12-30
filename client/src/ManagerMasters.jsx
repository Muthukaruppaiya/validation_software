import { useEffect, useMemo, useState } from "react";
import { BuildingIcon, DatabaseIcon, PlusCircleIcon, RefreshIcon, ShieldCheckIcon, SlidersIcon } from "./Icons";
import SearchSuggestSelect from "./SearchSuggestSelect";
import {
  deleteTaxGlRuleApi,
  deleteTdsRuleApi,
  fetchMasters,
  saveCompanySettingsApi,
  saveGlCodeApi,
  saveSupplierApi,
  saveTaxGlRuleApi,
  saveTdsRuleApi,
} from "./api";

const INITIAL_SUPPLIER = {
  code: "",
  name: "",
  gstin: "",
  gstinStatus: "Active",
  vendorCategory: "",
  defaultTdsSection: "",
  defaultTdsRate: "",
  eInvoiceApplicable: false,
  tdsExempt: false,
};

const INITIAL_GL = {
  code: "",
  description: "",
  prefix: "PL",
  nature: "PROFIT & LOSS ACCOUNT",
  gstRate: 18,
  sacHsn: "",
  tdsSection: "",
  tdsRate: 0,
  itcCategory: "Eligible",
  rcmRequired: false,
};

const INITIAL_TDS = {
  id: null,
  partyCategory: "",
  tdsSection: "194J",
  tdsRatePercent: "10",
  glCode: "GL1955",
};

const INITIAL_TAX_GL = {
  id: null,
  taxType: "CGST",
  ratePercent: "9",
  glCode: "GL7306",
  category: "STANDARD",
};

function decodePanHint(gstin) {
  const clean = String(gstin || "").trim().toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (clean.length < 6) return "";
  const fourth = clean[5];
  if (fourth === "P" || fourth === "H") return `PAN 4th char '${fourth}' → 1% TDS u/s 194C`;
  if (fourth === "C" || fourth === "F") return `PAN 4th char '${fourth}' → 2% TDS u/s 194C`;
  return `PAN: ${clean.slice(2, 12)}`;
}

export default function ManagerMasters({ session, onNotify }) {
  const [masters, setMasters] = useState(null);
  const [tab, setTab] = useState("supplier");
  const [supForm, setSupForm] = useState(INITIAL_SUPPLIER);
  const [glForm, setGlForm] = useState(INITIAL_GL);
  const [tdsForm, setTdsForm] = useState(INITIAL_TDS);
  const [taxGlForm, setTaxGlForm] = useState(INITIAL_TAX_GL);
  const [newPeriod, setNewPeriod] = useState("");
  const [tdsGlEdit, setTdsGlEdit] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  function applyMasters(data) {
    setMasters(data);
    if (data?.company?.tdsGlCode) {
      setTdsGlEdit(data.company.tdsGlCode);
    }
  }

  async function reloadMasters() {
    try {
      const data = await fetchMasters();
      applyMasters(data);
    } catch (err) {
      setError(err.message || "Could not load PostgreSQL masters.");
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchMasters()
      .then((data) => {
        if (!cancelled) applyMasters(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Could not load PostgreSQL masters.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const suppliers = useMemo(() => masters?.suppliers || [], [masters]);
  const glCodes = useMemo(() => masters?.glCodes || [], [masters]);
  const tdsRules = useMemo(() => masters?.tdsRules || [], [masters]);
  const taxGlRules = useMemo(() => masters?.taxGlRules || [], [masters]);
  const openPeriods = useMemo(() => masters?.company?.openPeriods || [], [masters]);

  const existingSupplier = useMemo(() => {
    const code = supForm.code.trim().toUpperCase();
    return code ? suppliers.find((s) => s.code.toUpperCase() === code) || null : null;
  }, [suppliers, supForm.code]);

  const existingGl = useMemo(() => {
    const code = glForm.code.trim().toUpperCase();
    return code ? glCodes.find((g) => g.code.toUpperCase() === code) || null : null;
  }, [glCodes, glForm.code]);

  function loadSupplierIntoForm(code, item) {
    if (!item) return;
    setSupForm({
      code: item.code || code || "",
      name: item.name || "",
      gstin: item.gstin || "",
      gstinStatus: item.gstinStatus || "Active",
      vendorCategory: item.vendorCategory || "",
      defaultTdsSection: item.defaultTdsSection || "",
      defaultTdsRate: item.defaultTdsRate != null ? String(item.defaultTdsRate) : "",
      eInvoiceApplicable: Boolean(item.eInvoiceApplicable),
      tdsExempt: Boolean(item.tdsExempt),
    });
    setStatus(`Loaded ${item.code} for quick review/update.`);
    setError("");
  }

  function loadGlIntoForm(code, item) {
    if (!item) return;
    const rule = (masters?.expenseNatures || []).find(
      (e) => e.glCode.toUpperCase() === String(item.code).toUpperCase()
    );
    setGlForm({
      code: item.code || code || "",
      description: item.description || "",
      prefix: item.prefix || (String(item.code || "").startsWith("GL") ? "GL" : "PL"),
      nature: item.nature || "PROFIT & LOSS ACCOUNT",
      gstRate: rule?.gstRates?.[0] ?? 18,
      sacHsn: (rule?.sacHsnCodes || []).join(", "),
      tdsSection: rule?.tdsSection || "",
      tdsRate: rule?.tdsRate ?? 0,
      itcCategory: rule?.itcCategory || "Eligible",
      rcmRequired: Boolean(rule?.rcmRequired),
    });
    setStatus(`Loaded ${item.code} for quick review/update.`);
    setError("");
  }

  async function handleAddSupplier(event) {
    event.preventDefault();
    const code = supForm.code.trim().toUpperCase();
    const name = supForm.name.trim();
    if (!code || !name) {
      setError("Please enter both Supplier A/C Code and Supplier Name.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await saveSupplierApi({
        ...supForm,
        code,
        name,
        gstin: supForm.gstin.trim().toUpperCase(),
        role: session?.role || "employee",
      });
      if (res.masters) applyMasters(res.masters);
      setStatus(`Saved Supplier ${code} · ${name} to PostgreSQL.`);
      setSupForm(INITIAL_SUPPLIER);
      if (onNotify) {
        onNotify({
          emoji: "🏢",
          title: existingSupplier ? "Supplier Updated!" : "Supplier Code Added!",
          detail: `${code} · ${name}`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err.message || "Could not save supplier code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddGl(event) {
    event.preventDefault();
    const code = glForm.code.trim().toUpperCase();
    const description = glForm.description.trim();
    if (!code || !description) {
      setError("Please enter both GL / PL Code and Description.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const sacHsnCodes = glForm.sacHsn
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await saveGlCodeApi({
        code,
        description,
        prefix: glForm.prefix,
        nature: glForm.nature,
        gstRates: [Number(glForm.gstRate || 0)],
        sacHsnCodes,
        tdsSection: glForm.tdsSection || null,
        tdsRate: Number(glForm.tdsRate || 0),
        itcCategory: glForm.itcCategory || "Eligible",
        rcmRequired: Boolean(glForm.rcmRequired),
        role: session?.role || "employee",
      });
      if (res.masters) applyMasters(res.masters);
      setStatus(`Saved GL / PL Code ${code} · ${description} to PostgreSQL.`);
      setGlForm(INITIAL_GL);
      if (onNotify) {
        onNotify({
          emoji: "📒",
          title: existingGl ? "GL Code Updated!" : "GL Code Added!",
          detail: `${code} · ${description}`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err.message || "Could not save GL code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTdsRule(event) {
    event.preventDefault();
    const partyCategory = tdsForm.partyCategory.trim().toUpperCase();
    if (!partyCategory || tdsForm.tdsRatePercent === "") {
      setError("Please enter both TDS Party Category and TDS Rate (%).");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await saveTdsRuleApi({
        id: tdsForm.id,
        partyCategory,
        tdsSection: tdsForm.tdsSection.trim().toUpperCase(),
        tdsRatePercent: Number(tdsForm.tdsRatePercent),
        glCode: tdsForm.glCode.trim().toUpperCase(),
        role: session?.role || "employee",
      });
      if (res.masters) applyMasters(res.masters);
      setStatus(`Saved TDS rule: ${partyCategory} (${tdsForm.tdsRatePercent}% ${tdsForm.tdsSection || ""}).`);
      setTdsForm(INITIAL_TDS);
      if (onNotify) {
        onNotify({
          emoji: "📑",
          title: tdsForm.id ? "TDS Rule Updated!" : "TDS Rule Added!",
          detail: `${partyCategory} · ${tdsForm.tdsRatePercent}%`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err.message || "Could not save TDS rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTdsRule(rule) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await deleteTdsRuleApi(rule.id, session?.role || "employee");
      if (res.masters) applyMasters(res.masters);
      setStatus(`Deleted TDS rule ${rule.partyCategory}.`);
      if (tdsForm.id === rule.id) setTdsForm(INITIAL_TDS);
    } catch (err) {
      setError(err.message || "Could not delete TDS rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTaxGlRule(event) {
    event.preventDefault();
    const glCode = taxGlForm.glCode.trim().toUpperCase();
    if (!glCode || taxGlForm.ratePercent === "") {
      setError("Please enter GL code and GST tax rate (%).");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await saveTaxGlRuleApi({
        id: taxGlForm.id,
        taxType: taxGlForm.taxType,
        glCode,
        ratePercent: Number(taxGlForm.ratePercent),
        category: taxGlForm.category.trim().toUpperCase() || "STANDARD",
        role: session?.role || "employee",
      });
      if (res.masters) applyMasters(res.masters);
      setStatus(`Saved Tax GL rule: ${taxGlForm.taxType} ${taxGlForm.ratePercent}% → ${glCode}.`);
      setTaxGlForm(INITIAL_TAX_GL);
      if (onNotify) {
        onNotify({
          emoji: "🧾",
          title: "Tax GL Rule Saved!",
          detail: `${taxGlForm.taxType} ${taxGlForm.ratePercent}% · ${glCode}`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err.message || "Could not save Tax GL rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTaxGlRule(rule) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await deleteTaxGlRuleApi(rule.id, session?.role || "employee");
      if (res.masters) applyMasters(res.masters);
      setStatus(`Deleted Tax GL rule ${rule.taxType} ${rule.ratePercent}%.`);
      if (taxGlForm.id === rule.id) setTaxGlForm(INITIAL_TAX_GL);
    } catch (err) {
      setError(err.message || "Could not delete Tax GL rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateCompany(nextPeriods, nextTdsGl = tdsGlEdit) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await saveCompanySettingsApi({
        tdsGlCode: nextTdsGl,
        openPeriods: nextPeriods,
        role: session?.role || "employee",
      });
      if (res.masters) applyMasters(res.masters);
      setNewPeriod("");
      setStatus("Updated PostgreSQL company settings & open periods.");
      if (onNotify) {
        onNotify({
          emoji: "📅",
          title: "Posting Settings Saved!",
          detail: `${nextPeriods.length} open periods · TDS GL ${nextTdsGl}`,
          tone: "success",
        });
      }
    } catch (err) {
      setError(err.message || "Could not update company settings.");
    } finally {
      setBusy(false);
    }
  }

  const panHint = decodePanHint(supForm.gstin);

  return (
    <div className="voucher-stack">
      <section className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Manager Only · Master Data Registry</p>
            <h2 className="with-ico">
              <DatabaseIcon size={18} />
              Add Supplier, GL Code, TDS &amp; Tax Rules
            </h2>
            <p className="mapper-sub">
              PostgreSQL · {suppliers.length} suppliers · {glCodes.length} GL/PL · {tdsRules.length} TDS rules · {taxGlRules.length} Tax GL rules
            </p>
          </div>
          <div className="actions-inline">
            <button
              type="button"
              className={tab === "supplier" ? "tab on with-ico" : "tab with-ico"}
              onClick={() => {
                setTab("supplier");
                setError("");
                setStatus("");
              }}
            >
              <BuildingIcon size={14} />
              Supplier ({suppliers.length})
            </button>
            <button
              type="button"
              className={tab === "gl" ? "tab on with-ico" : "tab with-ico"}
              onClick={() => {
                setTab("gl");
                setError("");
                setStatus("");
              }}
            >
              <PlusCircleIcon size={14} />
              GL / PL ({glCodes.length})
            </button>
            <button
              type="button"
              className={tab === "tds" ? "tab on with-ico" : "tab with-ico"}
              onClick={() => {
                setTab("tds");
                setError("");
                setStatus("");
              }}
            >
              <ShieldCheckIcon size={14} />
              TDS Rules ({tdsRules.length})
            </button>
            <button
              type="button"
              className={tab === "tax" ? "tab on with-ico" : "tab with-ico"}
              onClick={() => {
                setTab("tax");
                setError("");
                setStatus("");
              }}
            >
              <SlidersIcon size={14} />
              Tax GL &amp; Periods ({taxGlRules.length})
            </button>
            <button
              type="button"
              className="tab with-ico"
              disabled={busy}
              onClick={reloadMasters}
            >
              <RefreshIcon size={14} />
              Refresh
            </button>
          </div>
        </div>

        {status && <p className="notice">{status}</p>}
        {error && <p className="error">{error}</p>}

        {tab === "supplier" && (
          <form className="tag-detail-stack" onSubmit={handleAddSupplier}>
            <div className="v-field">
              <span>Search Existing Supplier First (Name, A/C Code, or GSTIN)</span>
              <SearchSuggestSelect
                items={suppliers}
                value={supForm.code}
                onChange={loadSupplierIntoForm}
                placeholder="Type supplier letter, CL code, or GSTIN (e.g. 33AA…)…"
                emptyText="No existing supplier found — enter details below to add a new Supplier Code."
              />
            </div>

            <div className="v-grid-3">
              <label className="v-field">
                <span>
                  Supplier A/C Code *{" "}
                  {existingSupplier && <em className="code-exists-tag">Exists in DB (Update)</em>}
                </span>
                <input
                  type="text"
                  className="value-input"
                  value={supForm.code}
                  onChange={(e) => setSupForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="e.g. CLL0099"
                  required
                />
              </label>

              <label className="v-field">
                <span>Supplier Legal Name *</span>
                <input
                  type="text"
                  className="value-input"
                  value={supForm.name}
                  onChange={(e) => setSupForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. LOTUS TECH COMPUTERS"
                  required
                />
              </label>

              <label className="v-field">
                <span>GSTIN (15-char) {panHint && `· ${panHint}`}</span>
                <input
                  type="text"
                  className="value-input"
                  value={supForm.gstin}
                  onChange={(e) => setSupForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                  placeholder="e.g. 33BQUPP8499M1ZH"
                  maxLength={15}
                />
              </label>
            </div>

            <div className="v-grid-3">
              <label className="v-field">
                <span>Vendor Category / Rule</span>
                <select
                  className="field-select"
                  value={supForm.vendorCategory}
                  onChange={(e) => {
                    const cat = e.target.value;
                    setSupForm((p) => ({
                      ...p,
                      vendorCategory: cat,
                      defaultTdsSection: cat === "LEGAL FEES & RECRUITMENT" ? "194J" : p.defaultTdsSection,
                      defaultTdsRate: cat === "LEGAL FEES & RECRUITMENT" ? "10" : p.defaultTdsRate,
                    }));
                  }}
                >
                  <option value="">Standard Vendor (PAN 194C / Invoice rules)</option>
                  <option value="LEGAL FEES & RECRUITMENT">LEGAL FEES &amp; RECRUITMENT (194J · 10%)</option>
                </select>
              </label>

              <label className="v-field">
                <span>Default TDS Section</span>
                <select
                  className="field-select"
                  value={supForm.defaultTdsSection}
                  onChange={(e) => setSupForm((p) => ({ ...p, defaultTdsSection: e.target.value }))}
                >
                  <option value="">Auto from PAN / Expense</option>
                  <option value="194C">194C · Contractor</option>
                  <option value="194J">194J · Professional / Legal</option>
                  <option value="194I">194I · Rent</option>
                  <option value="194H">194H · Commission</option>
                </select>
              </label>

              <label className="v-field">
                <span>Default TDS Rate (%) &amp; Status</span>
                <div className="actions-inline">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    className="value-input"
                    value={supForm.defaultTdsRate}
                    onChange={(e) => setSupForm((p) => ({ ...p, defaultTdsRate: e.target.value }))}
                    placeholder="Auto"
                  />
                  <select
                    className="field-select"
                    value={supForm.gstinStatus}
                    onChange={(e) => setSupForm((p) => ({ ...p, gstinStatus: e.target.value }))}
                  >
                    <option value="Active">Active</option>
                    <option value="Suspended">Suspended</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              </label>
            </div>

            <div className="actions">
              <label className="train-toggle">
                <input
                  type="checkbox"
                  checked={supForm.eInvoiceApplicable}
                  onChange={(e) => setSupForm((p) => ({ ...p, eInvoiceApplicable: e.target.checked }))}
                />
                <span>E-Invoice IRN Mandatory</span>
              </label>
              <label className="train-toggle">
                <input
                  type="checkbox"
                  checked={supForm.tdsExempt}
                  onChange={(e) => setSupForm((p) => ({ ...p, tdsExempt: e.target.checked }))}
                />
                <span>TDS Exempt Vendor</span>
              </label>
              <button type="submit" className="primary-btn with-ico" disabled={busy}>
                <PlusCircleIcon size={15} />
                {busy ? "Saving…" : existingSupplier ? "Update Supplier Code" : "Add Supplier Code"}
              </button>
            </div>
          </form>
        )}

        {tab === "gl" && (
          <form className="tag-detail-stack" onSubmit={handleAddGl}>
            <div className="v-field">
              <span>Search Existing GL / PL Code First</span>
              <SearchSuggestSelect
                items={glCodes}
                value={glForm.code}
                getCode={(g) => g.code}
                getLabel={(g) => g.description}
                getGstin={() => ""}
                getExtra={(g) => g.prefix}
                onChange={loadGlIntoForm}
                placeholder="Type GL/PL code or description (e.g. PL7543A, REPAIR)…"
                emptyText="No existing GL code matched — enter details below to add a new GL Code."
              />
            </div>

            <div className="v-grid-3">
              <label className="v-field">
                <span>
                  GL / PL Code *{" "}
                  {existingGl && <em className="code-exists-tag">Exists in DB (Update)</em>}
                </span>
                <input
                  type="text"
                  className="value-input"
                  value={glForm.code}
                  onChange={(e) => {
                    const code = e.target.value.toUpperCase();
                    const prefix = code.startsWith("GL") ? "GL" : code.startsWith("PL") ? "PL" : glForm.prefix;
                    setGlForm((p) => ({
                      ...p,
                      code,
                      prefix,
                      nature: prefix === "GL" ? "GENERAL LEDGER" : "PROFIT & LOSS ACCOUNT",
                    }));
                  }}
                  placeholder="e.g. PL7543A or GL7401"
                  required
                />
              </label>

              <label className="v-field">
                <span>GL Description / Name *</span>
                <input
                  type="text"
                  className="value-input"
                  value={glForm.description}
                  onChange={(e) => setGlForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="e.g. COMPUTER HARDWARE & NETWORKING"
                  required
                />
              </label>

              <label className="v-field">
                <span>Ledger Type (Prefix)</span>
                <select
                  className="field-select"
                  value={glForm.prefix}
                  onChange={(e) =>
                    setGlForm((p) => ({
                      ...p,
                      prefix: e.target.value,
                      nature: e.target.value === "GL" ? "GENERAL LEDGER" : "PROFIT & LOSS ACCOUNT",
                    }))
                  }
                >
                  <option value="PL">PL · Profit &amp; Loss Expense</option>
                  <option value="GL">GL · General Ledger</option>
                </select>
              </label>
            </div>

            <div className="v-grid-3">
              <label className="v-field">
                <span>Default GST Rate (%)</span>
                <select
                  className="field-select"
                  value={glForm.gstRate}
                  onChange={(e) => setGlForm((p) => ({ ...p, gstRate: Number(e.target.value) }))}
                >
                  {[0, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
                </select>
              </label>

              <label className="v-field">
                <span>Default HSN / SAC Codes</span>
                <input
                  type="text"
                  className="value-input"
                  value={glForm.sacHsn}
                  onChange={(e) => setGlForm((p) => ({ ...p, sacHsn: e.target.value }))}
                  placeholder="e.g. 8471, 998314"
                />
              </label>

              <label className="v-field">
                <span>Default TDS Section &amp; Rate (%)</span>
                <div className="actions-inline">
                  <select
                    className="field-select"
                    value={glForm.tdsSection}
                    onChange={(e) => setGlForm((p) => ({ ...p, tdsSection: e.target.value }))}
                  >
                    <option value="">No Default TDS</option>
                    <option value="194C">194C</option>
                    <option value="194J">194J</option>
                    <option value="194I">194I</option>
                    <option value="194H">194H</option>
                  </select>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    className="value-input"
                    value={glForm.tdsRate}
                    onChange={(e) => setGlForm((p) => ({ ...p, tdsRate: e.target.value }))}
                    placeholder="%"
                  />
                </div>
              </label>
            </div>

            <div className="actions">
              <label className="v-field" style={{ minWidth: "200px" }}>
                <span>ITC Category</span>
                <select
                  className="field-select"
                  value={glForm.itcCategory}
                  onChange={(e) => setGlForm((p) => ({ ...p, itcCategory: e.target.value }))}
                >
                  <option value="Eligible">Eligible</option>
                  <option value="Blocked u/s 17(5)">Blocked u/s 17(5)</option>
                  <option value="RCM Cash Payment">RCM Cash Payment</option>
                </select>
              </label>
              <label className="train-toggle">
                <input
                  type="checkbox"
                  checked={glForm.rcmRequired}
                  onChange={(e) => setGlForm((p) => ({ ...p, rcmRequired: e.target.checked }))}
                />
                <span>RCM Applicable</span>
              </label>
              <button type="submit" className="primary-btn with-ico" disabled={busy}>
                <PlusCircleIcon size={15} />
                {busy ? "Saving…" : existingGl ? "Update GL Code" : "Add GL Code"}
              </button>
            </div>
          </form>
        )}

        {tab === "tds" && (
          <div className="tag-detail-stack">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Party / TDS Category (in PostgreSQL)</th>
                    <th>TDS Section</th>
                    <th className="num">TDS Rate %</th>
                    <th>GL Code</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tdsRules.map((rule) => (
                    <tr key={rule.id || rule.partyCategory}>
                      <td>#{rule.id}</td>
                      <td><strong>{rule.partyCategory}</strong></td>
                      <td>{rule.tdsSection || "—"}</td>
                      <td className="num"><strong>{rule.tdsRatePercent}%</strong></td>
                      <td>{rule.glCode || masters?.company?.tdsGlCode || "GL1955"}</td>
                      <td className="num">
                        <div className="actions-inline" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="edit-link"
                            onClick={() =>
                              setTdsForm({
                                id: rule.id,
                                partyCategory: rule.partyCategory,
                                tdsSection: rule.tdsSection || "",
                                tdsRatePercent: String(rule.tdsRatePercent ?? ""),
                                glCode: rule.glCode || "GL1955",
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="edit-link danger"
                            onClick={() => handleDeleteTdsRule(rule)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!tdsRules.length && (
                    <tr>
                      <td colSpan={6} className="mapper-sub">No TDS rules in PostgreSQL yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <form className="tag-detail-stack" onSubmit={handleSaveTdsRule}>
              <div className="card-head">
                <h3>{tdsForm.id ? `Edit TDS Rule #${tdsForm.id}` : "Add New TDS Percentage Rule"}</h3>
                {tdsForm.id && (
                  <button
                    type="button"
                    className="tab"
                    onClick={() => setTdsForm(INITIAL_TDS)}
                  >
                    Clear / New Rule
                  </button>
                )}
              </div>

              <div className="v-grid-3">
                <label className="v-field">
                  <span>Party / Expense TDS Category *</span>
                  <input
                    type="text"
                    className="value-input"
                    value={tdsForm.partyCategory}
                    onChange={(e) => setTdsForm((p) => ({ ...p, partyCategory: e.target.value.toUpperCase() }))}
                    placeholder="e.g. AUDIT FEES or RENT - BUILDING"
                    required
                  />
                </label>

                <label className="v-field">
                  <span>TDS Section</span>
                  <select
                    className="field-select"
                    value={tdsForm.tdsSection}
                    onChange={(e) => setTdsForm((p) => ({ ...p, tdsSection: e.target.value }))}
                  >
                    <option value="194C">194C · Contractors / Advertisement</option>
                    <option value="194J">194J · Legal / Advocate / Consultancy / Audit</option>
                    <option value="194I">194I · Rent</option>
                    <option value="194H">194H · Commission / Brokerage</option>
                    <option value="194A">194A · Interest</option>
                    <option value="194Q">194Q · Purchase of Goods</option>
                  </select>
                </label>

                <label className="v-field">
                  <span>TDS Ledger GL Code</span>
                  <input
                    type="text"
                    className="value-input"
                    value={tdsForm.glCode}
                    onChange={(e) => setTdsForm((p) => ({ ...p, glCode: e.target.value.toUpperCase() }))}
                    placeholder="GL1955"
                  />
                </label>
              </div>

              <div className="v-grid-2">
                <label className="v-field">
                  <span>TDS Rate (%) *</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="30"
                    className="value-input"
                    value={tdsForm.tdsRatePercent}
                    onChange={(e) => setTdsForm((p) => ({ ...p, tdsRatePercent: e.target.value }))}
                    required
                  />
                  <div className="chip-row">
                    {[1, 1.5, 2, 5, 10].map((rate) => (
                      <button
                        type="button"
                        key={rate}
                        className={Number(tdsForm.tdsRatePercent) === rate ? "chip on" : "chip"}
                        onClick={() => setTdsForm((p) => ({ ...p, tdsRatePercent: String(rate) }))}
                      >
                        {rate}%
                      </button>
                    ))}
                  </div>
                </label>

                <div className="actions" style={{ alignItems: "flex-end" }}>
                  <button type="submit" className="primary-btn with-ico" disabled={busy}>
                    <PlusCircleIcon size={15} />
                    {busy ? "Saving…" : tdsForm.id ? "Update TDS Rule" : "Add TDS Rule to DB"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {tab === "tax" && (
          <div className="tag-detail-stack">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Tax Type</th>
                    <th className="num">Rate %</th>
                    <th>GL Code</th>
                    <th>Category</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {taxGlRules.map((rule) => (
                    <tr key={rule.id || `${rule.taxType}-${rule.glCode}-${rule.ratePercent}`}>
                      <td>#{rule.id}</td>
                      <td><strong>{rule.taxType}</strong></td>
                      <td className="num"><strong>{rule.ratePercent}%</strong></td>
                      <td><strong>{rule.glCode}</strong></td>
                      <td>{rule.category}</td>
                      <td className="num">
                        <div className="actions-inline" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="edit-link"
                            onClick={() =>
                              setTaxGlForm({
                                id: rule.id,
                                taxType: rule.taxType,
                                ratePercent: String(rule.ratePercent),
                                glCode: rule.glCode,
                                category: rule.category,
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="edit-link danger"
                            onClick={() => handleDeleteTaxGlRule(rule)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form className="tag-detail-stack" onSubmit={handleSaveTaxGlRule}>
              <div className="card-head">
                <h3>{taxGlForm.id ? `Edit Tax GL Rule #${taxGlForm.id}` : "Add New GST Tax GL Rule"}</h3>
                {taxGlForm.id && (
                  <button type="button" className="tab" onClick={() => setTaxGlForm(INITIAL_TAX_GL)}>
                    Clear / New Rule
                  </button>
                )}
              </div>
              <div className="v-grid-3">
                <label className="v-field">
                  <span>Tax Type *</span>
                  <select
                    className="field-select"
                    value={taxGlForm.taxType}
                    onChange={(e) => setTaxGlForm((p) => ({ ...p, taxType: e.target.value }))}
                  >
                    <option value="CGST">CGST</option>
                    <option value="SGST">SGST</option>
                    <option value="IGST">IGST</option>
                  </select>
                </label>

                <label className="v-field">
                  <span>Rate (%) *</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="28"
                    className="value-input"
                    value={taxGlForm.ratePercent}
                    onChange={(e) => setTaxGlForm((p) => ({ ...p, ratePercent: e.target.value }))}
                    required
                  />
                </label>

                <label className="v-field">
                  <span>Tax Input GL Code *</span>
                  <input
                    type="text"
                    className="value-input"
                    value={taxGlForm.glCode}
                    onChange={(e) => setTaxGlForm((p) => ({ ...p, glCode: e.target.value.toUpperCase() }))}
                    placeholder="e.g. GL7306"
                    required
                  />
                </label>
              </div>
              <div className="v-grid-2">
                <label className="v-field">
                  <span>Category</span>
                  <input
                    type="text"
                    className="value-input"
                    value={taxGlForm.category}
                    onChange={(e) => setTaxGlForm((p) => ({ ...p, category: e.target.value.toUpperCase() }))}
                    placeholder="STANDARD or TRAVELLING EXP / UNIFORM"
                  />
                </label>
                <div className="actions" style={{ alignItems: "flex-end" }}>
                  <button type="submit" className="primary-btn with-ico" disabled={busy}>
                    <PlusCircleIcon size={15} />
                    {busy ? "Saving…" : taxGlForm.id ? "Update Tax GL Rule" : "Add Tax GL Rule to DB"}
                  </button>
                </div>
              </div>
            </form>

            <div className="training-panel">
              <div className="card-head">
                <h3>Open Posting Periods &amp; Default TDS GL (PostgreSQL)</h3>
              </div>
              <div className="chip-row" style={{ marginBottom: "12px" }}>
                {openPeriods.map((period) => (
                  <button
                    type="button"
                    key={period}
                    className="chip on"
                    title="Click to close/remove period"
                    disabled={busy}
                    onClick={() => handleUpdateCompany(openPeriods.filter((p) => p !== period))}
                  >
                    {period} ×
                  </button>
                ))}
              </div>
              <div className="v-grid-3">
                <label className="v-field">
                  <span>Add Open Period (YYYY-MM)</span>
                  <input
                    type="text"
                    className="value-input"
                    value={newPeriod}
                    onChange={(e) => setNewPeriod(e.target.value)}
                    placeholder="e.g. 2026-08 or 2026-09"
                  />
                </label>
                <label className="v-field">
                  <span>Default TDS GL Code</span>
                  <input
                    type="text"
                    className="value-input"
                    value={tdsGlEdit}
                    onChange={(e) => setTdsGlEdit(e.target.value.toUpperCase())}
                    placeholder="GL1955"
                  />
                </label>
                <div className="actions" style={{ alignItems: "flex-end" }}>
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={busy}
                    onClick={() => {
                      const trimmed = newPeriod.trim();
                      if (trimmed && !/^\d{4}-\d{2}$/.test(trimmed)) {
                        setError("Period must be YYYY-MM (for example 2026-08).");
                        return;
                      }
                      const next = trimmed ? [...new Set([...openPeriods, trimmed])].sort() : openPeriods;
                      handleUpdateCompany(next, tdsGlEdit);
                    }}
                  >
                    Save Period &amp; TDS GL
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
