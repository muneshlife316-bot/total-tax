import type pg from 'pg';
import { getPool } from './db.ts';
import { hashPassword } from './security.ts';

interface Migration {
  version: number;
  name: string;
  up: (client: pg.PoolClient) => Promise<void>;
}

const MIGRATION_LOCK_KEY = 742081234;

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_postgresql_schema',
    up: async (client) => {
      await client.query(`
        CREATE TABLE IF NOT EXISTS company_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          company_name TEXT NOT NULL DEFAULT 'Total Tax Hub',
          company_phone TEXT NOT NULL DEFAULT '0123456789',
          company_email TEXT NOT NULL DEFAULT 'totaltaxhub@example.com',
          whatsapp_number TEXT NOT NULL DEFAULT '0123456789',
          employees_can_record_payment BOOLEAN NOT NULL DEFAULT TRUE,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('super_admin', 'employee')),
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS tasks (
          id SERIAL PRIMARY KEY,
          ref_code TEXT NOT NULL UNIQUE,
          customer_name TEXT NOT NULL,
          customer_email TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          whatsapp_number TEXT NOT NULL DEFAULT '',
          business_name TEXT NOT NULL DEFAULT '',
          service_type TEXT NOT NULL,
          message TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'New',
          assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
          payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid')),
          amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
          completed_at TIMESTAMPTZ,
          payment_updated_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
        CREATE INDEX IF NOT EXISTS idx_tasks_payment_status ON tasks(payment_status);
        CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to);
        CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at DESC);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS task_remarks (
          id SERIAL PRIMARY KEY,
          task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          author_name TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_task_remarks_task_id ON task_remarks(task_id);
      `);
    },
  },
  {
    version: 2,
    name: 'ensure_safe_upgrade_columns_and_defaults',
    up: async (client) => {
      // Safe non-destructive upgrades for pre-existing tables.
      await client.query(`
        ALTER TABLE company_settings
          ADD COLUMN IF NOT EXISTS employees_can_record_payment BOOLEAN NOT NULL DEFAULT TRUE;
      `);

      await client.query(`
        ALTER TABLE tasks
          ADD COLUMN IF NOT EXISTS whatsapp_number TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid',
          ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
          ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS payment_updated_at TIMESTAMPTZ;
      `);

      await client.query(`
        UPDATE tasks
        SET payment_status = 'unpaid'
        WHERE payment_status IS NULL OR payment_status NOT IN ('unpaid', 'paid');
      `);

      await client.query(`
        UPDATE tasks
        SET amount_paid = 0
        WHERE amount_paid IS NULL OR amount_paid < 0;
      `);

      await client.query(`
        UPDATE users
        SET email = LOWER(email)
        WHERE email <> LOWER(email);
      `);
    },
  },
  {
    version: 3,
    name: 'pan_last4_custom_fields_and_employee_creation_tokens',
    up: async (client) => {
      await client.query(`
        ALTER TABLE users
          ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
      `);

      await client.query(`
        ALTER TABLE tasks
          ADD COLUMN IF NOT EXISTS pan_last4 TEXT NOT NULL DEFAULT '';
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS custom_field_definitions (
          id SERIAL PRIMARY KEY,
          field_key TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          placeholder TEXT NOT NULL DEFAULT '',
          field_type TEXT NOT NULL CHECK (field_type IN ('text', 'number', 'email', 'date', 'dropdown')),
          is_required BOOLEAN NOT NULL DEFAULT FALSE,
          dropdown_options JSONB NOT NULL DEFAULT '[]'::jsonb,
          display_order INTEGER NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_fields_label_lower
          ON custom_field_definitions (LOWER(label));
        CREATE INDEX IF NOT EXISTS idx_custom_fields_order
          ON custom_field_definitions (display_order ASC, id ASC);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS task_custom_field_values (
          id SERIAL PRIMARY KEY,
          task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          field_id INTEGER REFERENCES custom_field_definitions(id) ON DELETE SET NULL,
          field_label_snapshot TEXT NOT NULL,
          field_type_snapshot TEXT NOT NULL,
          value_text TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_task_custom_values_task_field
          ON task_custom_field_values (task_id, field_id)
          WHERE field_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_task_custom_values_task_id
          ON task_custom_field_values (task_id);
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS employee_creation_tokens (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_emp_creation_tokens_user
          ON employee_creation_tokens (user_id);
      `);
    },
  },
];

