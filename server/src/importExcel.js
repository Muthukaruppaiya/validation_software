import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";
import { closePool, getPool, initDb } from "./db.js";
import { STATE_NAMES } from "./masterData.js";

function toPercent(raw) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  const pct = value > 0 && value <= 1 ? value * 100 : value;
  return Math.round(pct * 1000) / 1000;
}

export function parseCodeDetailsWorkbook(workbook) {
  const suppliers = [];
  const taxGlRules = [];
  const tdsRules = [];
  const expenseNatures = [];

  const clSheetName = workbook.SheetNames.find((name) => /cl\s*code/i.test(name)) || workbook.SheetNames[0];
  if (clSheetName && workbook.Sheets[clSheetName]) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[clSheetName], { header: 1, defval: "" });
    for (let index = 1; index < rows.length; index += 1) {
      const [rawSlno, rawCode, rawDesc, rawGst] = rows[index];
      const code = String(rawCode || "").trim().toUpperCase();
      const name = String(rawDesc || "").trim();
      if (!code || !name) continue;
      const gstin = String(rawGst || "").trim().toUpperCase();
      const stateCode = /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : "";
      const pan = gstin.length >= 12 ? gstin.slice(2, 12) : "";
      const slno = Number.isFinite(Number(rawSlno)) && rawSlno !== "" ? Number(rawSlno) : null;
      suppliers.push({
        slno,
        code,
        name,
        gstin,
        stateCode,
        stateName: STATE_NAMES[stateCode] || "",
        pan,
      });
    }
  }

  const pctSheetName = workbook.SheetNames.find((name) => /percentage/i.test(name));
  if (pctSheetName && workbook.Sheets[pctSheetName]) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[pctSheetName], { header: 1, defval: "" });
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index].map((cell) => String(cell ?? "").trim());
      if (row[0].toUpperCase() === "CGST" && row[1].toUpperCase() === "SGST" && row[2].toUpperCase() === "IGST") {
        const glRow = (rows[index + 1] || []).map((cell) => String(cell ?? "").trim().toUpperCase());
        const rateRow = rows[index + 2] || [];
        const extraCategories = row.slice(3).filter(Boolean);
        const category = extraCategories.length ? extraCategories.join(" / ") : "STANDARD";

        const entries = [
          { taxType: "CGST", glCode: glRow[0], ratePercent: toPercent(rateRow[0]) },
          { taxType: "SGST", glCode: glRow[1], ratePercent: toPercent(rateRow[1]) },
          { taxType: "IGST", glCode: glRow[2], ratePercent: toPercent(rateRow[2]) },
        ];
        for (const item of entries) {
          if (item.glCode && item.ratePercent != null) {
            taxGlRules.push({ ...item, category });
          }
        }

        if (extraCategories.length && entries[2].ratePercent != null) {
          for (const cat of extraCategories) {
            expenseNatures.push({
              code: `EXP-${cat.replace(/[^A-Z0-9]+/gi, "_").toUpperCase()}`,
              name: cat,
              glCode: entries[0].glCode || "GL7306",
              glName: cat,
              sacHsnCodes: [],
              gstRates: [entries[2].ratePercent],
              tdsSection: null,
              tdsRate: 0,
              tdsThreshold: 0,
              itcCategory: "Eligible",
              rcmRequired: false,
            });
          }
        }
      }

      if (row[0].toUpperCase() === "TDS" && row[1].toUpperCase() === "PARTY") {
        for (let cursor = index + 1; cursor < rows.length; cursor += 1) {
          const nextRow = rows[cursor] || [];
          const rateRaw = nextRow[0];
          const party = String(nextRow[1] ?? "").trim();
          if (rateRaw === "" && !party) break;
          if (String(rateRaw).toUpperCase() === "TDS" || String(rateRaw).toUpperCase() === "CGST") break;
          const ratePercent = toPercent(rateRaw);
          if (party && ratePercent != null) {
            const section = ratePercent === 10 ? "194J" : ratePercent === 1.5 || ratePercent === 2 || ratePercent === 1 ? "194C" : "";
            tdsRules.push({ partyCategory: party, tdsRatePercent: ratePercent, tdsSection: section, glCode: "" });
            expenseNatures.push({
              code: `TDS-${party.replace(/[^A-Z0-9]+/gi, "_").toUpperCase()}`,
              name: party,
              glCode: "GL7306",
              glName: party,
              sacHsnCodes: [],
              gstRates: [18],
              tdsSection: section || null,
              tdsRate: ratePercent,
              tdsThreshold: 0,
              itcCategory: "Eligible",
              rcmRequired: false,
            });
          }
        }
      }
    }
  }

  return { suppliers, taxGlRules, tdsRules, expenseNatures };
}

