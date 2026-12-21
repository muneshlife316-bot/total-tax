import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import {
  closeDatabasePool,
  getCompanySettingsRow,
  hasSuperAdmin,
  normalizeTaskRow,
  query,
  toPublicSettings,
  verifyDatabaseConnection,
  withTransaction,
} from './server/db.ts';
import type { UserRole, UserRow } from './server/db.ts';
import { runMigrationsAndSeed } from './server/migrations.ts';
import {
  ALLOWED_CUSTOM_FIELD_TYPES,
  ALLOWED_PAYMENT_STATUSES,
  ALLOWED_SERVICES,
  ALLOWED_TASK_STATUSES,
  checkRateLimit,
  generateRefCode,
  generateSessionToken,
  hashPassword,
  hashToken,
  makeSafeFieldKey,
  normalizeDropdownOptions,
  normalizeEmail,
  normalizeText,
  normalizeWhatsAppDigits,
  parseNonNegativeAmount,
  validateCustomFieldSubmission,
  validatePanLast4,
  validatePhoneInput,
  verifyConstantTimeSecret,
  verifyPassword,
} from './server/security.ts';
import type { AllowedCustomFieldType } from './server/security.ts';

interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

const isProduction = process.env.NODE_ENV === 'production';
const SESSION_COOKIE_NAME = 'tth_session';
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Security headers compatible with Render HTTPS and local development.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isProduction && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

function asyncHandler(
  fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isSameOriginMutation(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  const origin = req.headers.origin;
  if (!origin) {
    // Allow same-origin requests without Origin header only if X-Requested-With is present.
    return req.headers['x-requested-with'] === 'XMLHttpRequest';
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const host = String(req.headers.host || '').trim().toLowerCase();
    return originHost === forwardedHost || originHost === host;
  } catch {
    return false;
  }
}

function extractSessionToken(req: Request): { token: string; source: 'bearer' | 'cookie' } | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    if (token.length >= 32) {
      return { token, source: 'bearer' };
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.length >= 32) {
    return { token: cookieToken, source: 'cookie' };
  }
  return null;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = isProduction || req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'lax' : 'lax',
    path: '/',
    maxAge: SESSION_DURATION_MS,
  });
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isProduction || req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/',
  });
}

async function createSession(userId: number): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS).toISOString();
  await query(
    `
      INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
      VALUES ($1, $2, $3, NOW())
    `,
    [tokenHash, userId, expiresAt]
  );
  return token;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const extracted = extractSessionToken(req);
  if (!extracted) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  // CSRF defense for cookie-authenticated state-changing requests.
  if (extracted.source === 'cookie' && !isSameOriginMutation(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }

  const tokenHash = hashToken(extracted.token);
  const result = await query<AuthUser & { is_active: boolean; expires_at: string }>(
    `
      SELECT u.id, u.name, u.email, u.role, u.is_active, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
    `,
    [tokenHash]
  );

  const row = result.rows[0];
  if (!row || !row.is_active || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row) {
      await query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    }
    clearSessionCookie(req, res);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  req.user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
  };
  req.sessionTokenHash = tokenHash;
  next();
}

function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  Promise.resolve(requireAuth(req, res, next)).catch(next);
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'super_admin') {
    res.status(403).json({ error: 'Only the Super Admin can access this action.' });
    return;
  }
  next();
}

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

let databaseReady = false;

// ---------- Health Check (Render) ----------

app.get(
  '/api/health',
  asyncHandler(async (_req, res) => {
    if (!databaseReady && !isProduction) {
      res.status(503).json({
        status: 'configuration_required',
        database: 'not_configured',
        message: 'Set DATABASE_URL to connect PostgreSQL.',
      });
      return;
    }
    try {
      await query('SELECT 1');
      res.status(200).json({ status: 'ok', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'error', database: 'disconnected' });
    }
  })
);

// ---------- Public Endpoints ----------

app.get(
  '/api/public/settings',
  asyncHandler(async (_req, res) => {
    if (!databaseReady && !isProduction) {
      res.json({
        company_name: 'Total Tax Hub',
        company_phone: '0123456789',
        company_email: 'totaltaxhub@example.com',
        whatsapp_number: '0123456789',
        whatsapp_digits: '910123456789',
        employees_can_record_payment: true,
      });
      return;
    }
    const settings = toPublicSettings(await getCompanySettingsRow());
    res.json(settings);
  })
);

app.get(
  '/api/public/custom-fields',
  asyncHandler(async (_req, res) => {
    if (!databaseReady && !isProduction) {
      res.json({ fields: [] });
      return;
    }
    const result = await query<{
      id: number;
      label: string;
      placeholder: string;
      field_type: AllowedCustomFieldType;
      is_required: boolean;
      dropdown_options: string[];
      display_order: number;
    }>(`
      SELECT id, label, placeholder, field_type, is_required, dropdown_options, display_order
      FROM custom_field_definitions
      WHERE is_active = TRUE
      ORDER BY display_order ASC, id ASC
    `);
    res.json({
      fields: result.rows.map((f) => ({
        ...f,
        dropdown_options: Array.isArray(f.dropdown_options) ? f.dropdown_options : [],
      })),
    });
  })
);

// Prevent silent fallback or confusing 500s when DATABASE_URL is unset in local dev preview.
app.use('/api', (req, res, next) => {
  if (!databaseReady && !isProduction) {
    if (
      req.path === '/health' ||
      req.path === '/public/settings' ||
      req.path === '/public/custom-fields'
    ) {
      next();
      return;
    }
    res.status(503).json({
      error:
        'PostgreSQL DATABASE_URL is not configured in this environment. Set DATABASE_URL in .env or deploy to Render PostgreSQL to enable database persistence.',
    });
    return;
  }
  next();
});

interface ActiveCustomFieldRow {
  id: number;
  label: string;
  field_type: AllowedCustomFieldType;
  is_required: boolean;
  dropdown_options: string[];
}

async function validateSubmittedCustomFields(rawInput: unknown): Promise<
  | {
      ok: true;
      values: Array<{
        field_id: number;
        label: string;
        field_type: AllowedCustomFieldType;
        value_text: string;
      }>;
    }
  | { ok: false; error: string }
> {
  const activeRes = await query<ActiveCustomFieldRow>(`
    SELECT id, label, field_type, is_required, dropdown_options
    FROM custom_field_definitions
    WHERE is_active = TRUE
    ORDER BY display_order ASC, id ASC
  `);

  const submittedMap =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};

  const validated: Array<{
    field_id: number;
    label: string;
    field_type: AllowedCustomFieldType;
    value_text: string;
  }> = [];

  for (const field of activeRes.rows) {
    const options = Array.isArray(field.dropdown_options) ? field.dropdown_options : [];
    const check = validateCustomFieldSubmission(
      {
        label: field.label,
        field_type: field.field_type,
        is_required: Boolean(field.is_required),
        dropdown_options: options,
      },
      submittedMap[String(field.id)]
    );
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    if (check.value !== '') {
      validated.push({
        field_id: field.id,
        label: field.label,
        field_type: field.field_type,
        value_text: check.value,
      });
    }
  }

  return { ok: true, values: validated };
}

