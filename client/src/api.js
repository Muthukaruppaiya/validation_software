async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Could not read the invoice.");
  }
  return data;
}

export function checkHealth() {
  return fetch("/api/health").then(readResponse);
}

export async function extractFile(file) {
  const attempt = async () => {
    const body = new FormData();
    body.append("invoice", file);
    const res = await fetch("/api/invoices/extract", { method: "POST", body });
    if (res.status >= 502 && res.status <= 504) {
      throw new TypeError("Proxy restarting");
    }
    return readResponse(res);
  };
  try {
    return await attempt();
  } catch (err) {
    if (err instanceof TypeError || /failed to fetch|networkerror|restarting/i.test(err?.message || "")) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        return await attempt();
      } catch {
        throw new Error("API server is restarting or offline. Please wait 2 seconds and click Extract & Validate PDF again.");
      }
    }
    throw err;
  }
}

export function extractSample() {
  return fetch("/api/invoices/sample", { method: "POST" }).then(readResponse);
}

export function fetchTraining() {
  return fetch("/api/training").then(readResponse);
}

export function revalidateInvoice(payload) {
  return fetch("/api/invoices/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function trainInvoice(payload) {
  return fetch("/api/training/learn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function removeTrainingRule(ruleId) {
  return fetch(`/api/training/${encodeURIComponent(ruleId)}`, {
    method: "DELETE",
  }).then(readResponse);
}

export function clearTraining() {
  return fetch("/api/training", { method: "DELETE" }).then(readResponse);
}

export function fetchMasters() {
  return fetch("/api/masters").then(readResponse);
}

export function validateVoucherApi(payload) {
  return fetch("/api/vouchers/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function submitVoucherApi(payload) {
  return fetch("/api/vouchers/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function importExcelMasters(file) {
  const body = new FormData();
  body.append("excel", file);
  return fetch("/api/masters/import-excel", { method: "POST", body }).then(readResponse);
}

export function parseLedgerTextApi(text, existing = {}) {
  return fetch("/api/vouchers/parse-ledger", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, existing }),
  }).then(readResponse);
}

export function parseLedgerExcelApi(file) {
  const body = new FormData();
  body.append("excel", file);
  return fetch("/api/vouchers/parse-ledger", { method: "POST", body }).then(readResponse);
}

export function importGlExcelMasters(file) {
  const body = new FormData();
  body.append("excel", file);
  return fetch("/api/masters/import-gl-excel", { method: "POST", body }).then(readResponse);
}

export function previewFatranApi(payload) {
  return fetch("/api/vouchers/fatran-preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export async function exportFatranExcelApi(payload) {
  const response = await fetch("/api/vouchers/fatran-export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Could not export FATRAN Excel.");
  }
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const blob = await response.blob();
  return { blob, filename: match?.[1] || "FATRAN_VOUCHER.xls" };
}

export function saveExpenseGlApi(payload) {
  return fetch("/api/masters/expense-gl", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function saveGlCodeApi(payload) {
  return fetch("/api/masters/gl-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function saveSupplierApi(payload) {
  return fetch("/api/masters/supplier", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function saveTdsRuleApi(payload) {
  return fetch("/api/masters/tds-rule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function deleteTdsRuleApi(id, role = "manager") {
  return fetch(`/api/masters/tds-rule/${encodeURIComponent(id)}?role=${encodeURIComponent(role)}`, {
    method: "DELETE",
    headers: { "x-user-role": role },
  }).then(readResponse);
}

export function saveTaxGlRuleApi(payload) {
  return fetch("/api/masters/tax-gl-rule", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function deleteTaxGlRuleApi(id, role = "manager") {
  return fetch(`/api/masters/tax-gl-rule/${encodeURIComponent(id)}?role=${encodeURIComponent(role)}`, {
    method: "DELETE",
    headers: { "x-user-role": role },
  }).then(readResponse);
}

export function saveCompanySettingsApi(payload) {
  return fetch("/api/masters/company-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function fetchStoresApi() {
  return fetch("/api/stores").then(readResponse);
}

export function fetchApprovalsApi({ status = "", loginType = "HO", storeCode = "HO" } = {}) {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  params.set("loginType", loginType);
  params.set("storeCode", storeCode);
  return fetch(`/api/approvals?${params.toString()}`).then(readResponse);
}

export function sendToManagerApprovalApi(payload) {
  return fetch("/api/approvals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).then(readResponse);
}

export function reviewApprovalApi(id, decision, managerNote = "", scope = {}) {
  return fetch(`/api/approvals/${encodeURIComponent(id)}/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decision,
      managerNote,
      loginType: scope.loginType || "",
      storeCode: scope.storeCode || "",
    }),
  }).then(readResponse);
}
