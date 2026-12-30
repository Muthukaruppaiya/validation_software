import { closePool, getPool, initDb } from "./db.js";

export const STATE_NAMES = {
  "01": "Jammu & Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman & Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
};

export function emptyMasterData() {
  return {
    company: {
      name: "ABT MARUTHI (POL)",
      gstin: "33AABCA8398K1ZA",
      stateCode: "33",
      stateName: "Tamil Nadu",
      tdsGlCode: "GL1955",
      openPeriods: ["2026-10", "2026-11", "2026-12", "2027-01"],
    },
    suppliers: [],
    taxGlRules: [],
    tdsRules: [],
    expenseNatures: [],
    glCodes: [],
    postedBills: [],
    gstr2bBills: [],
    incomingVouchers: [],
    dbConnected: false,
    dbError: null,
  };
}

export async function loadMasterDataFromDb() {
  const base = emptyMasterData();
  try {
    await initDb();
    const db = getPool();

    const [
      companyRes,
      suppliersRes,
      taxGlRes,
      tdsRes,
      expenseRes,
      glCodesRes,
      postedRes,
      gstr2bRes,
      incomingRes,
    ] = await Promise.all([
      db.query("SELECT name, gstin, state_code, state_name, tds_gl_code, open_periods FROM company_settings WHERE id = 1"),
      db.query(
        `SELECT slno, code, name, gstin, gstin_status, pan, state_code, state_name,
                e_invoice_applicable, tds_exempt, lower_tds_rate,
                vendor_category, default_tds_section, default_tds_rate
         FROM suppliers
         ORDER BY slno NULLS LAST, code ASC`
      ),
      db.query("SELECT id, tax_type, gl_code, rate_percent, category FROM tax_gl_rules ORDER BY id ASC"),
      db.query("SELECT id, party_category, tds_rate_percent, tds_section, gl_code FROM tds_rules ORDER BY id ASC"),
      db.query(
        `SELECT code, name, gl_code, gl_name, sac_hsn_codes, gst_rates, tds_section,
                tds_rate, tds_threshold, itc_category, rcm_required
         FROM expense_natures
         ORDER BY name ASC`
      ),
      db.query(
        `SELECT slno, code, description, nature, prefix
         FROM gl_codes
         ORDER BY code ASC`
      ),
      db.query(
        `SELECT voucher_no, supplier_code, bill_no, bill_date, fy, taxable_value, irn, status
         FROM posted_bills
         ORDER BY created_at DESC`
      ),
      db.query("SELECT supplier_gstin, bill_no, matched FROM gstr2b_bills ORDER BY id DESC"),
      db.query("SELECT voucher_no, payload, status FROM incoming_vouchers ORDER BY updated_at DESC"),
    ]);

    const companyRow = companyRes.rows[0];
    return {
      company: companyRow
        ? {
            name: companyRow.name,
            gstin: companyRow.gstin,
            stateCode: companyRow.state_code,
            stateName: companyRow.state_name,
            tdsGlCode: companyRow.tds_gl_code || "GL1955",
            openPeriods: companyRow.open_periods || [],
          }
        : base.company,
      suppliers: suppliersRes.rows.map((row) => ({
        slno: row.slno,
        code: row.code,
        name: row.name,
        gstin: row.gstin,
        gstinStatus: row.gstin_status,
        pan: row.pan,
        stateCode: row.state_code,
        stateName: row.state_name,
        eInvoiceApplicable: row.e_invoice_applicable,
        tdsExempt: row.tds_exempt,
        lowerTdsRate: row.lower_tds_rate != null ? Number(row.lower_tds_rate) : null,
        vendorCategory: row.vendor_category || "",
        defaultTdsSection: row.default_tds_section || "",
        defaultTdsRate: row.default_tds_rate != null ? Number(row.default_tds_rate) : null,
      })),
      taxGlRules: taxGlRes.rows.map((row) => ({
        id: row.id,
        taxType: row.tax_type,
        glCode: row.gl_code,
        ratePercent: Number(row.rate_percent),
        category: row.category,
      })),
      tdsRules: tdsRes.rows.map((row) => ({
        id: row.id,
        partyCategory: row.party_category,
        tdsRatePercent: Number(row.tds_rate_percent),
        tdsSection: row.tds_section || null,
        glCode: row.gl_code || null,
      })),
      expenseNatures: expenseRes.rows.map((row) => ({
        code: row.code,
        name: row.name,
        glCode: row.gl_code,
        glName: row.gl_name,
        sacHsnCodes: row.sac_hsn_codes || [],
        gstRates: (row.gst_rates || []).map(Number),
        tdsSection: row.tds_section || null,
        tdsRate: Number(row.tds_rate || 0),
        tdsThreshold: Number(row.tds_threshold || 0),
        itcCategory: row.itc_category || "Eligible",
        rcmRequired: Boolean(row.rcm_required),
      })),
      glCodes: glCodesRes.rows.map((row) => ({
        slno: row.slno,
        code: row.code,
        description: row.description,
        nature: row.nature || "",
        prefix: row.prefix || "",
      })),
      postedBills: postedRes.rows.map((row) => ({
        voucherNo: row.voucher_no,
        supplierCode: row.supplier_code,
        billNo: row.bill_no,
        billDate: row.bill_date,
        fy: row.fy,
        taxableValue: Number(row.taxable_value || 0),
        irn: row.irn,
        status: row.status,
      })),
      gstr2bBills: gstr2bRes.rows.map((row) => ({
        supplierGstin: row.supplier_gstin,
        billNo: row.bill_no,
        matched: Boolean(row.matched),
      })),
      incomingVouchers: incomingRes.rows.map((row) => row.payload),
      dbConnected: true,
      dbError: null,
    };
  } catch (error) {
    await closePool().catch(() => {});
    return {
      ...base,
      dbConnected: false,
      dbError: error.message || "PostgreSQL connection failed.",
    };
  }
}