app.post(
  '/api/enquiries',
  asyncHandler(async (req, res) => {
    if (!checkRateLimit(`enquiry:${clientIp(req)}`, 30, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many submissions. Please try again shortly.' });
      return;
    }

    const customerName = normalizeText(req.body?.customer_name, 120);
    const customerEmail = normalizeEmail(req.body?.customer_email);
    const customerPhone = validatePhoneInput(req.body?.customer_phone);
    const whatsappRaw = validatePhoneInput(req.body?.whatsapp_number);
    const whatsappDigits = normalizeWhatsAppDigits(req.body?.whatsapp_number);
    const panLast4 = validatePanLast4(req.body?.pan_last4);
    const businessName = normalizeText(req.body?.business_name, 160);
    const serviceType = normalizeText(req.body?.service_type, 100);
    const message = normalizeText(req.body?.message, 2000);

    if (!customerName || customerName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!customerEmail) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!customerPhone) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }
    if (!whatsappRaw || !whatsappDigits) {
      res.status(400).json({
        error: 'Please enter a valid WhatsApp number (10-digit Indian mobile or international format).',
      });
      return;
    }
    if (!panLast4) {
      res.status(400).json({
        error: 'PAN Card Last 4 Digits must be exactly 4 numeric digits (0-9).',
      });
      return;
    }
    if (
      !serviceType ||
      !ALLOWED_SERVICES.includes(serviceType as (typeof ALLOWED_SERVICES)[number])
    ) {
      res.status(400).json({ error: 'Please select a valid service.' });
      return;
    }
    if (!message || message.length < 5) {
      res.status(400).json({ error: 'Please provide a brief description of your requirement.' });
      return;
    }

    const customCheck = await validateSubmittedCustomFields(req.body?.custom_fields);
    if (!customCheck.ok) {
      res.status(400).json({ error: customCheck.error });
      return;
    }

    const refCode = generateRefCode();
    const receipt = await withTransaction(async (client) => {
      const inserted = await client.query<{
        id: number;
        ref_code: string;
        customer_name: string;
        service_type: string;
        whatsapp_number: string;
        business_name: string;
        created_at: string;
      }>(
        `
          INSERT INTO tasks (
            ref_code, customer_name, customer_email, customer_phone, whatsapp_number,
            pan_last4, business_name, service_type, message, status, payment_status, amount_paid,
            created_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'New', 'unpaid', 0, NOW(), NOW())
          RETURNING id, ref_code, customer_name, service_type, whatsapp_number, business_name, created_at
        `,
        [
          refCode,
          customerName,
          customerEmail,
          customerPhone,
          whatsappRaw,
          panLast4,
          businessName,
          serviceType,
          message,
        ]
      );

      const taskId = inserted.rows[0].id;
      for (const fieldVal of customCheck.values) {
        await client.query(
          `
            INSERT INTO task_custom_field_values (
              task_id, field_id, field_label_snapshot, field_type_snapshot, value_text, created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
          `,
          [taskId, fieldVal.field_id, fieldVal.label, fieldVal.field_type, fieldVal.value_text]
        );
      }

      return {
        ref_code: inserted.rows[0].ref_code,
        customer_name: inserted.rows[0].customer_name,
        service_type: inserted.rows[0].service_type,
        whatsapp_number: inserted.rows[0].whatsapp_number,
        business_name: inserted.rows[0].business_name,
        created_at: inserted.rows[0].created_at,
      };
    });

    // Public response intentionally excludes sensitive pan_last4 and custom field values.
    res.status(201).json(receipt);
  })
);

app.get(
  '/api/enquiries/receipt/:ref',
  asyncHandler(async (req, res) => {
    const ref = normalizeText(req.params.ref, 40).toUpperCase();
    if (!/^TTH-\d{4}-[A-F0-9]{6}$/.test(ref)) {
      res.status(400).json({ error: 'Invalid enquiry reference.' });
      return;
    }
    const result = await query(
      `
        SELECT ref_code, customer_name, service_type, whatsapp_number, business_name, created_at
        FROM tasks
        WHERE ref_code = $1
      `,
      [ref]
    );

    if (!result.rows[0]) {
      res.status(404).json({ error: 'Enquiry reference not found.' });
      return;
    }

    res.json(result.rows[0]);
  })
);

// ---------- Authentication Endpoints ----------

app.get(
  '/api/auth/status',
  asyncHandler(async (_req, res) => {
    const configured = await hasSuperAdmin();
    res.json({ setup_required: !configured });
  })
);

