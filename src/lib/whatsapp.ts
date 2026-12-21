/**
 * Normalizes a phone/WhatsApp number for wa.me links.
 * Removes spaces, brackets, dashes, and '+' signs, and prefixes 91 for 10-digit Indian numbers.
 */
export function normalizeWhatsAppForUrl(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function isValidPhoneNumber(raw: string): boolean {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

export function formatWhatsAppDisplay(raw: string): string {
  const cleaned = (raw || '').trim();
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return cleaned;
}

export function buildDocumentSubmissionUrl(params: {
  companyWhatsapp: string;
  companyName: string;
  customerName: string;
  refCode: string;
  serviceType: string;
  customerWhatsapp: string;
}): string {
  const destination = normalizeWhatsAppForUrl(params.companyWhatsapp);
  if (!destination) return '';

  const lines = [
    `Hello ${params.companyName},`,
    '',
    `I have submitted an enquiry and would like to send my required documents.`,
    `Name: ${params.customerName}`,
    `Reference ID: ${params.refCode}`,
    `Service: ${params.serviceType}`,
    `My WhatsApp Number: ${params.customerWhatsapp}`,
    '',
    `Please find my documents attached below.`,
  ];

  const encodedText = encodeURIComponent(lines.join('\n'));
  return `https://wa.me/${destination}?text=${encodedText}`;
}

export function buildCustomerChatUrl(customerWhatsapp: string, refCode: string, companyName: string): string {
  const destination = normalizeWhatsAppForUrl(customerWhatsapp);
  if (!destination) return '';
  const text = encodeURIComponent(
    `Hello, this is ${companyName} regarding your enquiry (${refCode}).`
  );
  return `https://wa.me/${destination}?text=${text}`;
}

export function formatCurrencyINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}