export async function upsertExpenseNatureInDb(entry) {
  await initDb();
  const db = getPool();
  const code = String(entry.code || entry.glCode || "").trim().toUpperCase();
  const glCode = String(entry.glCode || code).trim().toUpperCase();
  const name = String(entry.name || glCode).trim();
  const sacHsnCodes = Array.isArray(entry.sacHsnCodes)
    ? entry.sacHsnCodes.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const gstRates = Array.isArray(entry.gstRates)
    ? entry.gstRates.map(Number).filter(Number.isFinite)
    : [18];

  await db.query(
    `INSERT INTO expense_natures (code, name, gl_code, gl_name, sac_hsn_codes, gst_rates, tds_section, tds_rate, tds_threshold, itc_category, rcm_required)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (code) DO UPDATE SET
       name = EXCLUDED.name,
       gl_code = EXCLUDED.gl_code,
       gl_name = EXCLUDED.gl_name,
       sac_hsn_codes = EXCLUDED.sac_hsn_codes,
       gst_rates = EXCLUDED.gst_rates,
       tds_section = EXCLUDED.tds_section,
       tds_rate = EXCLUDED.tds_rate,
       tds_threshold = EXCLUDED.tds_threshold,
       itc_category = EXCLUDED.itc_category,
       rcm_required = EXCLUDED.rcm_required`,
    [
      code,
      name,
      glCode,
      String(entry.glName || name),
      sacHsnCodes,
      gstRates,
      entry.tdsSection || null,
      Number(entry.tdsRate || 0),
      Number(entry.tdsThreshold || 0),
      entry.itcCategory || "Eligible",
      Boolean(entry.rcmRequired),
    ]
  );
}

