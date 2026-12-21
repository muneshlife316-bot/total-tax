    import { ArrowLeft, CheckCircle2, MessageCircle } from 'lucide-react';
    import type { EnquiryReceipt, PublicCompanySettings } from '../../types.ts';
    import {
      buildDocumentSubmissionUrl,
      formatWhatsAppDisplay,
      normalizeWhatsAppForUrl,
    } from '../lib/whatsapp.ts';

    interface DocumentSubmissionPageProps {
      settings: PublicCompanySettings;
      receipt: EnquiryReceipt | null;
      onBackHome: () => void;
    }

    export function DocumentSubmissionPage({
      settings,
      receipt,
      onBackHome,
    }: DocumentSubmissionPageProps) {
      const companyWhatsappSource = settings.whatsapp_digits || settings.whatsapp_number;
      const displayCompanyWhatsapp = formatWhatsAppDisplay(settings.whatsapp_number);

      const whatsappUrl = receipt
        ? buildDocumentSubmissionUrl({
            companyWhatsapp: companyWhatsappSource,
            companyName: settings.company_name,
            customerName: receipt.customer_name,
            refCode: receipt.ref_code,
            serviceType: receipt.service_type,
            customerWhatsapp: receipt.whatsapp_number,
          })
        : `https://wa.me/${normalizeWhatsAppForUrl(companyWhatsappSource)}?text=${encodeURIComponent(
            `Hello ${settings.company_name}, I would like to submit my required documents.`
          )}`;

      return (
        <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
          <header className="bg-white border-b border-slate-200">
            <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  onBackHome();
                }}
                className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
              >
                {settings.company_name}
              </a>
              <span className="text-xs text-slate-500 hidden sm:inline truncate">
                {settings.company_email}
              </span>
            </div>
          </header>

          <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
            <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 sm:p-10 space-y-6">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2 text-sm font-medium text-emerald-700">
                  <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
                  <span>Enquiry Submitted</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Thank you{receipt ? `, ${receipt.customer_name}` : ''}.
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Your enquiry has been received by <strong>{settings.company_name}</strong>. To begin
                  processing your file, please send your required documents manually on WhatsApp using
                  the button below.
                </p>
              </div>

              {receipt && (
                <dl className="py-4 border-y border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-y-3 gap-x-6 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">Reference ID</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {receipt.ref_code}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Service</dt>
                    <dd className="mt-0.5 font-medium text-slate-900">{receipt.service_type}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-slate-500">Your WhatsApp Number</dt>
                    <dd className="mt-0.5 font-mono text-slate-900 tabular-nums">
                      {formatWhatsAppDisplay(receipt.whatsapp_number)}
                    </dd>
                  </div>
                </dl>
              )}

              <div className="space-y-3 text-sm text-slate-600">
                <p className="font-medium text-slate-800">Please follow these steps:</p>
                <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                  <li>Click the button below to open our official WhatsApp chat.</li>
                  <li>Review the prefilled enquiry message identifying your submission.</li>
                  <li>Attach your required documents (PAN, Aadhaar, GST/bank statements, etc.) and send them.</li>
                </ol>
              </div>

              <div className="pt-2 space-y-3">
                <div className="text-center text-xs text-slate-500">
                  Official WhatsApp Document Submission Number:{' '}
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {displayCompanyWhatsapp}
                  </span>
                </div>

                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2.5 px-6 h-12 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                >
                  <MessageCircle className="w-5 h-5" aria-hidden="true" />
                  <span>SEND DOCUMENTS ON WHATSAPP</span>
                </a>

                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    onClick={onBackHome}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Submit another enquiry</span>
                  </button>
                </div>
              </div>
            </div>
          </main>
        </div>
      );
    }