app.post(
  '/api/auth/bootstrap-super-admin',
  asyncHandler(async (req, res) => {
    if (!checkRateLimit(`bootstrap:${clientIp(req)}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
      return;
    }

    if (process.env.SUPER_ADMIN_PASSWORD && process.env.SUPER_ADMIN_PASSWORD.length > 0) {
      res.status(403).json({ error: 'Super Admin is managed through environment configuration.' });
      return;
    }

    const name = normalizeText(req.body?.name, 80) || 'Super Admin';
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';

    if (!email) {
      res.status(400).json({ error: 'Please enter a valid Super Admin email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password confirmation does not match.' });
      return;
    }

    type BootstrapResult =
      | { ok: true; user: AuthUser }
      | { ok: false; error: string; status: 400 | 409 };

    const createdUser: BootstrapResult = await withTransaction(async (client): Promise<BootstrapResult> => {
      await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
      const existingAdmin = await client.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM users WHERE role = 'super_admin' AND is_active = TRUE"
      );
      if (Number(existingAdmin.rows[0]?.count || 0) > 0) {
        return {
          ok: false,
          error: 'Super Admin account has already been configured.',
          status: 409,
        };
      }

      const existingEmail = await client.query('SELECT id FROM users WHERE LOWER(email) = $1', [
        email,
      ]);
      if (existingEmail.rows[0]) {
        return {
          ok: false,
          error: 'That email is already assigned to another account.',
          status: 400,
        };
      }

      const inserted = await client.query<AuthUser>(
        `
          INSERT INTO users (name, email, password_hash, role, is_active, created_at, updated_at)
          VALUES ($1, $2, $3, 'super_admin', TRUE, NOW(), NOW())
          RETURNING id, name, email, role
        `,
        [name, email, hashPassword(password)]
      );
      return { ok: true, user: inserted.rows[0] };
    });

    if (!createdUser.ok) {
      res.status(createdUser.status).json({ error: createdUser.error });
      return;
    }

    const token = await createSession(createdUser.user.id);
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: createdUser.user,
    });
  })
);

app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    if (!checkRateLimit(`login:${clientIp(req)}`, 15, 15 * 60 * 1000)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes.' });
      return;
    }

    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Please enter both email and password.' });
      return;
    }

    const result = await query<UserRow>(
      'SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [email]
    );
    const user = result.rows[0];

    if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = await createSession(user.id);
    setSessionCookie(req, res, token);

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  })
);

app.post(
  '/api/auth/logout',
  authMiddleware,
  asyncHandler(async (req, res) => {
    if (req.sessionTokenHash) {
      await query('DELETE FROM sessions WHERE token_hash = $1', [req.sessionTokenHash]);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  })
);

app.get('/api/auth/me', authMiddleware, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// ---------- Staff Listing ----------

app.get(
  '/api/employees',
  authMiddleware,
  asyncHandler(async (_req, res) => {
    const result = await query(
      `
        SELECT id, name, email, role
        FROM users
        WHERE is_active = TRUE
        ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC
      `
    );
    res.json({ employees: result.rows });
  })
);

// ---------- Tasks & Payment Management ----------

async function querySectionCounts() {
  const result = await query<{
    all_count: string | null;
    not_paid_count: string | null;
    paid_count: string | null;
    total_paid_amount: string | null;
  }>(`
    SELECT
      SUM(CASE WHEN status <> 'Completed' THEN 1 ELSE 0 END)::text AS all_count,
      SUM(CASE WHEN status = 'Completed' AND payment_status = 'unpaid' THEN 1 ELSE 0 END)::text AS not_paid_count,
      SUM(CASE WHEN payment_status = 'paid' THEN 1 ELSE 0 END)::text AS paid_count,
      COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN amount_paid ELSE 0 END), 0)::text AS total_paid_amount
    FROM tasks
  `);

  const row = result.rows[0];
  return {
    all_count: Number(row?.all_count || 0),
    not_paid_count: Number(row?.not_paid_count || 0),
    paid_count: Number(row?.paid_count || 0),
    total_paid_amount: Math.round(Number(row?.total_paid_amount || 0) * 100) / 100,
  };
}

app.get(
  '/api/tasks',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const section = normalizeText(req.query.section, 20) || 'all';
    const search = normalizeText(req.query.search, 120);
    const statusFilter = normalizeText(req.query.status, 40);
    const assignedFilter = normalizeText(req.query.assigned_to, 20);

    const conditions: string[] = [];
    const params: unknown[] = [];

    const pushParam = (val: unknown): string => {
      params.push(val);
      return `$${params.length}`;
    };

    if (section === 'not_paid') {
      conditions.push("t.status = 'Completed' AND t.payment_status = 'unpaid'");
    } else if (section === 'paid') {
      conditions.push("t.payment_status = 'paid'");
    } else {
      conditions.push("t.status <> 'Completed'");
    }

    if (statusFilter && section === 'all') {
      conditions.push(`t.status = ${pushParam(statusFilter)}`);
    }

    if (assignedFilter === 'unassigned') {
      conditions.push('t.assigned_to IS NULL');
    } else if (assignedFilter && /^\d+$/.test(assignedFilter)) {
      conditions.push(`t.assigned_to = ${pushParam(Number(assignedFilter))}`);
    }

    if (search) {
      const placeholder = pushParam(`%${search}%`);
      conditions.push(`(
        t.ref_code ILIKE ${placeholder} OR
        t.customer_name ILIKE ${placeholder} OR
        t.customer_email ILIKE ${placeholder} OR
        t.customer_phone ILIKE ${placeholder} OR
        t.whatsapp_number ILIKE ${placeholder} OR
        t.business_name ILIKE ${placeholder} OR
        t.service_type ILIKE ${placeholder}
      )`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderBy =
      section === 'paid'
        ? 'ORDER BY COALESCE(t.payment_updated_at, t.updated_at) DESC, t.id DESC'
        : section === 'not_paid'
          ? 'ORDER BY COALESCE(t.completed_at, t.updated_at) DESC, t.id DESC'
          : 'ORDER BY t.created_at DESC, t.id DESC';

    const result = await query(
      `
        SELECT
          t.id, t.ref_code, t.customer_name, t.customer_email, t.customer_phone,
          t.whatsapp_number, t.business_name, t.service_type, t.message, t.status,
          t.assigned_to, t.payment_status, t.amount_paid, t.completed_at,
          t.payment_updated_at, t.created_at, t.updated_at,
          u.name AS assigned_name,
          u.email AS assigned_email,
          (SELECT COUNT(*)::int FROM task_remarks r WHERE r.task_id = t.id) AS remark_count
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assigned_to
        ${whereClause}
        ${orderBy}
      `,
      params
    );

    const settings = await getCompanySettingsRow();
    const canManagePayments =
      req.user?.role === 'super_admin' || Boolean(settings.employees_can_record_payment);

    res.json({
      tasks: result.rows.map((row) => normalizeTaskRow(row)),
      counts: await querySectionCounts(),
      permissions: {
        can_manage_payments: canManagePayments,
        can_manage_settings: req.user?.role === 'super_admin',
        can_delete_tasks: req.user?.role === 'super_admin',
      },
    });
  })
);

app.post(
  '/api/tasks',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const customerName = normalizeText(req.body?.customer_name, 120);
    const customerEmail = normalizeEmail(req.body?.customer_email);
    const customerPhone = validatePhoneInput(req.body?.customer_phone);
    const whatsappRaw = validatePhoneInput(req.body?.whatsapp_number);
    const whatsappDigits = normalizeWhatsAppDigits(req.body?.whatsapp_number);
    const panLast4 = validatePanLast4(req.body?.pan_last4);
    const businessName = normalizeText(req.body?.business_name, 160);
    const serviceType = normalizeText(req.body?.service_type, 100);
    const message = normalizeText(req.body?.message, 2000);
    const assignedRaw = req.body?.assigned_to;

    if (!customerName || customerName.length < 2) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }
    if (!customerEmail) {
      res.status(400).json({ error: 'Valid customer email is required.' });
      return;
    }
    if (!customerPhone) {
      res.status(400).json({ error: 'Valid phone number is required.' });
      return;
    }
    if (!whatsappRaw || !whatsappDigits) {
      res.status(400).json({ error: 'Valid WhatsApp number is required.' });
      return;
    }
    if (!panLast4) {
      res.status(400).json({
        error: 'PAN Card Last 4 Digits must be exactly 4 numeric digits (0-9).',
      });
      return;
    }
    if (
      !serviceType ||
      !ALLOWED_SERVICES.includes(serviceType as (typeof ALLOWED_SERVICES)[number])
    ) {
      res.status(400).json({ error: 'Please select a valid service type.' });
      return;
    }

    let assignedTo: number | null = null;
    if (assignedRaw !== null && assignedRaw !== undefined && assignedRaw !== '') {
      const id = Number(assignedRaw);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid employee assignment.' });
        return;
      }
      const exists = await query('SELECT id FROM users WHERE id = $1 AND is_active = TRUE', [id]);
      if (!exists.rows[0]) {
        res.status(400).json({ error: 'Selected employee was not found.' });
        return;
      }
      assignedTo = id;
    }

    const customCheck = await validateSubmittedCustomFields(req.body?.custom_fields);
    if (!customCheck.ok) {
      res.status(400).json({ error: customCheck.error });
      return;
    }

    const refCode = generateRefCode();
    const createdId = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: number }>(
        `
          INSERT INTO tasks (
            ref_code, customer_name, customer_email, customer_phone, whatsapp_number,
            pan_last4, business_name, service_type, message, status, assigned_to, payment_status,
            amount_paid, created_at, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'New', $10, 'unpaid', 0, NOW(), NOW())
          RETURNING id
        `,
        [
          refCode,
          customerName,
          customerEmail,
          customerPhone,
          whatsappRaw,
          panLast4,
          businessName,
          serviceType,
          message,
          assignedTo,
        ]
      );
      const taskId = inserted.rows[0].id;
      for (const fieldVal of customCheck.values) {
        await client.query(
          `
            INSERT INTO task_custom_field_values (
              task_id, field_id, field_label_snapshot, field_type_snapshot, value_text, created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
          `,
          [taskId, fieldVal.field_id, fieldVal.label, fieldVal.field_type, fieldVal.value_text]
        );
      }
      return taskId;
    });

    const createdRes = await query(
      `
        SELECT t.id, t.ref_code, t.customer_name, t.customer_email, t.customer_phone,
          t.whatsapp_number, t.business_name, t.service_type, t.message, t.status,
          t.assigned_to, t.payment_status, t.amount_paid, t.completed_at,
          t.payment_updated_at, t.created_at, t.updated_at,
          u.name AS assigned_name, u.email AS assigned_email, 0 AS remark_count
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assigned_to
        WHERE t.id = $1
      `,
      [createdId]
    );

    res.status(201).json({
      task: normalizeTaskRow(createdRes.rows[0]),
      counts: await querySectionCounts(),
    });
  })
);

app.get(
  '/api/tasks/:id',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    const taskRes = await query(
      `
        SELECT t.*, u.name AS assigned_name, u.email AS assigned_email
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assigned_to
        WHERE t.id = $1
      `,
      [id]
    );

    if (!taskRes.rows[0]) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const remarksRes = await query(
      `
        SELECT id, task_id, author_id, author_name, body, created_at
        FROM task_remarks
        WHERE task_id = $1
        ORDER BY created_at ASC, id ASC
      `,
      [id]
    );

    const customValuesRes = await query(
      `
        SELECT id, task_id, field_id, field_label_snapshot, field_type_snapshot, value_text, created_at, updated_at
        FROM task_custom_field_values
        WHERE task_id = $1
        ORDER BY id ASC
      `,
      [id]
    );

    res.json({
      task: normalizeTaskRow(taskRes.rows[0]),
      remarks: remarksRes.rows,
      custom_field_values: customValuesRes.rows,
    });
  })
);

app.patch(
  '/api/tasks/:id',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    const existingRes = await query<{
      id: number;
      status: string;
    }>('SELECT id, status FROM tasks WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const updates: string[] = [];
    const params: unknown[] = [];
    const pushParam = (val: unknown): string => {
      params.push(val);
      return `$${params.length}`;
    };

    if (req.body?.status !== undefined) {
      const nextStatus = normalizeText(req.body.status, 40);
      if (!ALLOWED_TASK_STATUSES.includes(nextStatus as (typeof ALLOWED_TASK_STATUSES)[number])) {
        res.status(400).json({ error: 'Invalid task status.' });
        return;
      }
      updates.push(`status = ${pushParam(nextStatus)}`);
      if (nextStatus === 'Completed' && existing.status !== 'Completed') {
        updates.push('completed_at = NOW()');
      } else if (nextStatus !== 'Completed') {
        updates.push('completed_at = NULL');
      }
    }

    if (req.body?.assigned_to !== undefined) {
      if (req.body.assigned_to === null || req.body.assigned_to === '') {
        updates.push('assigned_to = NULL');
      } else {
        const assignedId = Number(req.body.assigned_to);
        if (!Number.isInteger(assignedId) || assignedId <= 0) {
          res.status(400).json({ error: 'Invalid employee assignment.' });
          return;
        }
        const userExists = await query(
          'SELECT id FROM users WHERE id = $1 AND is_active = TRUE',
          [assignedId]
        );
        if (!userExists.rows[0]) {
          res.status(400).json({ error: 'Assigned user does not exist.' });
          return;
        }
        updates.push(`assigned_to = ${pushParam(assignedId)}`);
      }
    }

    if (req.body?.whatsapp_number !== undefined) {
      const waPhone = validatePhoneInput(req.body.whatsapp_number);
      const waDigits = normalizeWhatsAppDigits(req.body.whatsapp_number);
      if (!waPhone || !waDigits) {
        res.status(400).json({ error: 'Please provide a valid WhatsApp number.' });
        return;
      }
      updates.push(`whatsapp_number = ${pushParam(waPhone)}`);
    }

    if (req.body?.pan_last4 !== undefined) {
      const panLast4 = validatePanLast4(req.body.pan_last4);
      if (!panLast4) {
        res.status(400).json({
          error: 'PAN Card Last 4 Digits must be exactly 4 numeric digits (0-9).',
        });
        return;
      }
      updates.push(`pan_last4 = ${pushParam(panLast4)}`);
    }

    if (updates.length === 0) {
      res.status(400).json({ error: 'No valid fields provided to update.' });
      return;
    }

    updates.push('updated_at = NOW()');
    const idPlaceholder = pushParam(id);

    await query(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ${idPlaceholder}`, params);

    const updatedRes = await query(
      `
        SELECT t.*, u.name AS assigned_name, u.email AS assigned_email,
          (SELECT COUNT(*)::int FROM task_remarks r WHERE r.task_id = t.id) AS remark_count
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assigned_to
        WHERE t.id = $1
      `,
      [id]
    );

    res.json({
      task: normalizeTaskRow(updatedRes.rows[0]),
      counts: await querySectionCounts(),
    });
  })
);