export async function upsertGlCodeInDb({
  code,
  description,
  nature = "",
  prefix = "",
  sacHsnCodes = [],
  gstRates = [18],
  tdsSection = null,
  tdsRate = 0,
  tdsThreshold = 0,
  itcCategory = "Eligible",
  rcmRequired = false,
  saveExpenseRule = true,
}) {
  await initDb();
  const db = getPool();
  if (!db) throw new Error("PostgreSQL is not configured.");
  const cleanCode = String(code || "").trim().toUpperCase();
  const cleanDesc = String(description || "").trim();
  if (!cleanCode) throw new Error("GL / PL code is required.");
  if (!cleanDesc) throw new Error("GL description is required.");

  const resolvedPrefix =
    String(prefix || "").trim().toUpperCase() ||
    (cleanCode.startsWith("PL") ? "PL" : cleanCode.startsWith("GL") ? "GL" : cleanCode.slice(0, 2));
  const resolvedNature =
    String(nature || "").trim() || (resolvedPrefix === "PL" ? "PROFIT & LOSS ACCOUNT" : "GENERAL LEDGER");

  const existing = await db.query("SELECT slno FROM gl_codes WHERE code = $1", [cleanCode]);
  let slno = existing.rows[0]?.slno || null;
  if (slno == null) {
    const maxRes = await db.query("SELECT COALESCE(MAX(slno), 0)::int AS max_slno FROM gl_codes");
    slno = Number(maxRes.rows[0]?.max_slno || 0) + 1;
  }

  await db.query(
    `INSERT INTO gl_codes (slno, code, description, nature, prefix, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (code) DO UPDATE SET
       description = EXCLUDED.description,
       nature = COALESCE(NULLIF(EXCLUDED.nature, ''), gl_codes.nature),
       prefix = COALESCE(NULLIF(EXCLUDED.prefix, ''), gl_codes.prefix),
       updated_at = NOW()`,
    [slno, cleanCode, cleanDesc, resolvedNature, resolvedPrefix]
  );

  if (saveExpenseRule) {
    await upsertExpenseNatureInDb({
      code: cleanCode,
      glCode: cleanCode,
      name: cleanDesc,
      glName: cleanDesc,
      sacHsnCodes,
      gstRates,
      tdsSection,
      tdsRate,
      tdsThreshold,
      itcCategory,
      rcmRequired,
    });
  }

  return { slno, code: cleanCode, description: cleanDesc, nature: resolvedNature, prefix: resolvedPrefix };
}