function cleanGlDescription(raw) {
  return String(raw || "")
    .replace(/â€“|â€”/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGlCodesWorkbook(workbook) {
  const glCodes = [];
  const seen = new Set();

  for (const sheetName of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 3) continue;
      const col0 = String(row[0] ?? "").trim();
      const col1 = String(row[1] ?? "").trim().toUpperCase();
      const col2 = cleanGlDescription(row[2]);
      const col3 = String(row[3] ?? "").trim();

      if (!col1 || !col2) continue;
      if (/^(slno|sl\.?\s*no|a\/c\s*code|gl\s*code)$/i.test(col0) || /^a\/c\s*code$/i.test(col1)) continue;
      if (!/^[A-Z]{1,6}[0-9A-Z]{2,}$/.test(col1)) continue;

      const slno = /^\d+$/.test(col0) ? Number(col0) : null;
      const prefix = col1.match(/^[A-Z]+/)?.[0] || "";
      if (seen.has(col1)) continue;
      seen.add(col1);
      glCodes.push({
        slno,
        code: col1,
        description: col2,
        nature: col3,
        prefix,
      });
    }
  }

  return glCodes;
}

export async function importGlCodesToDb(source) {
  const workbook = Buffer.isBuffer(source) ? XLSX.read(source, { type: "buffer" }) : XLSX.readFile(source);
  const glCodes = parseGlCodesWorkbook(workbook);
  if (!glCodes.length) {
    throw new Error("No valid A/c Code & Description rows found in the uploaded GL Excel.");
  }

  await initDb();
  const db = getPool();
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    for (const item of glCodes) {
      await client.query(
        `INSERT INTO gl_codes (slno, code, description, nature, prefix, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (code) DO UPDATE SET
           slno = EXCLUDED.slno,
           description = EXCLUDED.description,
           nature = EXCLUDED.nature,
           prefix = EXCLUDED.prefix,
           updated_at = NOW()`,
        [item.slno, item.code, item.description, item.nature, item.prefix]
      );
    }
    await client.query("COMMIT");
    return {
      glCodesImported: glCodes.length,
      plCount: glCodes.filter((g) => g.prefix === "PL").length,
      glCount: glCodes.filter((g) => g.prefix === "GL").length,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function importExcelToDb(source) {
  const workbook = Buffer.isBuffer(source) ? XLSX.read(source, { type: "buffer" }) : XLSX.readFile(source);
  const parsed = parseCodeDetailsWorkbook(workbook);

  await initDb();
  const db = getPool();
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    for (const sup of parsed.suppliers) {
      await client.query(
        `INSERT INTO suppliers (slno, code, name, gstin, state_code, state_name, pan, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (code) DO UPDATE SET
           slno = EXCLUDED.slno,
           name = EXCLUDED.name,
           gstin = EXCLUDED.gstin,
           state_code = EXCLUDED.state_code,
           state_name = EXCLUDED.state_name,
           pan = EXCLUDED.pan,
           updated_at = NOW()`,
        [sup.slno, sup.code, sup.name, sup.gstin, sup.stateCode, sup.stateName, sup.pan]
      );
    }

    for (const rule of parsed.taxGlRules) {
      await client.query(
        `INSERT INTO tax_gl_rules (tax_type, gl_code, rate_percent, category)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tax_type, gl_code, rate_percent, category) DO NOTHING`,
        [rule.taxType, rule.glCode, rule.ratePercent, rule.category]
      );
    }

    for (const tds of parsed.tdsRules) {
      await client.query(
        `INSERT INTO tds_rules (party_category, tds_rate_percent, tds_section, gl_code)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (party_category) DO UPDATE SET
           tds_rate_percent = EXCLUDED.tds_rate_percent,
           tds_section = EXCLUDED.tds_section`,
        [tds.partyCategory, tds.tdsRatePercent, tds.tdsSection, tds.glCode]
      );
    }

    for (const exp of parsed.expenseNatures) {
      await client.query(
        `INSERT INTO expense_natures (code, name, gl_code, gl_name, sac_hsn_codes, gst_rates, tds_section, tds_rate, tds_threshold, itc_category, rcm_required)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           gl_code = EXCLUDED.gl_code,
           gl_name = EXCLUDED.gl_name,
           gst_rates = EXCLUDED.gst_rates,
           tds_section = EXCLUDED.tds_section,
           tds_rate = EXCLUDED.tds_rate`,
        [
          exp.code,
          exp.name,
          exp.glCode,
          exp.glName,
          exp.sacHsnCodes,
          exp.gstRates,
          exp.tdsSection,
          exp.tdsRate,
          exp.tdsThreshold,
          exp.itcCategory,
          exp.rcmRequired,
        ]
      );
    }

    await client.query("COMMIT");
    return {
      suppliersImported: parsed.suppliers.length,
      taxGlRulesImported: parsed.taxGlRules.length,
      tdsRulesImported: parsed.tdsRules.length,
      expenseNaturesImported: parsed.expenseNatures.length,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function generateSqlFromExcel(source, outPath) {
  const workbook = Buffer.isBuffer(source) ? XLSX.read(source, { type: "buffer" }) : XLSX.readFile(source);
  const p = parseCodeDetailsWorkbook(workbook);
  const esc = (v) => `'${String(v ?? "").replace(/'/g, "''")}'`;

  const lines = [
    "-- PostgreSQL Schema & Master Data generated from CODE DETAILS.xls",
    "BEGIN;",
    "",
    `CREATE TABLE IF NOT EXISTS company_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  name TEXT NOT NULL,
  gstin TEXT NOT NULL,
  state_code VARCHAR(2) NOT NULL,
  state_name TEXT NOT NULL,
  open_periods TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
);`,
    `CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  slno INTEGER,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  gstin TEXT NOT NULL DEFAULT '',
  gstin_status TEXT NOT NULL DEFAULT 'Active',
  pan TEXT NOT NULL DEFAULT '',
  state_code VARCHAR(2) NOT NULL DEFAULT '',
  state_name TEXT NOT NULL DEFAULT '',
  e_invoice_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  tds_exempt BOOLEAN NOT NULL DEFAULT FALSE,
  lower_tds_rate NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
    `CREATE TABLE IF NOT EXISTS tax_gl_rules (
  id SERIAL PRIMARY KEY,
  tax_type TEXT NOT NULL,
  gl_code TEXT NOT NULL,
  rate_percent NUMERIC(6, 3) NOT NULL,
  category TEXT NOT NULL DEFAULT 'STANDARD',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tax_type, gl_code, rate_percent, category)
);`,
    `CREATE TABLE IF NOT EXISTS tds_rules (
  id SERIAL PRIMARY KEY,
  party_category TEXT UNIQUE NOT NULL,
  tds_rate_percent NUMERIC(6, 3) NOT NULL,
  tds_section TEXT NOT NULL DEFAULT '',
  gl_code TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
    `CREATE TABLE IF NOT EXISTS expense_natures (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  gl_code TEXT NOT NULL,
  gl_name TEXT NOT NULL,
  sac_hsn_codes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  gst_rates NUMERIC[] NOT NULL DEFAULT ARRAY[]::NUMERIC[],
  tds_section TEXT,
  tds_rate NUMERIC(6, 3) NOT NULL DEFAULT 0,
  tds_threshold NUMERIC NOT NULL DEFAULT 0,
  itc_category TEXT NOT NULL DEFAULT 'Eligible',
  rcm_required BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
    `CREATE TABLE IF NOT EXISTS incoming_vouchers (
  voucher_no TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
    `CREATE TABLE IF NOT EXISTS posted_bills (
  id SERIAL PRIMARY KEY,
  voucher_no TEXT NOT NULL,
  supplier_code TEXT NOT NULL,
  bill_no TEXT NOT NULL,
  bill_date TEXT,
  fy TEXT,
  taxable_value NUMERIC NOT NULL DEFAULT 0,
  irn TEXT,
  status TEXT NOT NULL DEFAULT 'Pending Approval',
  override_reason TEXT,
  audit_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
    `CREATE TABLE IF NOT EXISTS gstr2b_bills (
  id SERIAL PRIMARY KEY,
  supplier_gstin TEXT NOT NULL,
  bill_no TEXT NOT NULL,
  matched BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (supplier_gstin, bill_no)
);`,
    "",
    `INSERT INTO company_settings (id, name, gstin, state_code, state_name, open_periods)
VALUES (1, 'ABT MARUTHI (POL)', '33AABCA8398K1ZA', '33', 'Tamil Nadu', ARRAY['2026-10','2026-11','2026-12','2027-01'])
ON CONFLICT (id) DO NOTHING;`,
    "",
  ];

  for (const s of p.suppliers) {
    lines.push(
      `INSERT INTO suppliers (slno, code, name, gstin, state_code, state_name, pan) VALUES (${s.slno ?? "NULL"}, ${esc(s.code)}, ${esc(s.name)}, ${esc(s.gstin)}, ${esc(s.stateCode)}, ${esc(s.stateName)}, ${esc(s.pan)}) ON CONFLICT (code) DO UPDATE SET slno = EXCLUDED.slno, name = EXCLUDED.name, gstin = EXCLUDED.gstin, state_code = EXCLUDED.state_code, state_name = EXCLUDED.state_name, pan = EXCLUDED.pan;`
    );
  }
  for (const r of p.taxGlRules) {
    lines.push(
      `INSERT INTO tax_gl_rules (tax_type, gl_code, rate_percent, category) VALUES (${esc(r.taxType)}, ${esc(r.glCode)}, ${r.ratePercent}, ${esc(r.category)}) ON CONFLICT DO NOTHING;`
    );
  }
  for (const t of p.tdsRules) {
    lines.push(
      `INSERT INTO tds_rules (party_category, tds_rate_percent, tds_section, gl_code) VALUES (${esc(t.partyCategory)}, ${t.tdsRatePercent}, ${esc(t.tdsSection)}, ${esc(t.glCode)}) ON CONFLICT (party_category) DO UPDATE SET tds_rate_percent = EXCLUDED.tds_rate_percent, tds_section = EXCLUDED.tds_section;`
    );
  }
  for (const e of p.expenseNatures) {
    lines.push(
      `INSERT INTO expense_natures (code, name, gl_code, gl_name, gst_rates, tds_section, tds_rate) VALUES (${esc(e.code)}, ${esc(e.name)}, ${esc(e.glCode)}, ${esc(e.glName)}, ARRAY[${e.gstRates.join(",")}]::NUMERIC[], ${e.tdsSection ? esc(e.tdsSection) : "NULL"}, ${e.tdsRate}) ON CONFLICT (code) DO NOTHING;`
    );
  }

  lines.push("", "COMMIT;", "");
  fs.writeFileSync(outPath, lines.join("\n"), "utf8");
  return {
    outPath,
    suppliers: p.suppliers.length,
    taxGlRules: p.taxGlRules.length,
    tdsRules: p.tdsRules.length,
    expenseNatures: p.expenseNatures.length,
  };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const sqlFlag = process.argv.indexOf("--sql");
  const filePath = process.argv[2];
  if (!filePath || !fs.existsSync(filePath)) {
    console.error("Usage: node src/importExcel.js <path-to-CODE-DETAILS.xls> [--sql <out.sql>]");
    process.exit(1);
  }
  if (sqlFlag >= 0 && process.argv[sqlFlag + 1]) {
    console.log("Generated SQL:", generateSqlFromExcel(filePath, process.argv[sqlFlag + 1]));
    process.exit(0);
  }
  importExcelToDb(filePath)
    .then(async (summary) => {
      console.log("Imported into PostgreSQL:", summary);
      await closePool();
    })
    .catch(async (error) => {
      console.error("Import failed:", error.message);
      await closePool();
      process.exit(1);
    });
}