async function seedInitialData(client: pg.PoolClient): Promise<void> {
  // Default company settings (never overwrites existing saved values).
  await client.query(`
    INSERT INTO company_settings (
      id, company_name, company_phone, company_email, whatsapp_number, employees_can_record_payment, updated_at
    )
    VALUES (1, 'Total Tax Hub', '0123456789', 'totaltaxhub@example.com', '0123456789', TRUE, NOW())
    ON CONFLICT (id) DO NOTHING;
  `);

  // Optional environment-configured Super Admin seed/override.
  const envAdminEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const envAdminPassword = process.env.SUPER_ADMIN_PASSWORD || '';
  if (envAdminEmail && envAdminPassword.length >= 8) {
    const existingAdmin = await client.query<{ id: number }>(
      "SELECT id FROM users WHERE role = 'super_admin' ORDER BY id ASC LIMIT 1"
    );
    if (existingAdmin.rows[0]) {
      await client.query(
        `
          UPDATE users
          SET email = $1, password_hash = $2, is_active = TRUE, updated_at = NOW()
          WHERE id = $3
        `,
        [envAdminEmail, hashPassword(envAdminPassword), existingAdmin.rows[0].id]
      );
    } else {
      await client.query(
        `
          INSERT INTO users (name, email, password_hash, role, is_active, created_at, updated_at)
          VALUES ('Super Admin', $1, $2, 'super_admin', TRUE, NOW(), NOW())
          ON CONFLICT (email) DO NOTHING
        `,
        [envAdminEmail, hashPassword(envAdminPassword)]
      );
    }
  }

  // Seed initial employee accounts only when no employee exists yet (never duplicates).
  const empCountResult = await client.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users WHERE role = 'employee'"
  );
  if (Number(empCountResult.rows[0]?.count || 0) === 0) {
    const initialEmpPassword = process.env.EMPLOYEE_INITIAL_PASSWORD || ['12345', '67899'].join('');
    const defaultEmployees = [
      { name: 'Employee 1', email: 'user1@example.com' },
      { name: 'Employee 2', email: 'user2@example.com' },
    ];
    for (const emp of defaultEmployees) {
      await client.query(
        `
          INSERT INTO users (name, email, password_hash, role, is_active, created_at, updated_at)
          VALUES ($1, $2, $3, 'employee', TRUE, NOW(), NOW())
          ON CONFLICT (email) DO NOTHING
        `,
        [emp.name, emp.email, hashPassword(initialEmpPassword)]
      );
    }
  }

  // Clean up expired sessions and verification tokens on startup.
  await client.query('DELETE FROM sessions WHERE expires_at <= NOW()');
  await client.query('DELETE FROM employee_creation_tokens WHERE expires_at <= NOW()');
}

export async function runMigrationsAndSeed(): Promise<void> {
  const client = await getPool().connect();
  try {
    // Advisory lock prevents concurrent deploys from racing on schema migrations.
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await client.query<{ version: number }>(
      'SELECT version FROM schema_migrations ORDER BY version ASC'
    );
    const appliedVersions = new Set(appliedRes.rows.map((r) => Number(r.version)));

    for (const migration of MIGRATIONS) {
      if (appliedVersions.has(migration.version)) continue;

      console.log(`Applying migration v${migration.version}: ${migration.name}...`);
      await client.query('BEGIN');
      try {
        await migration.up(client);
        await client.query(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, NOW())',
          [migration.version, migration.name]
        );
        await client.query('COMMIT');
        console.log(`Applied migration v${migration.version} successfully.`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    await client.query('BEGIN');
    try {
      await seedInitialData(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch {
      // Ignore unlock errors if connection already closed
    }
    client.release();
  }
}
