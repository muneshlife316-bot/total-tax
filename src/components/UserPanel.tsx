import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Mail, MessageSquare, Phone, ShieldCheck } from 'lucide-react';
import type {
  CustomFieldDefinition,
  EnquiryReceipt,
  PublicCompanySettings,
} from '../../types.ts';
import { SERVICE_OPTIONS } from '../../types.ts';
import { apiRequest, ApiError } from '../lib/api.ts';
import { isValidPhoneNumber } from '../lib/whatsapp.ts';

interface UserPanelProps {
  settings: PublicCompanySettings;
  onEnquirySubmitted: (receipt: EnquiryReceipt) => void;
}

const CORE_SERVICES = [
  {
    index: '01',
    title: 'GST Registration & Filing',
    description: 'New registrations, monthly/quarterly returns, reconciliations, and notice replies.',
  },
  {
    index: '02',
    title: 'Income Tax Return (ITR)',
    description: 'Salaried, business, professional, and capital-gains filings with accurate computation.',
  },
  {
    index: '03',
    title: 'Company Incorporation & MCA',
    description: 'Private Limited, LLP, and proprietorship setup alongside annual statutory filings.',
  },
  {
    index: '04',
    title: 'Accounting & TDS Compliance',
    description: 'Structured bookkeeping, TDS deduction filings, and advisory for growing businesses.',
  },
];

