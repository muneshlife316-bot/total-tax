import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  CheckCircle2,
  KeyRound,
  ListPlus,
  Lock,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CustomFieldDefinition,
  CustomFieldType,
  EmployeeOption,
  PublicCompanySettings,
} from '../../types.ts';
import { CUSTOM_FIELD_TYPE_OPTIONS } from '../../types.ts';
import { apiRequest, ApiError } from '../lib/api.ts';
import { isValidPhoneNumber } from '../lib/whatsapp.ts';

interface SettingsPageProps {
  onSettingsSaved: (company: PublicCompanySettings, updatedSuperAdmin?: AuthUser) => void;
}

interface EmployeeDraft {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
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
  const [employeeBusyId, setEmployeeBusyId] = useState<number | null>(null);
  const [confirmDeleteEmpId, setConfirmDeleteEmpId] = useState<number | null>(null);

  // Add Employee Flow (secret code verification -> creation form)
  const [addEmpStage, setAddEmpStage] = useState<'closed' | 'verify' | 'form'>('closed');
  const [secretCodeInput, setSecretCodeInput] = useState('');
  const [verifyingSecret, setVerifyingSecret] = useState(false);
  const [verificationToken, setVerificationToken] = useState<string | null>(null);
  const [addEmpError, setAddEmpError] = useState<string | null>(null);
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpEmail, setNewEmpEmail] = useState('');
  const [newEmpPassword, setNewEmpPassword] = useState('');
  const [newEmpConfirm, setNewEmpConfirm] = useState('');
  const [creatingEmp, setCreatingEmp] = useState(false);

  // Section C: Super Admin Account Management
  const [currentAdminEmail, setCurrentAdminEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');

  // Section D: Custom User Fields
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [cfFeedback, setCfFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [cfSaving, setCfSaving] = useState(false);
  const [editingFieldId, setEditingFieldId] = useState<number | null>(null);
  const [confirmDeleteFieldId, setConfirmDeleteFieldId] = useState<number | null>(null);
  const [cfLabel, setCfLabel] = useState('');
  const [cfPlaceholder, setCfPlaceholder] = useState('');
  const [cfType, setCfType] = useState<CustomFieldType>('text');
  const [cfRequired, setCfRequired] = useState(false);
  const [cfActive, setCfActive] = useState(true);
  const [cfOptions, setCfOptions] = useState<string[]>(['']);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFeedback(null);

    Promise.all([
      apiRequest<SettingsApiResponse>('/api/settings'),
      apiRequest<{ fields: CustomFieldDefinition[] }>('/api/settings/custom-fields'),
    ])
      .then(([res, cfRes]) => {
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
            is_active: e.is_active !== false,
            new_password: '',
          }))
        );
        setCurrentAdminEmail(res.super_admin.email);
        setCustomFields(Array.isArray(cfRes.fields) ? cfRes.fields : []);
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
    setEmployees((prev) => prev.map((emp) => (emp.id === id ? { ...emp, ...patch } : emp)));
  }

  function resetAddEmployeeFlow() {
    setAddEmpStage('closed');
    setSecretCodeInput('');
    setVerificationToken(null);
    setAddEmpError(null);
    setNewEmpName('');
    setNewEmpEmail('');
    setNewEmpPassword('');
    setNewEmpConfirm('');
  }

  async function handleVerifySecret(e: React.FormEvent) {
    e.preventDefault();
    setAddEmpError(null);
    if (!secretCodeInput) {
      setAddEmpError('Please enter the secret code.');
      return;
    }

    setVerifyingSecret(true);
    try {
      const res = await apiRequest<{ verified: boolean; verification_token: string }>(
        '/api/settings/employees/verify-secret',
        {
          method: 'POST',
          body: JSON.stringify({ secret_code: secretCodeInput }),
        }
      );
      if (res.verified && res.verification_token) {
        setVerificationToken(res.verification_token);
        setSecretCodeInput('');
        setAddEmpStage('form');
      } else {
        setAddEmpError('Incorrect secret code.');
      }
    } catch (err) {
      setAddEmpError(err instanceof ApiError ? err.message : 'Verification failed.');
    } finally {
      setVerifyingSecret(false);
    }
  }

  async function handleCreateEmployee(e: React.FormEvent) {
    e.preventDefault();
    setAddEmpError(null);

    if (newEmpName.trim().length < 2) {
      setAddEmpError('Employee name must be at least 2 characters.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newEmpEmail.trim())) {
      setAddEmpError('Please enter a valid employee email address.');
      return;
    }
    if (newEmpPassword.length < 8) {
      setAddEmpError('Password must be at least 8 characters long.');
      return;
    }
    if (newEmpPassword !== newEmpConfirm) {
      setAddEmpError('Passwords do not match.');
      return;
    }

    setCreatingEmp(true);
    try {
      const res = await apiRequest<{ employee: EmployeeOption; message: string }>(
        '/api/settings/employees',
        {
          method: 'POST',
          body: JSON.stringify({
            verification_token: verificationToken,
            name: newEmpName.trim(),
            email: newEmpEmail.trim(),
            password: newEmpPassword,
            confirm_password: newEmpConfirm,
          }),
        }
      );
      setEmployees((prev) => [
        ...prev,
        {
          id: res.employee.id,
          name: res.employee.name,
          email: res.employee.email,
          is_active: res.employee.is_active !== false,
          new_password: '',
        },
      ]);
      setFeedback({ type: 'success', text: res.message || 'Employee account created.' });
      resetAddEmployeeFlow();
      onSettingsSaved({
        company_name: companyName,
        company_phone: companyPhone,
        company_email: companyEmail,
        whatsapp_number: whatsappNumber,
        whatsapp_digits: whatsappNumber.replace(/\D/g, ''),
        employees_can_record_payment: employeesCanRecordPayment,
      });
    } catch (err) {
      setAddEmpError(err instanceof ApiError ? err.message : 'Unable to create employee.');
    } finally {
      setCreatingEmp(false);
    }
  }

  async function handleToggleEmployeeActive(emp: EmployeeDraft) {
    setEmployeeBusyId(emp.id);
    setFeedback(null);
    try {
      const nextActive = !emp.is_active;
      const res = await apiRequest<{ employee: EmployeeOption }>(
        `/api/settings/employees/${emp.id}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_active: nextActive }),
        }
      );
      updateEmployeeDraft(emp.id, { is_active: Boolean(res.employee.is_active) });
      setFeedback({
        type: 'success',
        text: `${emp.name} is now ${nextActive ? 'active' : 'deactivated'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update employee status.',
      });
    } finally {
      setEmployeeBusyId(null);
    }
  }

  async function handleDeleteEmployee(emp: EmployeeDraft) {
    setEmployeeBusyId(emp.id);
    setFeedback(null);
    try {
      await apiRequest(`/api/settings/employees/${emp.id}`, { method: 'DELETE' });
      setEmployees((prev) => prev.filter((item) => item.id !== emp.id));
      setConfirmDeleteEmpId(null);
      setFeedback({ type: 'success', text: `Deleted employee account ${emp.email}.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not delete employee account.',
      });
    } finally {
      setEmployeeBusyId(null);
    }
  }

  async function handleSaveChanges(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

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
          is_active: e.is_active !== false,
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

  // ---------- Custom User Fields Handlers ----------

  function resetCustomFieldForm() {
    setEditingFieldId(null);
    setCfLabel('');
    setCfPlaceholder('');
    setCfType('text');
    setCfRequired(false);
    setCfActive(true);
    setCfOptions(['']);
  }

  function startEditCustomField(field: CustomFieldDefinition) {
    setCfFeedback(null);
    setEditingFieldId(field.id);
    setCfLabel(field.label);
    setCfPlaceholder(field.placeholder || '');
    setCfType(field.field_type);
    setCfRequired(Boolean(field.is_required));
    setCfActive(field.is_active !== false);
    setCfOptions(
      field.field_type === 'dropdown' && field.dropdown_options.length > 0
        ? [...field.dropdown_options]
        : ['']
    );
  }

  async function handleSaveCustomField(e: React.FormEvent) {
    e.preventDefault();
    setCfFeedback(null);

    if (cfLabel.trim().length < 2) {
      setCfFeedback({ type: 'error', text: 'Field name must be at least 2 characters.' });
      return;
    }

    const cleanedOptions =
      cfType === 'dropdown' ? cfOptions.map((o) => o.trim()).filter(Boolean) : [];
    if (cfType === 'dropdown' && cleanedOptions.length === 0) {
      setCfFeedback({
        type: 'error',
        text: 'Add at least one option for a Dropdown field.',
      });
      return;
    }

    setCfSaving(true);
    try {
      const payload = {
        label: cfLabel.trim(),
        placeholder: cfPlaceholder.trim(),
        field_type: cfType,
        is_required: cfRequired,
        is_active: cfActive,
        dropdown_options: cleanedOptions,
      };

      if (editingFieldId) {
        const res = await apiRequest<{ field: CustomFieldDefinition }>(
          `/api/settings/custom-fields/${editingFieldId}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        );
        setCustomFields((prev) =>
          prev.map((f) => (f.id === editingFieldId ? res.field : f))
        );
        setCfFeedback({ type: 'success', text: `Updated field "${res.field.label}".` });
      } else {
        const res = await apiRequest<{ field: CustomFieldDefinition }>(
          '/api/settings/custom-fields',
          { method: 'POST', body: JSON.stringify(payload) }
        );
        setCustomFields((prev) => [...prev, res.field]);
        setCfFeedback({
          type: 'success',
          text: `Added field "${res.field.label}". It now appears in the user enquiry form.`,
        });
      }
      resetCustomFieldForm();
    } catch (err) {
      setCfFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save custom field.',
      });
    } finally {
      setCfSaving(false);
    }
  }

  async function handleReorderField(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= customFields.length) return;
    const reordered = [...customFields];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);
    setCustomFields(reordered);

    try {
      const res = await apiRequest<{ fields: CustomFieldDefinition[] }>(
        '/api/settings/custom-fields/reorder',
        {
          method: 'PUT',
          body: JSON.stringify({ field_ids: reordered.map((f) => f.id) }),
        }
      );
      setCustomFields(res.fields);
    } catch (err) {
      setCfFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not reorder custom fields.',
      });
    }
  }

  async function handleDeleteCustomField(field: CustomFieldDefinition) {
    setCfFeedback(null);
    try {
      await apiRequest(`/api/settings/custom-fields/${field.id}`, { method: 'DELETE' });
      setCustomFields((prev) => prev.filter((f) => f.id !== field.id));
      if (editingFieldId === field.id) resetCustomFieldForm();
      setConfirmDeleteFieldId(null);
      setCfFeedback({
        type: 'success',
        text: `Deleted "${field.label}". Previously submitted project values remain preserved.`,
      });
    } catch (err) {
      setCfFeedback({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not delete custom field.',
      });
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
    <div className="max-w-4xl space-y-8 pb-8">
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
          {feedback.type === 'success' && (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <form onSubmit={handleSaveChanges} className="space-y-8">
        {/* Section A: Company Information */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">A. Company Information</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="company_name"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <label
                htmlFor="company_phone"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <p className="mt-1 text-xs text-slate-500">Displayed in the Admin Panel header.</p>
            </div>

            <div>
              <label
                htmlFor="company_email"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <p className="mt-1 text-xs text-slate-500">Displayed in the User Panel header.</p>
            </div>

            <div>
              <label
                htmlFor="company_whatsapp"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
                  When unchecked, only the Super Admin can mark completed projects as Paid or adjust
                  amounts.
                </span>
              </span>
            </label>
          </div>
        </section>

        {/* Section B: Employee Account Management */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="pb-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-teal-700" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">
                B. Employee Account Management
              </h2>
            </div>

            <button
              type="button"
              onClick={() => {
                setAddEmpError(null);
                setAddEmpStage('verify');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ADD EMPLOYEE</span>
            </button>
          </div>

          <p className="text-xs text-slate-500">
            Passwords are stored securely hashed and never shown in plain text. Leave “New Password”
            blank to keep an employee’s current password unchanged.
          </p>

          <div className="divide-y divide-slate-200">
            {employees.map((emp, idx) => (
              <div key={emp.id} className="py-4 first:pt-0 last:pb-0 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
                      onChange={(e) =>
                        updateEmployeeDraft(emp.id, { new_password: e.target.value })
                      }
                      placeholder="Leave blank to keep current"
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span
                    className={`font-medium ${
                      emp.is_active ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {emp.is_active ? 'Active account' : 'Deactivated (cannot sign in)'}
                  </span>

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={employeeBusyId === emp.id}
                      onClick={() => handleToggleEmployeeActive(emp)}
                      className="text-xs font-medium text-slate-700 hover:text-teal-700 disabled:opacity-50 cursor-pointer"
                    >
                      {emp.is_active ? 'Deactivate' : 'Activate'}
                    </button>

                    {confirmDeleteEmpId === emp.id ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-red-700 font-medium">Delete account?</span>
                        <button
                          type="button"
                          disabled={employeeBusyId === emp.id}
                          onClick={() => handleDeleteEmployee(emp)}
                          className="px-2 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteEmpId(null)}
                          className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={employeeBusyId === emp.id}
                        onClick={() => setConfirmDeleteEmpId(emp.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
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
              <label
                htmlFor="sa_current_email"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <label
                htmlFor="sa_current_password"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <label
                htmlFor="sa_new_email"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <label
                htmlFor="sa_new_password"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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
              <label
                htmlFor="sa_confirm_password"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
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

        {/* Save Changes for Sections A, B (existing employee edits), and C */}
        <div className="flex items-center justify-end gap-3 pt-1">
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

      {/* Section D: Super Admin Custom User Fields */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="pb-3 border-b border-slate-100 flex items-center gap-2">
          <ListPlus className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">D. Custom User Fields</h2>
        </div>

        <p className="text-xs text-slate-500">
          Add or manage dynamic fields that automatically appear in the public user enquiry form.
          Deleting a field keeps previously submitted values intact on existing project records.
        </p>

        {cfFeedback && (
          <div
            role={cfFeedback.type === 'error' ? 'alert' : 'status'}
            className={`px-4 py-2.5 text-sm rounded-lg border ${
              cfFeedback.type === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {cfFeedback.text}
          </div>
        )}

        {/* Existing custom fields list */}
        {customFields.length > 0 ? (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {customFields.map((field, index) => (
              <div
                key={field.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{field.label}</span>
                    <span className="text-xs text-slate-500">
                      {field.field_type} · {field.is_required ? 'Required' : 'Optional'}
                      {field.is_active === false ? ' · Hidden' : ''}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {field.placeholder ? `Example: ${field.placeholder}` : 'No placeholder set'}
                    {field.field_type === 'dropdown' && field.dropdown_options.length > 0
                      ? ` · Options: ${field.dropdown_options.join(', ')}`
                      : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => handleReorderField(index, -1)}
                    aria-label={`Move ${field.label} up`}
                    className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={index === customFields.length - 1}
                    onClick={() => handleReorderField(index, 1)}
                    aria-label={`Move ${field.label} down`}
                    className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditCustomField(field)}
                    className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                  {confirmDeleteFieldId === field.id ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomField(field)}
                        className="px-2.5 h-8 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFieldId(null)}
                        className="px-2 h-8 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFieldId(field.id)}
                      className="inline-flex items-center gap-1 px-2 h-8 text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            No custom fields added yet. Use the form below to add fields such as Father&apos;s Name
            or GST Number.
          </p>
        )}

        {/* Add / Edit Custom Field Form */}
        <form onSubmit={handleSaveCustomField} className="pt-4 border-t border-slate-100 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {editingFieldId ? 'Edit Custom Field' : 'Add New Custom Field'}
            </h3>
            {editingFieldId && (
              <button
                type="button"
                onClick={resetCustomFieldForm}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel Edit
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="cf_label" className="block text-xs font-medium text-slate-700 mb-1">
                Field Name *
              </label>
              <input
                id="cf_label"
                type="text"
                required
                value={cfLabel}
                onChange={(e) => setCfLabel(e.target.value)}
                placeholder="e.g., GST Number"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
              />
            </div>
            <div>
              <label
                htmlFor="cf_placeholder"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Example / Placeholder Text
              </label>
              <input
                id="cf_placeholder"
                type="text"
                value={cfPlaceholder}
                onChange={(e) => setCfPlaceholder(e.target.value)}
                placeholder="e.g., 08ABCDE1234F1Z5"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
              />
            </div>
            <div>
              <label htmlFor="cf_type" className="block text-xs font-medium text-slate-700 mb-1">
                Field Type
              </label>
              <select
                id="cf_type"
                value={cfType}
                onChange={(e) => {
                  const nextType = e.target.value as CustomFieldType;
                  setCfType(nextType);
                  if (nextType === 'dropdown' && cfOptions.length === 0) {
                    setCfOptions(['']);
                  }
                }}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
              >
                {CUSTOM_FIELD_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {cfType === 'dropdown' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700">Dropdown Options *</label>
                <button
                  type="button"
                  onClick={() => setCfOptions((prev) => [...prev, ''])}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
                >
                  + Add Option
                </button>
              </div>
              <div className="space-y-2">
                {cfOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) =>
                        setCfOptions((prev) =>
                          prev.map((item, i) => (i === idx ? e.target.value : item))
                        )
                      }
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                    />
                    {cfOptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setCfOptions((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Remove option ${idx + 1}`}
                        className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-5 text-sm text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfRequired}
                  onChange={(e) => setCfRequired(e.target.checked)}
                  className="w-4 h-4 accent-teal-700 rounded"
                />
                <span>Required field</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfActive}
                  onChange={(e) => setCfActive(e.target.checked)}
                  className="w-4 h-4 accent-teal-700 rounded"
                />
                <span>Show in user form</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={cfSaving}
              className="inline-flex items-center gap-1.5 px-4 h-10 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>
                {cfSaving
                  ? 'Saving...'
                  : editingFieldId
                    ? 'Save Field Changes'
                    : 'Save Field'}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Add Employee Secret Verification & Creation Modal */}
      {addEmpStage !== 'closed' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-employee-modal-title"
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                {addEmpStage === 'verify' ? (
                  <Lock className="w-4 h-4 text-teal-700" aria-hidden="true" />
                ) : (
                  <UserPlus className="w-4 h-4 text-teal-700" aria-hidden="true" />
                )}
                <h2 id="add-employee-modal-title" className="text-base font-semibold text-slate-900">
                  {addEmpStage === 'verify' ? 'Verify Secret Code' : 'Create New Employee'}
                </h2>
              </div>
              <button
                type="button"
                onClick={resetAddEmployeeFlow}
                aria-label="Close"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {addEmpError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
              >
                {addEmpError}
              </div>
            )}

            {addEmpStage === 'verify' ? (
              <form onSubmit={handleVerifySecret} className="space-y-4">
                <p className="text-sm text-slate-600">
                  Enter the server-configured secret code to unlock new employee creation.
                </p>
                <div>
                  <label
                    htmlFor="employee_secret_code"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Secret Code
                  </label>
                  <input
                    id="employee_secret_code"
                    type="password"
                    required
                    autoFocus
                    autoComplete="off"
                    value={secretCodeInput}
                    onChange={(e) => setSecretCodeInput(e.target.value)}
                    placeholder="Enter secret code"
                    className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div className="flex justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={resetAddEmployeeFlow}
                    className="px-4 h-10 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={verifyingSecret}
                    className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {verifyingSecret ? 'Verifying...' : 'Verify Code'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleCreateEmployee} className="space-y-4">
                <div>
                  <label
                    htmlFor="new_emp_name"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Employee Name *
                  </label>
                  <input
                    id="new_emp_name"
                    type="text"
                    required
                    value={newEmpName}
                    onChange={(e) => setNewEmpName(e.target.value)}
                    placeholder="e.g., Priya Verma"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="new_emp_email"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Employee Email *
                  </label>
                  <input
                    id="new_emp_email"
                    type="email"
                    required
                    value={newEmpEmail}
                    onChange={(e) => setNewEmpEmail(e.target.value)}
                    placeholder="employee@example.com"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="new_emp_password"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Password *
                  </label>
                  <input
                    id="new_emp_password"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={newEmpPassword}
                    onChange={(e) => setNewEmpPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="new_emp_confirm"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Confirm Password *
                  </label>
                  <input
                    id="new_emp_confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={newEmpConfirm}
                    onChange={(e) => setNewEmpConfirm(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={resetAddEmployeeFlow}
                    className="px-4 h-10 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingEmp}
                    className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                  >
                    {creatingEmp ? 'Creating...' : 'CREATE EMPLOYEE'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
