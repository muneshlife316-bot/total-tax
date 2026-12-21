  import React, { useEffect, useState } from 'react';
  import {
    Building2,
    CreditCard,
    FileText,
    List,
    Mail,
    MessageSquare,
    Pencil,
    Phone,
    Send,
    ShieldCheck,
    User,
  } from 'lucide-react';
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

  const INPUT_CLASS =
    'w-full px-4 py-3 text-[0.95rem] text-[#0b2a41] bg-[#fafcff] border border-[#dbe0e9] rounded-[18px] placeholder:text-slate-400 outline-none transition focus:border-[#2f6d94] focus:ring-4 focus:ring-[#2f6d94]/15';

  const LABEL_CLASS =
    'flex items-center gap-1.5 text-[0.92rem] font-medium text-[#1e3a5a] mb-1.5';

  export function UserPanel({ settings, onEnquirySubmitted }: UserPanelProps) {
    const [customerName, setCustomerName] = useState('');
    const [customerEmail, setCustomerEmail] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [whatsappNumber, setWhatsappNumber] = useState('');
    const [panLast4, setPanLast4] = useState('');
    const [businessName, setBusinessName] = useState('');
    const [serviceType, setServiceType] = useState<string>('');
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

    function clearFieldError(key: string) {
      setFieldErrors((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }

    function updateCustomValue(fieldId: number, value: string) {
      const key = String(fieldId);
      setCustomValues((prev) => ({ ...prev, [key]: value }));
      clearFieldError(`custom_${key}`);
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
        nextErrors.customerPhone = 'Enter a valid 10–15 digit mobile number.';
      }
      if (!whatsappNumber.trim()) {
        nextErrors.whatsappNumber = 'WhatsApp number is required for document submission.';
      } else if (!isValidPhoneNumber(whatsappNumber)) {
        nextErrors.whatsappNumber =
          'Enter a valid WhatsApp number (e.g., 9876543210 or +91 9876543210).';
      }
      if (!serviceType) {
        nextErrors.serviceType = 'Please select an option.';
      }
      if (!panLast4) {
        nextErrors.panLast4 = 'PAN Card Last 4 Digits is required.';
      } else if (!/^\d{4}$/.test(panLast4)) {
        nextErrors.panLast4 =
          'Enter exactly 4 numeric digits only (no letters, spaces, or symbols).';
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
        nextErrors.message = 'Please share a brief note about your requirement (at least 5 characters).';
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
          setError('Unable to submit your request right now. Please try again.');
        }
      } finally {
        setSubmitting(false);
      }
    }

    function handleCopyPhoneToWhatsApp() {
      if (customerPhone.trim()) {
        setWhatsappNumber(customerPhone.trim());
        clearFieldError('whatsappNumber');
      }
    }

    const telHref = `tel:${settings.company_phone.replace(/[^\d+]/g, '')}`;

    return (
      <div className="min-h-screen bg-gradient-to-br from-[#f6f9fc] to-[#eef2f7] flex items-center justify-center p-4 sm:p-6">
        <main className="w-full max-w-[780px] bg-white rounded-[1.75rem] sm:rounded-[2.5rem] px-5 py-7 sm:px-11 sm:py-10 shadow-[0_20px_40px_-12px_rgba(0,20,30,0.22)] border border-white/60">
          {/* Header with dynamically loaded company name and contact badge */}
          <header className="flex flex-wrap items-center justify-between gap-4 mb-7 pb-5 border-b-2 border-[#e9edf4]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-[#dce7f5] text-[#1a3b5d] shrink-0">
                <FileText className="w-5 h-5" aria-hidden="true" />
              </span>
              <h1 className="text-[1.45rem] sm:text-[1.65rem] font-semibold tracking-tight text-[#0b2a41] truncate">
                {settings.company_name}
              </h1>
            </div>

            <div className="bg-[#f0f5fb] px-4 py-2 rounded-full text-xs sm:text-sm text-[#1f4b6e] flex flex-wrap items-center gap-x-4 gap-y-1">
              {settings.company_phone && (
                <a
                  href={telHref}
                  className="inline-flex items-center gap-1.5 font-medium text-[#1a4b6e] hover:underline whitespace-nowrap"
                >
                  <Phone className="w-3.5 h-3.5 text-[#3f7ca3]" aria-hidden="true" />
                  <span className="font-mono tabular-nums">{settings.company_phone}</span>
                </a>
              )}
              {settings.company_email && (
                <a
                  href={`mailto:${settings.company_email}`}
                  className="inline-flex items-center gap-1.5 font-medium text-[#1a4b6e] hover:underline break-all"
                >
                  <Mail className="w-3.5 h-3.5 text-[#3f7ca3]" aria-hidden="true" />
                  <span>{settings.company_email}</span>
                </a>
              )}
            </div>
          </header>

          {error && (
            <div
              role="alert"
              className="mb-6 px-4 py-3 text-sm font-medium text-[#7a241e] bg-[#ffeae8] border-l-4 border-[#b13e36] rounded-2xl"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
            <div>
              <label htmlFor="customer_name" className={LABEL_CLASS}>
                <User className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                <span>
                  Full name (as per PAN) <span className="text-red-600">*</span>
                </span>
              </label>
              <input
                id="customer_name"
                name="customer_name"
                type="text"
                required
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  clearFieldError('customerName');
                }}
                placeholder="e.g. Rajesh Kumar Sharma"
                className={INPUT_CLASS}
              />
              {fieldErrors.customerName && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.customerName}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="customer_phone" className={LABEL_CLASS}>
                  <Phone className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                  <span>
                    Mobile number <span className="text-red-600">*</span>
                  </span>
                </label>
                <input
                  id="customer_phone"
                  name="customer_phone"
                  type="tel"
                  required
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    clearFieldError('customerPhone');
                  }}
                  placeholder="10 digit mobile number"
                  className={`${INPUT_CLASS} font-mono tabular-nums placeholder:font-sans`}
                />
                {fieldErrors.customerPhone && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.customerPhone}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="whatsapp_number"
                    className="flex items-center gap-1.5 text-[0.92rem] font-medium text-[#1e3a5a]"
                  >
                    <MessageSquare className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                    <span>
                      WhatsApp number <span className="text-red-600">*</span>
                    </span>
                  </label>
                  {customerPhone.trim().length >= 10 && whatsappNumber !== customerPhone && (
                    <button
                      type="button"
                      onClick={handleCopyPhoneToWhatsApp}
                      className="text-xs font-medium text-[#2f6d94] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Same as mobile
                    </button>
                  )}
                </div>
                <input
                  id="whatsapp_number"
                  name="whatsapp_number"
                  type="tel"
                  required
                  value={whatsappNumber}
                  onChange={(e) => {
                    setWhatsappNumber(e.target.value);
                    clearFieldError('whatsappNumber');
                  }}
                  placeholder="WhatsApp number for documents"
                  className={`${INPUT_CLASS} font-mono tabular-nums placeholder:font-sans`}
                />
                {fieldErrors.whatsappNumber && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.whatsappNumber}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="customer_email" className={LABEL_CLASS}>
                  <Mail className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                  <span>
                    Email address <span className="text-red-600">*</span>
                  </span>
                </label>
                <input
                  id="customer_email"
                  name="customer_email"
                  type="email"
                  required
                  value={customerEmail}
                  onChange={(e) => {
                    setCustomerEmail(e.target.value);
                    clearFieldError('customerEmail');
                  }}
                  placeholder="you@example.com"
                  className={INPUT_CLASS}
                />
                {fieldErrors.customerEmail && (
                  <p className="mt-1 text-xs text-red-700">{fieldErrors.customerEmail}</p>
                )}
              </div>

              <div>
                <label htmlFor="business_name" className={LABEL_CLASS}>
                  <Building2 className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                  <span>
                    Business name <span className="text-xs font-normal text-slate-500">(optional)</span>
                  </span>
                </label>
                <input
                  id="business_name"
                  name="business_name"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Company or firm name"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label htmlFor="service_type" className={LABEL_CLASS}>
                <List className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                <span>
                  What do you want? <span className="text-red-600">*</span>
                </span>
              </label>
              <select
                id="service_type"
                name="service_type"
                required
                value={serviceType}
                onChange={(e) => {
                  setServiceType(e.target.value);
                  clearFieldError('serviceType');
                }}
                className={`${INPUT_CLASS} cursor-pointer`}
              >
                <option value="" disabled>
                  — select an option —
                </option>
                {SERVICE_OPTIONS.map((service) => (
                  <option key={service} value={service}>
                    {service}
                  </option>
                ))}
              </select>
              {fieldErrors.serviceType && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.serviceType}</p>
              )}
            </div>

            <div>
              <label htmlFor="message" className={LABEL_CLASS}>
                <Pencil className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                <span>
                  Requirements / notes <span className="text-red-600">*</span>
                </span>
              </label>
              <input
                id="message"
                name="message"
                type="text"
                required
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  clearFieldError('message');
                }}
                placeholder="e.g. FY 2024-25, urgent, etc."
                className={INPUT_CLASS}
              />
              {fieldErrors.message && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.message}</p>
              )}
            </div>

            {/* Dynamic Custom Fields configured by Super Admin */}
            {customFields.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {customFields.map((field) => {
                  const key = String(field.id);
                  const inputId = `custom_field_${field.id}`;
                  const value = customValues[key] || '';
                  const errorMsg = fieldErrors[`custom_${key}`];

                  return (
                    <div key={field.id}>
                      <label htmlFor={inputId} className={LABEL_CLASS}>
                        <span>
                          {field.label}{' '}
                          {field.is_required ? (
                            <span className="text-red-600">*</span>
                          ) : (
                            <span className="text-xs font-normal text-slate-500">(optional)</span>
                          )}
                        </span>
                      </label>

                      {field.field_type === 'dropdown' ? (
                        <select
                          id={inputId}
                          required={field.is_required}
                          value={value}
                          onChange={(e) => updateCustomValue(field.id, e.target.value)}
                          className={`${INPUT_CLASS} cursor-pointer`}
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
                          className={`${INPUT_CLASS} ${
                            field.field_type === 'number' || field.field_type === 'date'
                              ? 'font-mono tabular-nums placeholder:font-sans'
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
              <label htmlFor="pan_last4" className={LABEL_CLASS}>
                <CreditCard className="w-4 h-4 text-[#3f7ca3] shrink-0" aria-hidden="true" />
                <span>
                  PAN card (last 4 digits) <span className="text-red-600">*</span>
                </span>
              </label>
              <div className="flex items-center gap-3 bg-[#f2f7fd] border border-[#d6e2f0] rounded-full p-1 pl-4">
                <span className="text-sm font-medium text-[#1e3a5a] whitespace-nowrap select-none">
                  * PAN ▸
                </span>
                <input
                  id="pan_last4"
                  name="pan_last4"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  autoComplete="off"
                  required
                  value={panLast4}
                  onChange={(e) => {
                    setPanLast4(e.target.value);
                    clearFieldError('panLast4');
                  }}
                  placeholder="e.g. 1234"
                  className="flex-1 min-w-[120px] px-4 py-2.5 text-[0.95rem] font-mono tabular-nums tracking-widest text-[#0b2a41] bg-white rounded-full outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 focus:ring-4 focus:ring-[#2f6d94]/15"
                />
              </div>
              {fieldErrors.panLast4 && (
                <p className="mt-1 text-xs text-red-700">{fieldErrors.panLast4}</p>
              )}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2.5 px-10 py-3.5 text-[1.02rem] font-semibold text-white bg-[#124263] hover:bg-[#0f3857] rounded-full shadow-[0_8px_18px_-6px_rgba(18,66,99,0.35)] transition hover:-translate-y-0.5 disabled:opacity-60 disabled:hover:translate-y-0 cursor-pointer"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? 'Submitting...' : 'Submit'}</span>
              </button>
            </div>
          </form>

          <footer className="mt-8 pt-5 border-t border-[#e2eaf3] text-center text-xs text-[#7089a3] flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Your information is safe with {settings.company_name}</span>
          </footer>
        </main>
      </div>
    );
  }