app.patch(
  '/api/tasks/:id/payment',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const settings = await getCompanySettingsRow();
    const allowed =
      req.user?.role === 'super_admin' || Boolean(settings.employees_can_record_payment);

    if (!allowed) {
      res.status(403).json({
        error: 'Only the Super Admin is permitted to update payment status.',
      });
      return;
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    const existingRes = await query<{
      id: number;
      status: string;
      payment_status: string;
      amount_paid: string;
    }>('SELECT id, status, payment_status, amount_paid::text FROM tasks WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const nextPaymentStatus = normalizeText(req.body?.payment_status, 20);
    if (
      !ALLOWED_PAYMENT_STATUSES.includes(
        nextPaymentStatus as (typeof ALLOWED_PAYMENT_STATUSES)[number]
      )
    ) {
      res.status(400).json({ error: 'Payment status must be paid or unpaid.' });
      return;
    }

    const rawAmount = req.body?.amount_paid;
    let amountPaid = Number(existing.amount_paid || 0);
    if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
      const parsed = parseNonNegativeAmount(rawAmount);
      if (parsed === null) {
        res.status(400).json({ error: 'Please enter a valid non-negative payment amount.' });
        return;
      }
      amountPaid = parsed;
    } else if (nextPaymentStatus === 'paid') {
      const parsed = parseNonNegativeAmount(rawAmount);
      if (parsed === null) {
        res.status(400).json({ error: 'Please enter the amount paid before marking Paid.' });
        return;
      }
      amountPaid = parsed;
    } else {
      amountPaid = 0;
    }

    await query(
      `
        UPDATE tasks
        SET payment_status = $1, amount_paid = $2, payment_updated_at = NOW(), updated_at = NOW()
        WHERE id = $3
      `,
      [nextPaymentStatus, amountPaid, id]
    );

    const updatedRes = await query(
      `
        SELECT t.*, u.name AS assigned_name, u.email AS assigned_email,
          (SELECT COUNT(*)::int FROM task_remarks r WHERE r.task_id = t.id) AS remark_count
        FROM tasks t
        LEFT JOIN users u ON u.id = t.assigned_to
        WHERE t.id = $1
      `,
      [id]
    );

    res.json({
      task: normalizeTaskRow(updatedRes.rows[0]),
      counts: await querySectionCounts(),
    });
  })
);

