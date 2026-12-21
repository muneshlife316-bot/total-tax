import pg from 'pg';
import { normalizeWhatsAppDigits } from './security.ts';

const { Pool } = pg;

export type UserRole = 'super_admin' | 'employee';

export interface CompanySettingsRow {
  id: number;
  company_name: string;
  company_phone: string;
  company_email: string;
  whatsapp_number: string;
  employees_can_record_payment: boolean;
  updated_at: string;
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicCompanySettings {
  company_name: string;
  company_phone: string;
  company_email: string;
  whatsapp_number: string;
  whatsapp_digits: string;
  employees_can_record_payment: boolean;
}

function resolveSslConfig(connectionString: string): false | { rejectUnauthorized: boolean } {
  const override = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  if (override === 'false' || override === 'disable' || override === '0') {
    return false;
  }
  if (override === 'true' || override === 'require' || override === '1') {
    return { rejectUnauthorized: false };
  }

  try {
    const parsed = new URL(connectionString);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') {
      return false;
    }
    if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full') {
      return { rejectUnauthorized: sslMode === 'verify-full' };
    }
    const host = parsed.hostname.toLowerCase();
    const isLocalHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '' ||
      host.startsWith('/');
    if (isLocalHost) {
      return false;
    }
    // Render PostgreSQL and most managed cloud PostgreSQL instances require SSL.
    return { rejectUnauthorized: false };
  } catch {
    return process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false;
  }
}

function getRequiredDatabaseUrl(): string {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw) {
    throw new Error(
      [
        'DATABASE_URL environment variable is missing.',
        'Total Tax Hub requires a PostgreSQL database and will not fall back to SQLite.',
        'On Render: connect your Render PostgreSQL database to this Web Service so DATABASE_URL is injected automatically.',
        'Locally: add DATABASE_URL="postgresql://user:password@localhost:5432/total_tax_hub" to your .env file.',
      ].join(' ')
    );
  }
  if (!/^postgres(ql)?:\/\//i.test(raw)) {
    throw new Error(
      'Invalid DATABASE_URL protocol. Expected a PostgreSQL connection string starting with postgresql:// or postgres://.'
    );
  }
  return raw;
}

let poolInstance: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!poolInstance) {
    const connectionString = getRequiredDatabaseUrl();
    poolInstance = new Pool({
      connectionString,
      ssl: resolveSslConfig(connectionString),
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    poolInstance.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err.message);
    });
  }
  return poolInstance;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection was lost
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function verifyDatabaseConnection(): Promise<void> {
  // Explicitly validates DATABASE_URL before attempting connection.
  getRequiredDatabaseUrl();
  const client = await getPool().connect();
  try {
    await client.query('SELECT 1');
  } finally {
    client.release();
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (poolInstance) {
    const poolToClose = poolInstance;
    poolInstance = null;
    await poolToClose.end();
  }
}

export async function getCompanySettingsRow(): Promise<CompanySettingsRow> {
  const result = await query<CompanySettingsRow>(
    'SELECT id, company_name, company_phone, company_email, whatsapp_number, employees_can_record_payment, updated_at FROM company_settings WHERE id = 1'
  );
  if (result.rows[0]) {
    return result.rows[0];
  }
  return {
    id: 1,
    company_name: 'Total Tax Hub',
    company_phone: '0123456789',
    company_email: 'totaltaxhub@example.com',
    whatsapp_number: '0123456789',
    employees_can_record_payment: true,
    updated_at: new Date().toISOString(),
  };
}

export function toPublicSettings(row: CompanySettingsRow): PublicCompanySettings {
  return {
    company_name: row.company_name,
    company_phone: row.company_phone,
    company_email: row.company_email,
    whatsapp_number: row.whatsapp_number,
    whatsapp_digits:
      normalizeWhatsAppDigits(row.whatsapp_number) || row.whatsapp_number.replace(/\D/g, ''),
    employees_can_record_payment: Boolean(row.employees_can_record_payment),
  };
}

export async function hasSuperAdmin(): Promise<boolean> {
  const result = await query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users WHERE role = 'super_admin' AND is_active = TRUE"
  );
  return Number(result.rows[0]?.count || 0) > 0;
}

/**
 * Ensures PostgreSQL NUMERIC/REAL values are serialized cleanly as JS numbers.
 */
export function normalizeTaskRow<T extends Record<string, unknown>>(row: T): T {
  return {
    ...row,
    amount_paid:
      row.amount_paid === null || row.amount_paid === undefined
        ? 0
        : Math.round(Number(row.amount_paid) * 100) / 100,
    remark_count:
      row.remark_count === undefined ? undefined : Number(row.remark_count || 0),
  };
}
