import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, KeyRound, Save, Users } from 'lucide-react';
import type { AuthUser, EmployeeOption, PublicCompanySettings } from '../types.ts';
import { apiRequest, ApiError } from '../lib/api.ts';
import { isValidPhoneNumber } from '../lib/whatsapp.ts';

interface SettingsPageProps {
  onSettingsSaved: (company: PublicCompanySettings, updatedSuperAdmin?: AuthUser) => void;
}

interface EmployeeDraft {
  id: number;
  name: string;
  email: string;
  new_password: string;
}

interface SettingsApiResponse {
  company: PublicCompanySettings;
  employees: EmployeeOption[];
  super_admin: AuthUser;
}

export function SettingsPage({ onSettingsSaved }: SettingsPageProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Section A: Company Information
  const [companyName, setCompanyName] = useState('');
  const [companyPhone, setCompanyPhone] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [employeesCanRecordPayment, setEmployeesCanRecordPayment] = useState(true);

  // Section B: Employee Account Management
  const [employees, setEmployees] = useState<EmployeeDraft[]>([]);

  // Section C: Super Admin Account Management
  const [currentAdminEmail, setCurrentAdminEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFeedback(null);

    apiRequest<SettingsApiResponse>('/api/settings')
      .then((res) => {
        if (!active) return;
        setCompanyName(res.company.company_name);
        setCompanyPhone(res.company.company_phone);
        setCompanyEmail(res.company.company_email);
        setWhatsappNumber(res.company.whatsapp_number);
        setEmployeesCanRecordPayment(Boolean(res.company.employees_can_record_payment));
        setEmployees(
          res.employees.map((e) => ({
            id: e.id,
            name: e.name,
            email: e.email,
            new_password: '',
          }))
        );
        setCurrentAdminEmail(res.super_admin.email);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Unable to load settings.',
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function updateEmployeeDraft(id: number, patch: Partial<EmployeeDraft>) {
    setEmployees((prev) =>
      prev.map((emp) => (emp.id === id ? { ...emp, ...patch } : emp))
    );
  }

  async function handleSaveChanges(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    // Client-side validation mirroring server checks
    if (companyName.trim().length < 2) {
      setFeedback({ type: 'error', text: 'Company Name must be at least 2 characters.' });
      return;
    }
    if (!isValidPhoneNumber(companyPhone)) {
      setFeedback({ type: 'error', text: 'Please enter a valid Company Phone Number.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(companyEmail.trim())) {
      setFeedback({ type: 'error', text: 'Please enter a valid Company Email.' });
      return;
    }
    if (!isValidPhoneNumber(whatsappNumber)) {
      setFeedback({
        type: 'error',
        text: 'Please enter a valid WhatsApp Document Submission Number.',
      });
      return;
    }

    for (const emp of employees) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emp.email.trim())) {
        setFeedback({ type: 'error', text: `Invalid email address for ${emp.name}.` });
        return;
      }
      if (emp.new_password.length > 0 && emp.new_password.length < 8) {
        setFeedback({
          type: 'error',
          text: `New password for ${emp.email} must be at least 8 characters.`,
        });
        return;
      }
    }

    const wantsAdminUpdate = Boolean(
      currentPassword || newAdminEmail.trim() || newAdminPassword || confirmAdminPassword
    );
    if (wantsAdminUpdate) {
      if (!currentAdminEmail.trim() || !currentPassword) {
        setFeedback({
          type: 'error',
          text: 'Enter your current email and current password to change Super Admin credentials.',
        });
        return;
      }
      if (newAdminPassword || confirmAdminPassword) {
        if (newAdminPassword.length < 8) {
          setFeedback({
            type: 'error',
            text: 'New Super Admin password must be at least 8 characters.',
          });
          return;
        }
        if (newAdminPassword !== confirmAdminPassword) {
          setFeedback({
            type: 'error',
            text: 'New password and confirm password do not match.',
          });
          return;
        }
      }
    }

    setSaving(true);
    try {
      const payload = {
        company: {
          company_name: companyName.trim(),
          company_phone: companyPhone.trim(),
          company_email: companyEmail.trim(),
          whatsapp_number: whatsappNumber.trim(),
          employees_can_record_payment: employeesCanRecordPayment,
        },
        employees: employees.map((emp) => ({
          id: emp.id,
          name: emp.name.trim(),
          email: emp.email.trim(),
          new_password: emp.new_password,
        })),
        super_admin: wantsAdminUpdate
          ? {
              current_email: currentAdminEmail.trim(),
              current_password: currentPassword,
              new_email: newAdminEmail.trim(),
              new_password: newAdminPassword,
              confirm_new_password: confirmAdminPassword,
            }
          : undefined,
      };

      const res = await apiRequest<{
        message: string;
        company: PublicCompanySettings;
        employees: EmployeeOption[];
        super_admin: AuthUser;
      }>('/api/settings/save', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      setCompanyName(res.company.company_name);
      setCompanyPhone(res.company.company_phone);
      setCompanyEmail(res.company.company_email);
      setWhatsappNumber(res.company.whatsapp_number);
      setEmployeesCanRecordPayment(Boolean(res.company.employees_can_record_payment));
      setEmployees(
        res.employees.map((e) => ({
          id: e.id,
          name: e.name,
          email: e.email,
          new_password: '',
        }))
      );
      setCurrentAdminEmail(res.super_admin.email);
      setCurrentPassword('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setConfirmAdminPassword('');

      onSettingsSaved(res.company, res.super_admin);
      setFeedback({ type: 'success', text: res.message || 'Settings saved successfully.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-4xl py-16 text-center text-sm text-slate-500">
        Loading Super Admin settings...
      </div>
    );
  }

  return (
    <form onSubmit={handleSaveChanges} className="max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Super Admin-only configuration. Saved company branding updates automatically across the
          User Panel, Admin Panel, and WhatsApp document submission page.
        </p>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`px-4 py-3 text-sm rounded-lg border flex items-center gap-2 ${
            feedback.type === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {feedback.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Section A: Company Information */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">A. Company Information</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="company_name" className="block text-sm font-medium text-slate-800 mb-1.5">
              Company Name
            </label>
            <input
              id="company_name"
              type="text"
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
            />
            <p className="mt-1 text-xs text-slate-500">
              Updates header wordmark and “{companyName || 'Company'} Admin” heading.
            </p>
          </div>

          <div>
            <label htmlFor="company_phone" className="block text-sm font-medium text-slate-800 mb-1.5">
              Company Phone Number
            </label>
            <input
              id="company_phone"
              type="tel"
              required
              value={companyPhone}
              onChange={(e) => setCompanyPhone(e.target.value)}
              className="w-full h-11 px-3.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-teal-700"
            />
            <p className="mt-1 text-xs text-slate-500">
              Displayed in the Admin Panel header.
            </p>
          </div>

          <div>
            <label htmlFor="company_email" className="block text-sm font-medium text-slate-800 mb-1.5">
              Company Email
            </label>
            <input
              id="company_email"
              type="email"
              required
              value={companyEmail}
              onChange={(e) => setCompanyEmail(e.target.value)}
              className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
            />
            <p className="mt-1 text-xs text-slate-500">
              Displayed in the User Panel header.
            </p>
          </div>

          <div>
            <label htmlFor="company_whatsapp" className="block text-sm font-medium text-slate-800 mb-1.5">
              WhatsApp Document Submission Number
            </label>
            <input
              id="company_whatsapp"
              type="tel"
              required
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              className="w-full h-11 px-3.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-teal-700"
            />
            <p className="mt-1 text-xs text-slate-500">
              Destination for the document submission WhatsApp button.
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={employeesCanRecordPayment}
              onChange={(e) => setEmployeesCanRecordPayment(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-teal-700 rounded"
            />
            <span className="text-sm text-slate-700 leading-snug">
              <strong className="font-medium text-slate-900">
                Allow employees to record payments
              </strong>
              <span className="block text-xs text-slate-500 mt-0.5">
                When unchecked, only the Super Admin can mark completed projects as Paid or adjust amounts.
              </span>
            </span>
          </label>
        </div>
      </section>

      {/* Section B: Employee Account Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
          <Users className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">B. Employee Account Management</h2>
        </div>

        <p className="text-xs text-slate-500">
          Passwords are stored securely hashed and never shown in plain text. Leave “New Password”
          blank to keep an employee’s current password unchanged.
        </p>

        <div className="divide-y divide-slate-200">
          {employees.map((emp, idx) => (
            <div key={emp.id} className="py-4 first:pt-0 last:pb-0 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Label
                </label>
                <input
                  type="text"
                  value={emp.name}
                  onChange={(e) => updateEmployeeDraft(emp.id, { name: e.target.value })}
                  placeholder={`Employee ${idx + 1}`}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Login Email
                </label>
                <input
                  type="email"
                  required
                  value={emp.email}
                  onChange={(e) => updateEmployeeDraft(emp.id, { email: e.target.value })}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New Password <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={emp.new_password}
                  onChange={(e) => updateEmployeeDraft(emp.id, { new_password: e.target.value })}
                  placeholder="Leave blank to keep current"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section C: Super Admin Account Management */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">
            C. Super Admin Account Management
          </h2>
        </div>

        <p className="text-xs text-slate-500">
          Fill in these fields only if you want to change your Super Admin email or password. Your
          current session remains active after updating.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="sa_current_email" className="block text-sm font-medium text-slate-800 mb-1.5">
              Current Email
            </label>
            <input
              id="sa_current_email"
              type="email"
              autoComplete="username"
              value={currentAdminEmail}
              onChange={(e) => setCurrentAdminEmail(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
            />
          </div>
          <div>
            <label htmlFor="sa_current_password" className="block text-sm font-medium text-slate-800 mb-1.5">
              Current Password
            </label>
            <input
              id="sa_current_password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Required to change credentials"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="sa_new_email" className="block text-sm font-medium text-slate-800 mb-1.5">
              New Email <span className="text-xs font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="sa_new_email"
              type="email"
              value={newAdminEmail}
              onChange={(e) => setNewAdminEmail(e.target.value)}
              placeholder="Leave blank to keep current email"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
            />
          </div>
          <div>
            <label htmlFor="sa_new_password" className="block text-sm font-medium text-slate-800 mb-1.5">
              New Password <span className="text-xs font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="sa_new_password"
              type="password"
              autoComplete="new-password"
              value={newAdminPassword}
              onChange={(e) => setNewAdminPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
            />
          </div>
          <div>
            <label htmlFor="sa_confirm_password" className="block text-sm font-medium text-slate-800 mb-1.5">
              Confirm New Password
            </label>
            <input
              id="sa_confirm_password"
              type="password"
              autoComplete="new-password"
              value={confirmAdminPassword}
              onChange={(e) => setConfirmAdminPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
            />
          </div>
        </div>
      </section>

      {/* Section D: Save Changes */}
      <div className="flex items-center justify-end gap-3 pt-2 pb-8">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 h-11 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" aria-hidden="true" />
          <span>{saving ? 'Saving Changes...' : 'Save Changes'}</span>
        </button>
      </div>
    </form>
  );
}