app.post(
  '/api/tasks/:id/remarks',
  authMiddleware,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    const body = normalizeText(req.body?.body, 1500);
    if (!body) {
      res.status(400).json({ error: 'Remark text cannot be empty.' });
      return;
    }

    const exists = await query('SELECT id FROM tasks WHERE id = $1', [id]);
    if (!exists.rows[0]) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }

    const inserted = await query(
      `
        INSERT INTO task_remarks (task_id, author_id, author_name, body, created_at)
        VALUES ($1, $2, $3, $4, NOW())
        RETURNING id, task_id, author_id, author_name, body, created_at
      `,
      [id, req.user?.id ?? null, req.user?.name || req.user?.email || 'Admin', body]
    );

    await query('UPDATE tasks SET updated_at = NOW() WHERE id = $1', [id]);

    res.status(201).json({ remark: inserted.rows[0] });
  })
);

app.delete(
  '/api/tasks/:id',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }
    const result = await query('DELETE FROM tasks WHERE id = $1', [id]);
    if ((result.rowCount || 0) === 0) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    res.json({ ok: true, counts: await querySectionCounts() });
  })
);

// ---------- Super Admin-Only Custom User Fields Endpoints ----------

app.get(
  '/api/settings/custom-fields',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const result = await query(`
      SELECT id, field_key, label, placeholder, field_type, is_required,
             dropdown_options, display_order, is_active, created_at, updated_at
      FROM custom_field_definitions
      ORDER BY display_order ASC, id ASC
    `);
    res.json({
      fields: result.rows.map((f) => ({
        ...f,
        dropdown_options: Array.isArray(f.dropdown_options) ? f.dropdown_options : [],
      })),
    });
  })
);

app.post(
  '/api/settings/custom-fields',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const label = normalizeText(req.body?.label, 100);
    const placeholder = normalizeText(req.body?.placeholder, 160);
    const fieldType = normalizeText(req.body?.field_type, 20) as AllowedCustomFieldType;
    const isRequired = Boolean(req.body?.is_required);
    const isActive = req.body?.is_active === undefined ? true : Boolean(req.body.is_active);
    const options =
      fieldType === 'dropdown' ? normalizeDropdownOptions(req.body?.dropdown_options) : [];

    if (!label || label.length < 2) {
      res.status(400).json({ error: 'Field name must be at least 2 characters.' });
      return;
    }
    if (!ALLOWED_CUSTOM_FIELD_TYPES.includes(fieldType)) {
      res.status(400).json({ error: 'Unsupported custom field type.' });
      return;
    }
    if (fieldType === 'dropdown' && options.length === 0) {
      res.status(400).json({ error: 'Add at least one option for a dropdown field.' });
      return;
    }

    const dup = await query(
      'SELECT id FROM custom_field_definitions WHERE LOWER(label) = LOWER($1)',
      [label]
    );
    if (dup.rows[0]) {
      res.status(400).json({ error: `A custom field named "${label}" already exists.` });
      return;
    }

    const maxOrderRes = await query<{ max_order: number | null }>(
      'SELECT COALESCE(MAX(display_order), -1)::int AS max_order FROM custom_field_definitions'
    );
    const nextOrder = Number(maxOrderRes.rows[0]?.max_order ?? -1) + 1;
    const fieldKey = makeSafeFieldKey(label);

    const inserted = await query(
      `
        INSERT INTO custom_field_definitions (
          field_key, label, placeholder, field_type, is_required,
          dropdown_options, display_order, is_active, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, NOW(), NOW())
        RETURNING id, field_key, label, placeholder, field_type, is_required,
                  dropdown_options, display_order, is_active, created_at, updated_at
      `,
      [fieldKey, label, placeholder, fieldType, isRequired, JSON.stringify(options), nextOrder, isActive]
    );

    res.status(201).json({
      field: {
        ...inserted.rows[0],
        dropdown_options: options,
      },
    });
  })
);

app.put(
  '/api/settings/custom-fields/reorder',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const rawIds = req.body?.field_ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ error: 'Provide an ordered list of field IDs.' });
      return;
    }

    const fieldIds: number[] = [];
    const seen = new Set<number>();
    for (const item of rawIds) {
      const id = Number(item);
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) {
        res.status(400).json({ error: 'Invalid field ID list for reordering.' });
        return;
      }
      seen.add(id);
      fieldIds.push(id);
    }

    await withTransaction(async (client) => {
      for (let idx = 0; idx < fieldIds.length; idx += 1) {
        await client.query(
          'UPDATE custom_field_definitions SET display_order = $1, updated_at = NOW() WHERE id = $2',
          [idx, fieldIds[idx]]
        );
      }
    });

    const result = await query(`
      SELECT id, field_key, label, placeholder, field_type, is_required,
             dropdown_options, display_order, is_active, created_at, updated_at
      FROM custom_field_definitions
      ORDER BY display_order ASC, id ASC
    `);

    res.json({
      fields: result.rows.map((f) => ({
        ...f,
        dropdown_options: Array.isArray(f.dropdown_options) ? f.dropdown_options : [],
      })),
    });
  })
);

