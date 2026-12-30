import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(rootDir, ".env");
dotenv.config({ path: envPath });

const { Pool } = pg;

let pool = null;

export function reloadEnv() {
  dotenv.config({ path: envPath, override: true });
}

export function hasDbConfig() {
  return Boolean(process.env.DATABASE_URL || process.env.PGPASSWORD);
}

export function getPool() {
  if (pool) return pool;
  reloadEnv();
  if (process.env.DATABASE_URL) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  } else {
    pool = new Pool({
      host: process.env.PGHOST || "localhost",
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE || "invoice_validation",
      user: process.env.PGUSER || "postgres",
      password: process.env.PGPASSWORD || "",
    });
  }
  return pool;
}

export async function closePool() {
  if (!pool) return;
  const active = pool;
  pool = null;
  await active.end();
}

export async function initDb() {
  const db = getPool();
  await db.query(`
    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      name TEXT NOT NULL,
      gstin TEXT NOT NULL,
      state_code VARCHAR(2) NOT NULL,
      state_name TEXT NOT NULL,
      tds_gl_code TEXT NOT NULL DEFAULT 'GL1955',
      open_periods TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]
    );

    ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS tds_gl_code TEXT NOT NULL DEFAULT 'GL1955';

    CREATE TABLE IF NOT EXISTS suppliers (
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
      vendor_category TEXT NOT NULL DEFAULT '',
      default_tds_section TEXT NOT NULL DEFAULT '',
      default_tds_rate NUMERIC(6, 3),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS vendor_category TEXT NOT NULL DEFAULT '';
    ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS default_tds_section TEXT NOT NULL DEFAULT '';
    ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS default_tds_rate NUMERIC(6, 3);

    CREATE INDEX IF NOT EXISTS idx_suppliers_gstin ON suppliers (gstin);
    CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers (name);

    CREATE TABLE IF NOT EXISTS tax_gl_rules (
      id SERIAL PRIMARY KEY,
      tax_type TEXT NOT NULL,
      gl_code TEXT NOT NULL,
      rate_percent NUMERIC(6, 3) NOT NULL,
      category TEXT NOT NULL DEFAULT 'STANDARD',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (tax_type, gl_code, rate_percent, category)
    );

    CREATE TABLE IF NOT EXISTS tds_rules (
      id SERIAL PRIMARY KEY,
      party_category TEXT UNIQUE NOT NULL,
      tds_rate_percent NUMERIC(6, 3) NOT NULL,
      tds_section TEXT NOT NULL DEFAULT '',
      gl_code TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS expense_natures (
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
    );

    CREATE TABLE IF NOT EXISTS incoming_vouchers (
      voucher_no TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS posted_bills (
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
    );

    CREATE INDEX IF NOT EXISTS idx_posted_bills_dup ON posted_bills (supplier_code, bill_no, fy);

    CREATE TABLE IF NOT EXISTS gstr2b_bills (
      id SERIAL PRIMARY KEY,
      supplier_gstin TEXT NOT NULL,
      bill_no TEXT NOT NULL,
      matched BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (supplier_gstin, bill_no)
    );

    CREATE TABLE IF NOT EXISTS gl_codes (
      id SERIAL PRIMARY KEY,
      slno INTEGER,
      code TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL,
      nature TEXT NOT NULL DEFAULT '',
      prefix TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_gl_codes_prefix ON gl_codes (prefix);

    CREATE TABLE IF NOT EXISTS stores (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS approval_requests (
      id SERIAL PRIMARY KEY,
      request_no TEXT UNIQUE NOT NULL,
      login_type TEXT NOT NULL DEFAULT 'HO',
      store_code TEXT NOT NULL DEFAULT 'HO',
      store_name TEXT NOT NULL DEFAULT 'Head Office (HO)',
      source_type TEXT NOT NULL DEFAULT 'FATRAN',
      supplier_code TEXT NOT NULL DEFAULT '',
      supplier_name TEXT NOT NULL DEFAULT '',
      supplier_gstin TEXT NOT NULL DEFAULT '',
      bill_no TEXT NOT NULL DEFAULT '',
      bill_date TEXT NOT NULL DEFAULT '',
      expense_gl TEXT NOT NULL DEFAULT '',
      taxable_value NUMERIC NOT NULL DEFAULT 0,
      tax_amount NUMERIC NOT NULL DEFAULT 0,
      tds_amount NUMERIC NOT NULL DEFAULT 0,
      net_amount NUMERIC NOT NULL DEFAULT 0,
      invoice_filename TEXT NOT NULL DEFAULT '',
      invoice_previews JSONB NOT NULL DEFAULT '[]'::jsonb,
      invoice_fields JSONB,
      excel_filename TEXT NOT NULL DEFAULT '',
      excel_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
      validation_summary JSONB,
      submitted_by TEXT NOT NULL DEFAULT 'Employee',
      employee_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending Approval',
      manager_note TEXT NOT NULL DEFAULT '',
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS login_type TEXT NOT NULL DEFAULT 'HO';
    ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS store_code TEXT NOT NULL DEFAULT 'HO';
    ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS store_name TEXT NOT NULL DEFAULT 'Head Office (HO)';

    ALTER TABLE posted_bills ADD COLUMN IF NOT EXISTS login_type TEXT NOT NULL DEFAULT 'HO';
    ALTER TABLE posted_bills ADD COLUMN IF NOT EXISTS store_code TEXT NOT NULL DEFAULT 'HO';

    CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests (login_type, store_code, status, created_at DESC);
  `);

  const existingStores = await db.query("SELECT id FROM stores LIMIT 1");
  if (existingStores.rowCount === 0) {
    const seedStores = [
      ["STR-UKK", "Ukkadam Service Store", "Coimbatore"],
      ["STR-TPR", "Tirupur Branch Store", "Tirupur"],
      ["STR-MDU", "Thiruparankundram Store", "Madurai"],
      ["STR-POL", "Pollachi Branch Store", "Pollachi"],
      ["STR-SAL", "Salem Branch Store", "Salem"],
    ];
    for (const [code, name, city] of seedStores) {
      await db.query(
        `INSERT INTO stores (code, name, city) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING`,
        [code, name, city]
      );
    }
  }

  const existingCompany = await db.query("SELECT id FROM company_settings WHERE id = 1");
  if (existingCompany.rowCount === 0) {
    await db.query(
      `INSERT INTO company_settings (id, name, gstin, state_code, state_name, tds_gl_code, open_periods)
       VALUES (1, $1, $2, $3, $4, $5, $6)`,
      ["ABT MARUTHI (POL)", "33AABCA8398K1ZA", "33", "Tamil Nadu", "GL1955", ["2026-10", "2026-11", "2026-12", "2027-01"]]
    );
  }
}

export async function checkDbConnection() {
  try {
    const db = getPool();
    await db.query("SELECT 1");
    return { connected: true, error: null };
  } catch (error) {
    await closePool().catch(() => {});
    return { connected: false, error: error.message };
  }
}