export function UserPanel({ settings, onEnquirySubmitted }: UserPanelProps) {
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [panLast4, setPanLast4] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [serviceType, setServiceType] = useState<string>(SERVICE_OPTIONS[0]);
  const [message, setMessage] = useState('');

  // Dynamically loaded active custom fields from Super Admin Settings
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    apiRequest<{ fields: CustomFieldDefinition[] }>('/api/public/custom-fields')
      .then((res) => {
        if (!active) return;
        setCustomFields(Array.isArray(res.fields) ? res.fields : []);
      })
      .catch(() => {
        if (active) setCustomFields([]);
      });
    return () => {
      active = false;
    };
  }, []);

  function updateCustomValue(fieldId: number, value: string) {
    const key = String(fieldId);
    setCustomValues((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[`custom_${key}`]) return prev;
      const next = { ...prev };
      delete next[`custom_${key}`];
      return next;
    });
  }

  function handlePanChange(value: string) {
    setPanLast4(value);
    setFieldErrors((prev) => {
      if (!prev.panLast4) return prev;
      const next = { ...prev };
      delete next.panLast4;
      return next;
    });
  }

  function validateForm(): boolean {
    const nextErrors: Record<string, string> = {};
    if (customerName.trim().length < 2) {
      nextErrors.customerName = 'Please enter your full name.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customerEmail.trim())) {
      nextErrors.customerEmail = 'Please enter a valid email address.';
    }
    if (!isValidPhoneNumber(customerPhone)) {
      nextErrors.customerPhone = 'Enter a valid 10–15 digit phone number.';
    }
    if (!whatsappNumber.trim()) {
      nextErrors.whatsappNumber = 'WhatsApp number is required for document submission.';
    } else if (!isValidPhoneNumber(whatsappNumber)) {
      nextErrors.whatsappNumber = 'Enter a valid WhatsApp number (e.g., 9876543210 or +91 9876543210).';
    }
    if (!panLast4) {
      nextErrors.panLast4 = 'PAN Card Last 4 Digits is required.';
    } else if (!/^\d{4}$/.test(panLast4)) {
      nextErrors.panLast4 = 'Enter exactly 4 numeric digits only (no letters, spaces, or symbols).';
    }

    for (const field of customFields) {
      const key = String(field.id);
      const val = (customValues[key] || '').trim();
      if (!val) {
        if (field.is_required) {
          nextErrors[`custom_${key}`] = `${field.label} is required.`;
        }
        continue;
      }
      if (field.field_type === 'number' && !/^-?\d+(\.\d+)?$/.test(val)) {
        nextErrors[`custom_${key}`] = `Enter a valid number for ${field.label}.`;
      } else if (
        field.field_type === 'email' &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val)
      ) {
        nextErrors[`custom_${key}`] = `Enter a valid email address for ${field.label}.`;
      } else if (field.field_type === 'dropdown' && !field.dropdown_options.includes(val)) {
        nextErrors[`custom_${key}`] = `Please choose a valid option for ${field.label}.`;
      }
    }

    if (message.trim().length < 5) {
      nextErrors.message = 'Please share a brief note about your requirement.';
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validateForm()) return;

    setSubmitting(true);
    try {
      const receipt = await apiRequest<EnquiryReceipt>('/api/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: customerName.trim(),
          customer_email: customerEmail.trim(),
          customer_phone: customerPhone.trim(),
          whatsapp_number: whatsappNumber.trim(),
          pan_last4: panLast4,
          business_name: businessName.trim(),
          service_type: serviceType,
          message: message.trim(),
          custom_fields: customValues,
        }),
      });
      onEnquirySubmitted(receipt);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to submit your enquiry right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleCopyPhoneToWhatsApp() {
    if (customerPhone.trim()) {
      setWhatsappNumber(customerPhone.trim());
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next.whatsappNumber;
        return next;
      });
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Header with dynamically loaded Company Name and Company Email */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            {settings.company_name}
          </a>

          <nav className="flex items-center gap-4 sm:gap-6 text-sm font-medium text-slate-600">
            <a
              href="#services"
              className="hidden sm:inline hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Services
            </a>
            <a
              href="#enquiry"
              className="hidden sm:inline hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Enquiry Form
            </a>
            <a
              href={`mailto:${settings.company_email}`}
              className="inline-flex items-center gap-1.5 text-slate-700 hover:text-teal-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Mail className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span className="truncate max-w-[180px] sm:max-w-none">{settings.company_email}</span>
            </a>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Left Column */}
          <div className="lg:col-span-5 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-teal-700 tracking-wide">
                {settings.company_name} · Client Enquiry Portal
              </p>
              <h1
                className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]"
                style={{ textWrap: 'balance' }}
              >
                Clear, dependable tax filing and compliance support.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-prose">
                Submit your requirement with the WhatsApp number you will use to share documents.
                After submission, you will be directed straight to our document handoff page.
              </p>
            </div>

            <div className="pt-6 border-t border-slate-200 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">How it works</h2>
              <ol className="space-y-3 text-sm text-slate-600">
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700 pt-0.5 tabular-nums">
                    01
                  </span>
                  <span>Fill in your contact details, WhatsApp number, and required tax service.</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700 pt-0.5 tabular-nums">
                    02
                  </span>
                  <span>
                    Proceed to the document submission page and send your papers securely on WhatsApp.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-teal-700 pt-0.5 tabular-nums">
                    03
                  </span>
                  <span>Our team reviews your file, assigns a specialist, and completes your filing.</span>
                </li>
              </ol>
            </div>

            <div className="pt-6 border-t border-slate-200 space-y-2.5 text-sm text-slate-600">
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <a
                  href={`mailto:${settings.company_email}`}
                  className="hover:text-teal-700 transition-colors break-all"
                >
                  {settings.company_email}
                </a>
              </div>
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">{settings.company_phone}</span>
              </div>
              <div className="flex items-center gap-2.5 pt-1 text-xs text-slate-500">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                <span>Documents are submitted directly by you via WhatsApp.</span>
              </div>
            </div>
          </div>

          {/* Right Column: Primary Enquiry Form */}
          <section
            id="enquiry"
            aria-labelledby="enquiry-heading"
            className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8"
          >
            <div className="mb-6 pb-4 border-b border-slate-100">
              <h2 id="enquiry-heading" className="text-xl font-semibold text-slate-900">
                Submit a Service Enquiry
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                All fields marked with * are required so our team can contact you accurately.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-5 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="customer_name"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="customer_name"
                    name="customer_name"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g., Rajesh Sharma"
                    className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                  />
                  {fieldErrors.customerName && (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.customerName}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="customer_email"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Email Address <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="customer_email"
                    name="customer_email"
                    type="email"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                  />
                  {fieldErrors.customerEmail && (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.customerEmail}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="customer_phone"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Phone Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="customer_phone"
                    name="customer_phone"
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g., 9876543210"
                    className="w-full h-11 px-3.5 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:font-sans placeholder:text-slate-400 focus:border-teal-700"
                  />
                  {fieldErrors.customerPhone && (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.customerPhone}</p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label
                      htmlFor="whatsapp_number"
                      className="block text-sm font-medium text-slate-800"
                    >
                      WhatsApp Number <span className="text-red-600">*</span>
                    </label>
                    {customerPhone.trim().length >= 10 && whatsappNumber !== customerPhone && (
                      <button
                        type="button"
                        onClick={handleCopyPhoneToWhatsApp}
                        className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
                      >
                        Same as phone
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="whatsapp_number"
                      name="whatsapp_number"
                      type="tel"
                      required
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                      placeholder="e.g., 9876543210"
                      className="w-full h-11 pl-3.5 pr-9 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:font-sans placeholder:text-slate-400 focus:border-teal-700"
                    />
                    <MessageSquare
                      className="w-4 h-4 text-emerald-700 absolute right-3 top-3.5 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Number from which you will send your documents.
                  </p>
                  {fieldErrors.whatsappNumber && (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.whatsappNumber}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="pan_last4"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    PAN Card Last 4 Digits <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pan_last4"
                    name="pan_last4"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    required
                    value={panLast4}
                    onChange={(e) => handlePanChange(e.target.value)}
                    placeholder="e.g., 1234"
                    className="w-full h-11 px-3.5 text-sm font-mono tabular-nums tracking-widest text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 focus:border-teal-700"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Enter only the last 4 numeric digits (do not enter your full PAN).
                  </p>
                  {fieldErrors.panLast4 && (
                    <p className="mt-1 text-xs text-red-700">{fieldErrors.panLast4}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="service_type"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Service Required <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="service_type"
                    name="service_type"
                    value={serviceType}
                    onChange={(e) => setServiceType(e.target.value)}
                    className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    {SERVICE_OPTIONS.map((service) => (
                      <option key={service} value={service}>
                        {service}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="business_name"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Business Name <span className="text-xs font-normal text-slate-500">(optional)</span>
                </label>
                <input
                  id="business_name"
                  name="business_name"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Company or firm name"
                  className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                />
              </div>

              {/* Dynamic Custom Fields configured by Super Admin */}
              {customFields.length > 0 && (
                <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {customFields.map((field) => {
                    const key = String(field.id);
                    const inputId = `custom_field_${field.id}`;
                    const value = customValues[key] || '';
                    const errorMsg = fieldErrors[`custom_${key}`];

                    return (
                      <div key={field.id}>
                        <label
                          htmlFor={inputId}
                          className="block text-sm font-medium text-slate-800 mb-1.5"
                        >
                          {field.label}{' '}
                          {field.is_required ? (
                            <span className="text-red-600">*</span>
                          ) : (
                            <span className="text-xs font-normal text-slate-500">(optional)</span>
                          )}
                        </label>

                        {field.field_type === 'dropdown' ? (
                          <select
                            id={inputId}
                            required={field.is_required}
                            value={value}
                            onChange={(e) => updateCustomValue(field.id, e.target.value)}
                            className="w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                          >
                            <option value="">
                              {field.placeholder || `Select ${field.label}`}
                            </option>
                            {field.dropdown_options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={inputId}
                            type={field.field_type}
                            required={field.is_required}
                            value={value}
                            onChange={(e) => updateCustomValue(field.id, e.target.value)}
                            placeholder={field.placeholder || ''}
                            step={field.field_type === 'number' ? 'any' : undefined}
                            className={`w-full h-11 px-3.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700 ${
                              field.field_type === 'number' || field.field_type === 'date'
                                ? 'font-mono tabular-nums'
                                : ''
                            }`}
                          />
                        )}
                        {errorMsg && <p className="mt-1 text-xs text-red-700">{errorMsg}</p>}
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <label
                  htmlFor="message"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Project Details / Message <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="message"
                  name="message"
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Briefly describe your filing period, business type, or any specific assistance needed."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700 resize-y"
                />
                {fieldErrors.message && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.message}</p>
                )}
              </div>

              <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                  <span>Next step: Send your documents on WhatsApp.</span>
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 px-6 h-11 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{submitting ? 'Submitting...' : 'Submit Enquiry'}</span>
                  {!submitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                </button>
              </div>
            </form>
          </section>
        </div>

        {/* Clean Services Row */}
        <section id="services" className="mt-16 pt-10 border-t border-slate-200">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-slate-900">Advisory & Filing Services</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {CORE_SERVICES.map((svc) => (
              <div key={svc.index} className="pt-4 border-t border-slate-200 space-y-2">
                <span className="font-mono text-xs text-slate-400 tabular-nums">{svc.index}</span>
                <h3 className="text-sm font-semibold text-slate-900">{svc.title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed">{svc.description}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            © {new Date().getFullYear()} {settings.company_name}. All rights reserved.
          </span>
          <div className="flex items-center gap-4">
            <a href={`mailto:${settings.company_email}`} className="hover:text-slate-900">
              {settings.company_email}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