app.put(
  '/api/settings/custom-fields/:id',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid custom field ID.' });
      return;
    }

    const existingRes = await query<{
      id: number;
      label: string;
      placeholder: string;
      field_type: AllowedCustomFieldType;
      is_required: boolean;
      dropdown_options: string[];
      is_active: boolean;
    }>('SELECT * FROM custom_field_definitions WHERE id = $1', [id]);
    const existing = existingRes.rows[0];
    if (!existing) {
      res.status(404).json({ error: 'Custom field not found.' });
      return;
    }

    const label = req.body?.label !== undefined ? normalizeText(req.body.label, 100) : existing.label;
    const placeholder =
      req.body?.placeholder !== undefined
        ? normalizeText(req.body.placeholder, 160)
        : existing.placeholder;
    const fieldType = (
      req.body?.field_type !== undefined
        ? normalizeText(req.body.field_type, 20)
        : existing.field_type
    ) as AllowedCustomFieldType;
    const isRequired =
      req.body?.is_required !== undefined ? Boolean(req.body.is_required) : Boolean(existing.is_required);
    const isActive =
      req.body?.is_active !== undefined ? Boolean(req.body.is_active) : Boolean(existing.is_active);
    const options =
      fieldType === 'dropdown'
        ? normalizeDropdownOptions(
            req.body?.dropdown_options !== undefined
              ? req.body.dropdown_options
              : existing.dropdown_options
          )
        : [];

    if (!label || label.length < 2) {
      res.status(400).json({ error: 'Field name must be at least 2 characters.' });
      return;
    }
    if (!ALLOWED_CUSTOM_FIELD_TYPES.includes(fieldType)) {
      res.status(400).json({ error: 'Unsupported custom field type.' });
      return;
    }
    if (fieldType === 'dropdown' && options.length === 0) {
      res.status(400).json({ error: 'Add at least one option for a dropdown field.' });
      return;
    }

    const dup = await query(
      'SELECT id FROM custom_field_definitions WHERE LOWER(label) = LOWER($1) AND id <> $2',
      [label, id]
    );
    if (dup.rows[0]) {
      res.status(400).json({ error: `A custom field named "${label}" already exists.` });
      return;
    }

    const updated = await query(
      `
        UPDATE custom_field_definitions
        SET label = $1, placeholder = $2, field_type = $3, is_required = $4,
            dropdown_options = $5::jsonb, is_active = $6, updated_at = NOW()
        WHERE id = $7
        RETURNING id, field_key, label, placeholder, field_type, is_required,
                  dropdown_options, display_order, is_active, created_at, updated_at
      `,
      [label, placeholder, fieldType, isRequired, JSON.stringify(options), isActive, id]
    );

    res.json({
      field: {
        ...updated.rows[0],
        dropdown_options: options,
      },
    });
  })
);

app.delete(
  '/api/settings/custom-fields/:id',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid custom field ID.' });
      return;
    }

    // Historical task_custom_field_values keep field_label_snapshot and value_text
    // because field_id uses ON DELETE SET NULL.
    const result = await query('DELETE FROM custom_field_definitions WHERE id = $1', [id]);
    if ((result.rowCount || 0) === 0) {
      res.status(404).json({ error: 'Custom field not found.' });
      return;
    }

    res.json({ ok: true });
  })
);

// ---------- Super Admin-Only Employee Creation & Management Endpoints ----------

const EMPLOYEE_CREATION_TOKEN_TTL_MS = 15 * 60 * 1000;

app.post(
  '/api/settings/employees/verify-secret',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    if (!checkRateLimit(`emp-secret:${req.user!.id}:${clientIp(req)}`, 10, 15 * 60 * 1000)) {
      res.status(429).json({
        error: 'Too many verification attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const expectedSecret = process.env.EMPLOYEE_CREATION_SECRET || '';
    if (!expectedSecret) {
      res.status(503).json({
        error:
          'EMPLOYEE_CREATION_SECRET is not configured on the server. Set it in Render Environment Variables (or your local .env file) to add employees.',
      });
      return;
    }

    const provided = typeof req.body?.secret_code === 'string' ? req.body.secret_code : '';
    if (!provided) {
      res.status(400).json({ error: 'Please enter the secret code.' });
      return;
    }

    if (!verifyConstantTimeSecret(provided, expectedSecret)) {
      res.status(403).json({ error: 'Incorrect secret code. Employee creation remains locked.' });
      return;
    }

    const verificationToken = generateSessionToken();
    const tokenHash = hashToken(verificationToken);
    const expiresAt = new Date(Date.now() + EMPLOYEE_CREATION_TOKEN_TTL_MS).toISOString();

    await query('DELETE FROM employee_creation_tokens WHERE user_id = $1 OR expires_at <= NOW()', [
      req.user!.id,
    ]);
    await query(
      `
        INSERT INTO employee_creation_tokens (token_hash, user_id, expires_at, created_at)
        VALUES ($1, $2, $3, NOW())
      `,
      [tokenHash, req.user!.id, expiresAt]
    );

    res.json({
      verified: true,
      verification_token: verificationToken,
      expires_at: expiresAt,
    });
  })
);

app.post(
  '/api/settings/employees',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const verificationToken =
      typeof req.body?.verification_token === 'string' ? req.body.verification_token.trim() : '';
    if (verificationToken.length < 32) {
      res.status(403).json({ error: 'Verify the secret code before creating a new employee.' });
      return;
    }

    const tokenHash = hashToken(verificationToken);
    const tokenRes = await query<{ token_hash: string; expires_at: string }>(
      `
        SELECT token_hash, expires_at
        FROM employee_creation_tokens
        WHERE token_hash = $1 AND user_id = $2
      `,
      [tokenHash, req.user!.id]
    );
    const tokenRow = tokenRes.rows[0];
    if (!tokenRow || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
      if (tokenRow) {
        await query('DELETE FROM employee_creation_tokens WHERE token_hash = $1', [tokenHash]);
      }
      res.status(403).json({
        error: 'Verification expired. Please re-enter the secret code to add an employee.',
      });
      return;
    }

    const name = normalizeText(req.body?.name, 80);
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword =
      typeof req.body?.confirm_password === 'string' ? req.body.confirm_password : '';

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Employee name must be at least 2 characters.' });
      return;
    }
    if (!email) {
      res.status(400).json({ error: 'Please enter a valid employee email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and confirm password do not match.' });
      return;
    }

    const dup = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (dup.rows[0]) {
      res.status(400).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const inserted = await query(
      `
        INSERT INTO users (name, email, password_hash, role, is_active, created_at, updated_at)
        VALUES ($1, $2, $3, 'employee', TRUE, NOW(), NOW())
        RETURNING id, name, email, role, is_active, updated_at
      `,
      [name, email, hashPassword(password)]
    );

    res.status(201).json({
      employee: inserted.rows[0],
      message: `Employee account created for ${email}.`,
    });
  })
);