export async function upsertSupplierInDb({
  code,
  name,
  gstin = "",
  gstinStatus = "Active",
  eInvoiceApplicable = false,
  tdsExempt = false,
  lowerTdsRate = null,
  vendorCategory = "",
  defaultTdsSection = "",
  defaultTdsRate = null,
}) {
  await initDb();
  const db = getPool();
  if (!db) throw new Error("PostgreSQL is not configured.");
  const cleanCode = String(code || "").trim().toUpperCase();
  const cleanName = String(name || "").trim();
  const cleanGstin = String(gstin || "").trim().toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (!cleanCode) throw new Error("Supplier code is required.");
  if (!cleanName) throw new Error("Supplier name is required.");
  const stateCode = /^\d{2}/.test(cleanGstin) ? cleanGstin.slice(0, 2) : "";
  const stateName = STATE_NAMES[stateCode] || "";
  const pan = cleanGstin.length >= 12 ? cleanGstin.slice(2, 12) : "";
  const cleanCategory = String(vendorCategory || "").trim();
  const cleanTdsSection = String(defaultTdsSection || "").trim().toUpperCase();
  const resolvedTdsRate =
    defaultTdsRate === "" || defaultTdsRate == null ? null : Number(defaultTdsRate);
  const resolvedLowerRate =
    lowerTdsRate === "" || lowerTdsRate == null ? null : Number(lowerTdsRate);

  await db.query(
    `INSERT INTO suppliers (
       code, name, gstin, gstin_status, state_code, state_name, pan,
       e_invoice_applicable, tds_exempt, lower_tds_rate,
       vendor_category, default_tds_section, default_tds_rate, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
     ON CONFLICT (code) DO UPDATE SET
       name = EXCLUDED.name,
       gstin = COALESCE(NULLIF(EXCLUDED.gstin, ''), suppliers.gstin),
       gstin_status = EXCLUDED.gstin_status,
       state_code = COALESCE(NULLIF(EXCLUDED.state_code, ''), suppliers.state_code),
       state_name = COALESCE(NULLIF(EXCLUDED.state_name, ''), suppliers.state_name),
       pan = COALESCE(NULLIF(EXCLUDED.pan, ''), suppliers.pan),
       e_invoice_applicable = EXCLUDED.e_invoice_applicable,
       tds_exempt = EXCLUDED.tds_exempt,
       lower_tds_rate = EXCLUDED.lower_tds_rate,
       vendor_category = CASE WHEN EXCLUDED.vendor_category <> '' THEN EXCLUDED.vendor_category ELSE suppliers.vendor_category END,
       default_tds_section = CASE WHEN EXCLUDED.default_tds_section <> '' THEN EXCLUDED.default_tds_section ELSE suppliers.default_tds_section END,
       default_tds_rate = COALESCE(EXCLUDED.default_tds_rate, suppliers.default_tds_rate),
       updated_at = NOW()`,
    [
      cleanCode,
      cleanName,
      cleanGstin,
      String(gstinStatus || "Active").trim(),
      stateCode,
      stateName,
      pan,
      Boolean(eInvoiceApplicable),
      Boolean(tdsExempt),
      Number.isFinite(resolvedLowerRate) ? resolvedLowerRate : null,
      cleanCategory,
      cleanTdsSection,
      Number.isFinite(resolvedTdsRate) ? resolvedTdsRate : null,
    ]
  );

  return {
    code: cleanCode,
    name: cleanName,
    gstin: cleanGstin,
    stateCode,
    stateName,
    pan,
    gstinStatus: String(gstinStatus || "Active").trim(),
    eInvoiceApplicable: Boolean(eInvoiceApplicable),
    tdsExempt: Boolean(tdsExempt),
    lowerTdsRate: Number.isFinite(resolvedLowerRate) ? resolvedLowerRate : null,
    vendorCategory: cleanCategory,
    defaultTdsSection: cleanTdsSection,
    defaultTdsRate: Number.isFinite(resolvedTdsRate) ? resolvedTdsRate : null,
  };
}

export async function upsertIncomingVoucherInDb(voucher) {
  await initDb();
  const db = getPool();
  await db.query(
    `INSERT INTO incoming_vouchers (voucher_no, payload, status, updated_at)
     VALUES ($1, $2::jsonb, 'Pending', NOW())
     ON CONFLICT (voucher_no)
     DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [voucher.voucherNo, JSON.stringify(voucher)]
  );
}

export async function recordPostedBillInDb({ voucher, supplierCode, fy, status, overrideReason, auditEntry, loginType = "HO", storeCode = "HO" }) {
  await initDb();
  const db = getPool();
  await db.query(
    `INSERT INTO posted_bills (voucher_no, supplier_code, bill_no, bill_date, fy, taxable_value, irn, status, override_reason, audit_log, login_type, store_code)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
    [
      voucher.voucherNo || `V-${Date.now()}`,
      supplierCode || voucher.supplierCode || "",
      voucher.billNo || "",
      voucher.billDate || null,
      fy || null,
      Number(voucher.taxableValue || 0),
      voucher.irn || null,
      status,
      overrideReason || null,
      JSON.stringify([auditEntry]),
      String(loginType || "HO").toUpperCase() === "STORE" ? "STORE" : "HO",
      String(storeCode || "HO").trim().toUpperCase(),
    ]
  );
}

