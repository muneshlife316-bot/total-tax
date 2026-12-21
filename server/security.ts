
import crypto from 'node:crypto';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

/**
 * Constant-time comparison for server-side secret codes using SHA-256 digests
 * so neither secret content nor length is leaked via timing.
 */
export function verifyConstantTimeSecret(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 5 || email.length > 254) return null;
  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  return pattern.test(email) ? email : null;
}

export function normalizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

/**
 * Validates PAN card last 4 digits strictly: exactly four ASCII digits,
 * rejecting letters, spaces, and special characters.
 */
export function validatePanLast4(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (!/^\d{4}$/.test(raw)) return null;
  return raw;
}

/**
 * Strips formatting characters and normalizes Indian numbers for wa.me URLs.
 * Never includes spaces, brackets, dashes, or '+'.
 */
export function normalizeWhatsAppDigits(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function validatePhoneInput(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return trimmed.slice(0, 32);
}

export function parseNonNegativeAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/,/g, '').trim());
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000_000) return null;
  return Math.round(num * 100) / 100;
}

export function generateRefCode(): string {
  const year = new Date().getFullYear();
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TTH-${year}-${random}`;
}

export const ALLOWED_CUSTOM_FIELD_TYPES = ['text', 'number', 'email', 'date', 'dropdown'] as const;
export type AllowedCustomFieldType = (typeof ALLOWED_CUSTOM_FIELD_TYPES)[number];

export function makeSafeFieldKey(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${slug || 'field'}_${suffix}`;
}

export function normalizeDropdownOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const options: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().slice(0, 120);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    options.push(cleaned);
    if (options.length >= 100) break;
  }
  return options;
}

export function validateCustomFieldSubmission(
  field: {
    label: string;
    field_type: AllowedCustomFieldType;
    is_required: boolean;
    dropdown_options: string[];
  },
  rawValue: unknown
): { ok: true; value: string } | { ok: false; error: string } {
  const str = typeof rawValue === 'string' ? rawValue.trim() : rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();

  if (!str) {
    if (field.is_required) {
      return { ok: false, error: `${field.label} is required.` };
    }
    return { ok: true, value: '' };
  }

  if (str.length > 500) {
    return { ok: false, error: `${field.label} must be 500 characters or fewer.` };
  }

  switch (field.field_type) {
    case 'number': {
      if (!/^-?\d+(\.\d+)?$/.test(str)) {
        return { ok: false, error: `${field.label} must be a valid number.` };
      }
      return { ok: true, value: str };
    }
    case 'email': {
      const normalized = normalizeEmail(str);
      if (!normalized) {
        return { ok: false, error: `${field.label} must be a valid email address.` };
      }
      return { ok: true, value: normalized };
    }
    case 'date': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        return { ok: false, error: `${field.label} must be a valid date (YYYY-MM-DD).` };
      }
      const parsed = new Date(`${str}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== str) {
        return { ok: false, error: `${field.label} must be a valid calendar date.` };
      }
      return { ok: true, value: str };
    }
    case 'dropdown': {
      if (!field.dropdown_options.includes(str)) {
        return { ok: false, error: `Please select a valid option for ${field.label}.` };
      }
      return { ok: true, value: str };
    }
    default:
      return { ok: true, value: str };
  }
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

export const ALLOWED_TASK_STATUSES = [
  'New',
  'Documents Pending',
  'In Progress',
  'Under Review',
  'Completed',
] as const;

export const ALLOWED_PAYMENT_STATUSES = ['unpaid', 'paid'] as const;

export const ALLOWED_SERVICES = [
  'GST Registration',
  'GST Return Filing',
  'Income Tax Return (ITR)',
  'Company Incorporation',
  'TDS Compliance',
  'Bookkeeping & Accounting',
  'Audit & Advisory',
  'Other Tax Service',
] as const;