app.patch(
  '/api/settings/employees/:id/status',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid employee ID.' });
      return;
    }

    if (typeof req.body?.is_active !== 'boolean') {
      res.status(400).json({ error: 'is_active must be a boolean.' });
      return;
    }

    const isActive = req.body.is_active;
    const updated = await query(
      `
        UPDATE users
        SET is_active = $1, updated_at = NOW()
        WHERE id = $2 AND role = 'employee'
        RETURNING id, name, email, role, is_active, updated_at
      `,
      [isActive, id]
    );

    if (!updated.rows[0]) {
      res.status(404).json({ error: 'Employee account not found.' });
      return;
    }

    if (!isActive) {
      await query('DELETE FROM sessions WHERE user_id = $1', [id]);
    }

    res.json({ employee: updated.rows[0] });
  })
);

app.delete(
  '/api/settings/employees/:id',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid employee ID.' });
      return;
    }

    // Strictly restrict deletion to employee accounts; Super Admin can never be deleted here.
    const result = await query("DELETE FROM users WHERE id = $1 AND role = 'employee'", [id]);
    if ((result.rowCount || 0) === 0) {
      res.status(404).json({ error: 'Employee account not found.' });
      return;
    }

    res.json({ ok: true });
  })
);

// ---------- Super Admin-Only Settings Endpoints ----------

app.get(
  '/api/settings',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const company = toPublicSettings(await getCompanySettingsRow());
    const employeesRes = await query(
      `
        SELECT id, name, email, role, is_active, updated_at
        FROM users
        WHERE role = 'employee'
        ORDER BY id ASC
      `
    );
    const superAdminRes = await query(
      `
        SELECT id, name, email, role, updated_at
        FROM users
        WHERE id = $1
      `,
      [req.user!.id]
    );

    res.json({
      company,
      employees: employeesRes.rows,
      super_admin: superAdminRes.rows[0],
    });
  })
);

app.put(
  '/api/settings/save',
  authMiddleware,
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const companyInput = req.body?.company;
    const employeesInput = Array.isArray(req.body?.employees) ? req.body.employees : [];
    const superAdminInput = req.body?.super_admin;

    const companyName = normalizeText(companyInput?.company_name, 120);
    const companyPhone = validatePhoneInput(companyInput?.company_phone);
    const companyEmail = normalizeEmail(companyInput?.company_email);
    const whatsappNumber = validatePhoneInput(companyInput?.whatsapp_number);
    const whatsappDigits = normalizeWhatsAppDigits(companyInput?.whatsapp_number);
    const employeesCanRecordPayment = Boolean(companyInput?.employees_can_record_payment);

    if (!companyName || companyName.length < 2) {
      res.status(400).json({ error: 'Company Name must be at least 2 characters.' });
      return;
    }
    if (!companyPhone) {
      res.status(400).json({ error: 'Please enter a valid Company Phone Number.' });
      return;
    }
    if (!companyEmail) {
      res.status(400).json({ error: 'Please enter a valid Company Email.' });
      return;
    }
    if (!whatsappNumber || !whatsappDigits) {
      res.status(400).json({ error: 'Please enter a valid WhatsApp Document Submission Number.' });
      return;
    }

    const validatedEmployees: Array<{
      id: number;
      name: string;
      email: string;
      newPassword: string;
    }> = [];

    for (const item of employeesInput) {
      const id = Number(item?.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid employee identifier.' });
        return;
      }
      const existing = await query<{ id: number }>(
        "SELECT id FROM users WHERE id = $1 AND role = 'employee'",
        [id]
      );
      if (!existing.rows[0]) {
        res.status(400).json({ error: 'One of the employee accounts could not be found.' });
        return;
      }
      const email = normalizeEmail(item?.email);
      if (!email) {
        res.status(400).json({ error: `Invalid email address for employee account #${id}.` });
        return;
      }
      const name = normalizeText(item?.name, 80) || `Employee ${id}`;
      const newPassword = typeof item?.new_password === 'string' ? item.new_password : '';
      if (newPassword.length > 0 && newPassword.length < 8) {
        res
          .status(400)
          .json({ error: `New password for ${email} must be at least 8 characters.` });
        return;
      }
      validatedEmployees.push({ id, name, email, newPassword });
    }

    const seenEmails = new Set<string>();
    for (const emp of validatedEmployees) {
      if (seenEmails.has(emp.email)) {
        res.status(400).json({ error: `Duplicate email address entered: ${emp.email}` });
        return;
      }
      seenEmails.add(emp.email);
    }

    let updateSuperAdmin: { newEmail: string; newPassword: string } | null = null;
    if (superAdminInput) {
      const currentEmailInput = normalizeText(superAdminInput.current_email, 254).toLowerCase();
      const currentPasswordInput =
        typeof superAdminInput.current_password === 'string'
          ? superAdminInput.current_password
          : '';
      const newEmailRaw = normalizeText(superAdminInput.new_email, 254);
      const newPasswordInput =
        typeof superAdminInput.new_password === 'string' ? superAdminInput.new_password : '';
      const confirmPasswordInput =
        typeof superAdminInput.confirm_new_password === 'string'
          ? superAdminInput.confirm_new_password
          : '';

      const anyFieldFilled = Boolean(
        currentEmailInput ||
          currentPasswordInput ||
          newEmailRaw ||
          newPasswordInput ||
          confirmPasswordInput
      );

      if (anyFieldFilled) {
        const currentUserRes = await query<UserRow>('SELECT * FROM users WHERE id = $1', [
          req.user!.id,
        ]);
        const currentUser = currentUserRes.rows[0];
        if (!currentUser) {
          res.status(404).json({ error: 'Super Admin account not found.' });
          return;
        }
        if (!currentEmailInput || currentEmailInput !== currentUser.email.toLowerCase()) {
          res.status(400).json({ error: 'Current Super Admin email does not match.' });
          return;
        }
        if (
          !currentPasswordInput ||
          !verifyPassword(currentPasswordInput, currentUser.password_hash)
        ) {
          res.status(400).json({ error: 'Current Super Admin password is incorrect.' });
          return;
        }

        const resolvedNewEmail = newEmailRaw
          ? normalizeEmail(newEmailRaw)
          : currentUser.email.toLowerCase();
        if (!resolvedNewEmail) {
          res.status(400).json({ error: 'Please enter a valid new Super Admin email.' });
          return;
        }

        if (newPasswordInput.length > 0 || confirmPasswordInput.length > 0) {
          if (newPasswordInput.length < 8) {
            res
              .status(400)
              .json({ error: 'New Super Admin password must be at least 8 characters.' });
            return;
          }
          if (newPasswordInput !== confirmPasswordInput) {
            res.status(400).json({ error: 'New password and confirmation do not match.' });
            return;
          }
        }

        if (
          resolvedNewEmail === currentUser.email.toLowerCase() &&
          newPasswordInput.length === 0
        ) {
          res.status(400).json({
            error: 'Enter a new email or a new password to update Super Admin credentials.',
          });
          return;
        }

        if (seenEmails.has(resolvedNewEmail)) {
          res.status(400).json({ error: 'New Super Admin email cannot match an employee email.' });
          return;
        }

        const conflict = await query<{ id: number }>(
          'SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2',
          [resolvedNewEmail, currentUser.id]
        );
        if (
          conflict.rows[0] &&
          !validatedEmployees.some(
            (e) => e.id === conflict.rows[0].id && e.email !== resolvedNewEmail
          )
        ) {
          res.status(400).json({ error: 'That Super Admin email is already in use.' });
          return;
        }

        updateSuperAdmin = {
          newEmail: resolvedNewEmail,
          newPassword: newPasswordInput,
        };
      }
    }

    for (const emp of validatedEmployees) {
      const conflict = await query<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(email) = $1 AND id <> $2',
        [emp.email, emp.id]
      );
      if (conflict.rows[0]) {
        const conflictId = conflict.rows[0].id;
        const movingAway = validatedEmployees.some(
          (other) => other.id === conflictId && other.email !== emp.email
        );
        const superAdminMovingAway =
          conflictId === req.user!.id &&
          updateSuperAdmin !== null &&
          updateSuperAdmin.newEmail !== emp.email;
        if (!movingAway && !superAdminMovingAway) {
          res
            .status(400)
            .json({ error: `Email ${emp.email} is already in use by another account.` });
          return;
        }
      }
    }

    await withTransaction(async (client) => {
      await client.query(
        `
          UPDATE company_settings
          SET company_name = $1, company_phone = $2, company_email = $3,
              whatsapp_number = $4, employees_can_record_payment = $5, updated_at = NOW()
          WHERE id = 1
        `,
        [companyName, companyPhone, companyEmail, whatsappNumber, employeesCanRecordPayment]
      );

      // Temporarily offset employee emails to avoid UNIQUE collisions when swapping emails.
      for (const emp of validatedEmployees) {
        await client.query('UPDATE users SET email = $1 WHERE id = $2', [
          `__pending_${emp.id}_${Date.now()}@local`,
          emp.id,
        ]);
      }

      for (const emp of validatedEmployees) {
        if (emp.newPassword) {
          await client.query(
            `
              UPDATE users
              SET name = $1, email = $2, password_hash = $3, updated_at = NOW()
              WHERE id = $4
            `,
            [emp.name, emp.email, hashPassword(emp.newPassword), emp.id]
          );
          await client.query('DELETE FROM sessions WHERE user_id = $1', [emp.id]);
        } else {
          await client.query(
            `
              UPDATE users
              SET name = $1, email = $2, updated_at = NOW()
              WHERE id = $3
            `,
            [emp.name, emp.email, emp.id]
          );
        }
      }

      if (updateSuperAdmin) {
        if (updateSuperAdmin.newPassword) {
          await client.query(
            `
              UPDATE users
              SET email = $1, password_hash = $2, updated_at = NOW()
              WHERE id = $3
            `,
            [updateSuperAdmin.newEmail, hashPassword(updateSuperAdmin.newPassword), req.user!.id]
          );
        } else {
          await client.query(
            `
              UPDATE users
              SET email = $1, updated_at = NOW()
              WHERE id = $2
            `,
            [updateSuperAdmin.newEmail, req.user!.id]
          );
        }

        if (req.sessionTokenHash) {
          await client.query(
            'DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2',
            [req.user!.id, req.sessionTokenHash]
          );
        }
      }
    });

    const company = toPublicSettings(await getCompanySettingsRow());
    const employeesRes = await query(
      `
        SELECT id, name, email, role, is_active, updated_at
        FROM users
        WHERE role = 'employee'
        ORDER BY id ASC
      `
    );
    const superAdminRes = await query(
      `
        SELECT id, name, email, role, updated_at
        FROM users
        WHERE id = $1
      `,
      [req.user!.id]
    );

    res.json({
      message: 'Settings saved successfully.',
      company,
      employees: employeesRes.rows,
      super_admin: superAdminRes.rows[0],
    });
  })
);