export function normalizeBillNo(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function fiscalYearForDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function normalizeLoginScope({ loginType, storeCode, storeName } = {}) {
  const type = String(loginType || "HO").trim().toUpperCase() === "STORE" ? "STORE" : "HO";
  if (type === "HO") {
    return { loginType: "HO", storeCode: "HO", storeName: "Head Office (HO)" };
  }
  const code = String(storeCode || "").trim().toUpperCase();
  if (!code) {
    throw new Error("Please select a Store before continuing with Store Login.");
  }
  return {
    loginType: "STORE",
    storeCode: code,
    storeName: String(storeName || code).trim(),
  };
}

export async function listStoresFromDb() {
  await initDb();
  const db = getPool();
  const res = await db.query("SELECT id, code, name, city FROM stores WHERE active = TRUE ORDER BY code ASC");
  return res.rows;
}

function mapApprovalRow(row) {
  return {
    id: row.id,
    requestNo: row.request_no,
    loginType: row.login_type || "HO",
    storeCode: row.store_code || "HO",
    storeName: row.store_name || "Head Office (HO)",
    sourceType: row.source_type,
    supplierCode: row.supplier_code,
    supplierName: row.supplier_name,
    supplierGstin: row.supplier_gstin,
    billNo: row.bill_no,
    billDate: row.bill_date,
    expenseGl: row.expense_gl,
    taxableValue: Number(row.taxable_value || 0),
    taxAmount: Number(row.tax_amount || 0),
    tdsAmount: Number(row.tds_amount || 0),
    netAmount: Number(row.net_amount || 0),
    invoiceFilename: row.invoice_filename,
    invoicePreviews: Array.isArray(row.invoice_previews) ? row.invoice_previews : [],
    invoiceFields: row.invoice_fields || null,
    excelFilename: row.excel_filename,
    excelRows: Array.isArray(row.excel_rows) ? row.excel_rows : [],
    validationSummary: row.validation_summary || null,
    submittedBy: row.submitted_by || "Employee",
    employeeNote: row.employee_note || "",
    status: row.status,
    managerNote: row.manager_note || "",
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

export async function createApprovalRequestInDb(payload = {}) {
  await initDb();
  const db = getPool();
  const scope = normalizeLoginScope(payload);
  const countRes = await db.query("SELECT COALESCE(MAX(id), 0)::int AS max_id FROM approval_requests");
  const nextSeq = (countRes.rows[0]?.max_id || 0) + 1;
  const year = new Date().getFullYear();
  const requestNo = payload.requestNo || `APR-${year}-${String(nextSeq).padStart(4, "0")}`;

  const res = await db.query(
    `INSERT INTO approval_requests (
       request_no, login_type, store_code, store_name,
       source_type, supplier_code, supplier_name, supplier_gstin,
       bill_no, bill_date, expense_gl, taxable_value, tax_amount, tds_amount, net_amount,
       invoice_filename, invoice_previews, invoice_fields,
       excel_filename, excel_rows, validation_summary,
       submitted_by, employee_note, status
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$20::jsonb,$21::jsonb,$22,$23,'Pending Approval')
     RETURNING *`,
    [
      requestNo,
      scope.loginType,
      scope.storeCode,
      scope.storeName,
      payload.sourceType || "FATRAN",
      String(payload.supplierCode || "").trim().toUpperCase(),
      String(payload.supplierName || "").trim(),
      String(payload.supplierGstin || "").trim().toUpperCase(),
      String(payload.billNo || "").trim(),
      String(payload.billDate || "").trim(),
      String(payload.expenseGl || "").trim().toUpperCase(),
      Number(payload.taxableValue || 0),
      Number(payload.taxAmount || 0),
      Number(payload.tdsAmount || 0),
      Number(payload.netAmount || 0),
      String(payload.invoiceFilename || "").trim(),
      JSON.stringify(Array.isArray(payload.invoicePreviews) ? payload.invoicePreviews : []),
      payload.invoiceFields ? JSON.stringify(payload.invoiceFields) : null,
      String(payload.excelFilename || "").trim(),
      JSON.stringify(Array.isArray(payload.excelRows) ? payload.excelRows : []),
      payload.validationSummary ? JSON.stringify(payload.validationSummary) : null,
      String(payload.submittedBy || "Employee").trim(),
      String(payload.employeeNote || "").trim(),
    ]
  );
  return mapApprovalRow(res.rows[0]);
}

export async function listApprovalRequestsFromDb({ status = "", loginType = "HO", storeCode = "HO" } = {}) {
  await initDb();
  const db = getPool();
  const scope = normalizeLoginScope({ loginType, storeCode });
  const hasFilter = status && status !== "ALL";
  const [rowsRes, countsRes] = await Promise.all([
    hasFilter
      ? db.query(
          `SELECT * FROM approval_requests
           WHERE login_type = $1 AND store_code = $2 AND status = $3
           ORDER BY created_at DESC`,
          [scope.loginType, scope.storeCode, status]
        )
      : db.query(
          `SELECT * FROM approval_requests
           WHERE login_type = $1 AND store_code = $2
           ORDER BY created_at DESC`,
          [scope.loginType, scope.storeCode]
        ),
    db.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'Pending Approval')::int AS pending,
         COUNT(*) FILTER (WHERE status = 'Approved')::int AS approved,
         COUNT(*) FILTER (WHERE status = 'Rejected')::int AS rejected,
         COALESCE(SUM(net_amount) FILTER (WHERE status = 'Pending Approval'), 0)::numeric AS pending_value
       FROM approval_requests
       WHERE login_type = $1 AND store_code = $2`,
      [scope.loginType, scope.storeCode]
    ),
  ]);
  const c = countsRes.rows[0] || {};
  return {
    requests: rowsRes.rows.map(mapApprovalRow),
    counts: {
      total: Number(c.total || 0),
      pending: Number(c.pending || 0),
      approved: Number(c.approved || 0),
      rejected: Number(c.rejected || 0),
      pendingValue: Number(c.pending_value || 0),
    },
  };
}

export async function reviewApprovalRequestInDb({ id, decision, managerNote = "", loginType = "", storeCode = "" }) {
  await initDb();
  const db = getPool();
  const normalized = decision === "Approved" ? "Approved" : "Rejected";
  const hasScope = Boolean(loginType);
  const scope = hasScope ? normalizeLoginScope({ loginType, storeCode }) : null;
  const res = scope
    ? await db.query(
        `UPDATE approval_requests
         SET status = $1,
             manager_note = $2,
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $3 AND login_type = $4 AND store_code = $5
         RETURNING *`,
        [normalized, String(managerNote || "").trim(), Number(id), scope.loginType, scope.storeCode]
      )
    : await db.query(
        `UPDATE approval_requests
         SET status = $1,
             manager_note = $2,
             reviewed_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [normalized, String(managerNote || "").trim(), Number(id)]
      );
  if (res.rowCount === 0) return null;
  const updated = mapApprovalRow(res.rows[0]);

  if (normalized === "Approved" && updated.billNo) {
    await recordPostedBillInDb({
      voucher: {
        voucherNo: updated.requestNo,
        billNo: updated.billNo,
        billDate: updated.billDate || null,
        taxableValue: updated.taxableValue,
        irn: updated.invoiceFields?.invoice?.irn || null,
      },
      supplierCode: updated.supplierCode,
      fy: fiscalYearForDate(updated.billDate) || "2026-27",
      status: "Approved",
      overrideReason: updated.managerNote || null,
      auditEntry: {
        voucherNo: updated.requestNo,
        action: `Approved by ${updated.loginType === "STORE" ? updated.storeName : "HO"} Manager`,
        managerNote: updated.managerNote || null,
        timestamp: new Date().toISOString(),
      },
      loginType: updated.loginType,
      storeCode: updated.storeCode,
    });
  }

  return updated;
}

export async function upsertTdsRuleInDb({ id = null, partyCategory, tdsRatePercent, tdsSection = "", glCode = "" }) {
  await initDb();
  const db = getPool();
  const cleanCategory = String(partyCategory || "").trim().toUpperCase();
  const rate = Number(tdsRatePercent);
  if (!cleanCategory) throw new Error("Party / TDS category is required.");
  if (!Number.isFinite(rate) || rate < 0) throw new Error("Valid TDS rate (%) is required.");
  const cleanSection = String(tdsSection || "").trim().toUpperCase();
  const cleanGl = String(glCode || "").trim().toUpperCase();

  const res = id
    ? await db.query(
        `UPDATE tds_rules
         SET party_category = $1, tds_rate_percent = $2, tds_section = $3, gl_code = $4
         WHERE id = $5
         RETURNING id, party_category, tds_rate_percent, tds_section, gl_code`,
        [cleanCategory, rate, cleanSection, cleanGl, Number(id)]
      )
    : await db.query(
        `INSERT INTO tds_rules (party_category, tds_rate_percent, tds_section, gl_code)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (party_category) DO UPDATE SET
           tds_rate_percent = EXCLUDED.tds_rate_percent,
           tds_section = EXCLUDED.tds_section,
           gl_code = EXCLUDED.gl_code
         RETURNING id, party_category, tds_rate_percent, tds_section, gl_code`,
        [cleanCategory, rate, cleanSection, cleanGl]
      );
  const row = res.rows[0];
  return row
    ? {
        id: row.id,
        partyCategory: row.party_category,
        tdsRatePercent: Number(row.tds_rate_percent),
        tdsSection: row.tds_section || null,
        glCode: row.gl_code || null,
      }
    : null;
}

export async function deleteTdsRuleInDb(id) {
  await initDb();
  const db = getPool();
  await db.query("DELETE FROM tds_rules WHERE id = $1", [Number(id)]);
}

export async function upsertTaxGlRuleInDb({ id = null, taxType, glCode, ratePercent, category = "STANDARD" }) {
  await initDb();
  const db = getPool();
  const cleanType = String(taxType || "").trim().toUpperCase();
  const cleanGl = String(glCode || "").trim().toUpperCase();
  const cleanCat = String(category || "STANDARD").trim().toUpperCase() || "STANDARD";
  const rate = Number(ratePercent);
  if (!["CGST", "SGST", "IGST"].includes(cleanType)) throw new Error("Tax type must be CGST, SGST, or IGST.");
  if (!cleanGl) throw new Error("Tax GL code is required.");
  if (!Number.isFinite(rate) || rate < 0) throw new Error("Valid tax rate (%) is required.");

  const res = id
    ? await db.query(
        `UPDATE tax_gl_rules
         SET tax_type = $1, gl_code = $2, rate_percent = $3, category = $4
         WHERE id = $5
         RETURNING id, tax_type, gl_code, rate_percent, category`,
        [cleanType, cleanGl, rate, cleanCat, Number(id)]
      )
    : await db.query(
        `INSERT INTO tax_gl_rules (tax_type, gl_code, rate_percent, category)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tax_type, gl_code, rate_percent, category) DO NOTHING
         RETURNING id, tax_type, gl_code, rate_percent, category`,
        [cleanType, cleanGl, rate, cleanCat]
      );
  const row = res.rows[0];
  return row
    ? {
        id: row.id,
        taxType: row.tax_type,
        glCode: row.gl_code,
        ratePercent: Number(row.rate_percent),
        category: row.category,
      }
    : { taxType: cleanType, glCode: cleanGl, ratePercent: rate, category: cleanCat };
}

export async function deleteTaxGlRuleInDb(id) {
  await initDb();
  const db = getPool();
  await db.query("DELETE FROM tax_gl_rules WHERE id = $1", [Number(id)]);
}

export async function updateCompanySettingsInDb({ tdsGlCode, openPeriods } = {}) {
  await initDb();
  const db = getPool();
  const cur = await db.query("SELECT tds_gl_code, open_periods FROM company_settings WHERE id = 1");
  const current = cur.rows[0] || { tds_gl_code: "GL1955", open_periods: [] };
  const nextTdsGl = String(tdsGlCode || current.tds_gl_code || "GL1955").trim().toUpperCase();
  const nextPeriods = Array.isArray(openPeriods)
    ? [...new Set(openPeriods.map((p) => String(p || "").trim()).filter((p) => /^\d{4}-\d{2}$/.test(p)))].sort()
    : current.open_periods || [];
  await db.query(
    `UPDATE company_settings SET tds_gl_code = $1, open_periods = $2 WHERE id = 1`,
    [nextTdsGl, nextPeriods]
  );
  return { tdsGlCode: nextTdsGl, openPeriods: nextPeriods };
}