// Unknown API routes return JSON 404 (never index.html).
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Express JSON error handler
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error(`Error handling ${req.method} ${req.path}:`, err.message);
  if (res.headersSent) return;
  if (req.path.startsWith('/api')) {
    res.status(500).json({ error: 'An unexpected server error occurred.' });
    return;
  }
  res.status(500).send('Internal server error.');
});

// ---------- Frontend Static Assets & SPA Fallback ----------

async function configureFrontendServing(): Promise<void> {
  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    const indexPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      throw new Error(
        `Production frontend build not found at ${indexPath}. Run "npm run build" before starting the server.`
      );
    }

    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexPath);
    });
  }
}

let activeServer: Server | null = null;
let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  try {
    if (activeServer) {
      await new Promise<void>((resolve) => {
        activeServer?.close(() => resolve());
      });
    }
    await closeDatabasePool();
    clearTimeout(forceTimer);
    console.log('Server and PostgreSQL pool closed cleanly.');
    process.exit(exitCode);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
}

process.on('SIGTERM', () => {
  void shutdown('SIGTERM', 0);
});
process.on('SIGINT', () => {
  void shutdown('SIGINT', 0);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  void shutdown('uncaughtException', 1);
});

async function startServer(): Promise<void> {
  const hasDatabaseUrl = Boolean((process.env.DATABASE_URL || '').trim());

  if (isProduction || hasDatabaseUrl) {
    // In production (Render) or whenever DATABASE_URL is configured, strictly verify PostgreSQL
    // and run idempotent migrations BEFORE accepting requests. Never fall back silently.
    await verifyDatabaseConnection();
    await runMigrationsAndSeed();
    databaseReady = true;
  } else {
    console.warn(
      [
        '[DEV PREVIEW WARNING] DATABASE_URL is not set.',
        'Starting UI preview server without database persistence.',
        'Production (NODE_ENV=production) strictly requires PostgreSQL DATABASE_URL and exits if missing.',
      ].join(' ')
    );
  }

  await configureFrontendServing();

  const port = Number(process.env.PORT || 3000);
  activeServer = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Total Tax Hub listening on http://0.0.0.0:${port} (NODE_ENV=${process.env.NODE_ENV || 'development'}, DB=${databaseReady ? 'postgresql' : 'not_configured'})`
    );
  });
}

startServer().catch(async (err) => {
  console.error('FATAL STARTUP ERROR:', err instanceof Error ? err.message : err);
  await closeDatabasePool().catch(() => {});
  process.exit(1);
});
