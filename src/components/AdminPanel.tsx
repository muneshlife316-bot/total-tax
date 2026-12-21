import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  LogOut,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Settings as SettingsIcon,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AdminPermissions,
  AdminSection,
  AuthUser,
  EmployeeOption,
  PublicCompanySettings,
  SectionCounts,
  TaskItem,
  TaskStatus,
} from '../../types.ts';
import { SERVICE_OPTIONS, TASK_STATUS_OPTIONS } from '../../types.ts';
import { apiRequest, ApiError } from '../lib/api.ts';
import {
  buildCustomerChatUrl,
  formatCurrencyINR,
  formatShortDate,
  formatWhatsAppDisplay,
  isValidPhoneNumber,
} from '../lib/whatsapp.ts';
import { TaskDetailDrawer } from './TaskDetailDrawer.tsx';
import { SettingsPage } from './SettingsPage.tsx';

interface AdminPanelProps {
  user: AuthUser;
  settings: PublicCompanySettings;
  activeSection: AdminSection;
  onChangeSection: (section: AdminSection) => void;
  onSettingsUpdated: (settings: PublicCompanySettings) => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  onBackHome: () => void;
}

export function AdminPanel({
  user,
  settings,
  activeSection,
  onChangeSection,
  onSettingsUpdated,
  onUserUpdated,
  onLogout,
  onBackHome,
}: AdminPanelProps) {
  const isSuperAdmin = user.role === 'super_admin';
  const effectiveSection: AdminSection =
    activeSection === 'settings' && !isSuperAdmin ? 'all' : activeSection;

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [counts, setCounts] = useState<SectionCounts>({
    all_count: 0,
    not_paid_count: 0,
    paid_count: 0,
    total_paid_amount: 0,
  });
  const [permissions, setPermissions] = useState<AdminPermissions>({
    can_manage_payments: isSuperAdmin || settings.employees_can_record_payment,
    can_manage_settings: isSuperAdmin,
    can_delete_tasks: isSuperAdmin,
  });
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [assignedFilter, setAssignedFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Per-row amount inputs in Not Paid section
  const [amountDrafts, setAmountDrafts] = useState<Record<number, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<number | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [showNewTaskModal, setShowNewTaskModal] = useState(false);

  // New Task modal fields
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newCustomerEmail, setNewCustomerEmail] = useState('');
  const [newCustomerPhone, setNewCustomerPhone] = useState('');
  const [newWhatsapp, setNewWhatsapp] = useState('');
  const [newPanLast4, setNewPanLast4] = useState('');
  const [newBusiness, setNewBusiness] = useState('');
  const [newService, setNewService] = useState<string>(SERVICE_OPTIONS[0]);
  const [newAssigned, setNewAssigned] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskError, setNewTaskError] = useState<string | null>(null);

  const loadEmployees = useCallback(async () => {
    try {
      const res = await apiRequest<{ employees: EmployeeOption[] }>('/api/employees');
      setEmployees(res.employees);
    } catch {
      // Ignore silent employee list fetch failures
    }
  }, []);

  const loadTasks = useCallback(async () => {
    if (effectiveSection === 'settings') return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('section', effectiveSection);
      if (search.trim()) params.set('search', search.trim());
      if (effectiveSection === 'all' && statusFilter) params.set('status', statusFilter);
      if (assignedFilter) params.set('assigned_to', assignedFilter);

      const res = await apiRequest<{
        tasks: TaskItem[];
        counts: SectionCounts;
        permissions: AdminPermissions;
      }>(`/api/tasks?${params.toString()}`);

      setTasks(res.tasks);
      setCounts(res.counts);
      setPermissions(res.permissions);
      setAmountDrafts((prev) => {
        const next = { ...prev };
        for (const t of res.tasks) {
          if (next[t.id] === undefined) {
            next[t.id] = t.amount_paid > 0 ? String(t.amount_paid) : '';
          }
        }
        return next;
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load projects.',
      });
    } finally {
      setLoading(false);
    }
  }, [effectiveSection, search, statusFilter, assignedFilter]);

  useEffect(() => {
    loadEmployees();
  }, [loadEmployees]);

  useEffect(() => {
    if (effectiveSection === 'settings') {
      return;
    }
    const timer = setTimeout(() => {
      loadTasks();
    }, search ? 180 : 0);
    return () => clearTimeout(timer);
  }, [effectiveSection, search, statusFilter, assignedFilter, loadTasks]);

  async function handleQuickStatusChange(taskId: number, status: TaskStatus) {
    setBusyTaskId(taskId);
    setBanner(null);
    try {
      const res = await apiRequest<{ counts: SectionCounts }>(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setCounts(res.counts);
      if (status === 'Completed') {
        setBanner({
          type: 'success',
          text: 'Project marked Completed and moved to Not Paid.',
        });
      }
      await loadTasks();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update project status.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleQuickAssignChange(taskId: number, assignedValue: string) {
    setBusyTaskId(taskId);
    setBanner(null);
    try {
      await apiRequest(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ assigned_to: assignedValue === '' ? null : Number(assignedValue) }),
      });
      await loadTasks();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not reassign project.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleMarkPaid(task: TaskItem) {
    const raw = (amountDrafts[task.id] ?? '').trim();
    const numericAmount = raw === '' ? 0 : Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(numericAmount) || numericAmount < 0) {
      setBanner({ type: 'error', text: 'Enter a valid non-negative amount paid.' });
      return;
    }

    setBusyTaskId(task.id);
    setBanner(null);
    try {
      const res = await apiRequest<{ counts: SectionCounts }>(`/api/tasks/${task.id}/payment`, {
        method: 'PATCH',
        body: JSON.stringify({
          payment_status: 'paid',
          amount_paid: numericAmount,
        }),
      });
      setCounts(res.counts);
      setBanner({
        type: 'success',
        text: `${task.customer_name} (${task.ref_code}) marked Paid — ${formatCurrencyINR(numericAmount)}.`,
      });
      await loadTasks();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update payment.',
      });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    setNewTaskError(null);

    if (newCustomerName.trim().length < 2) {
      setNewTaskError('Customer name is required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newCustomerEmail.trim())) {
      setNewTaskError('Please enter a valid customer email.');
      return;
    }
    if (!isValidPhoneNumber(newCustomerPhone)) {
      setNewTaskError('Please enter a valid phone number.');
      return;
    }
    if (!isValidPhoneNumber(newWhatsapp)) {
      setNewTaskError('Please enter a valid WhatsApp number.');
      return;
    }
    if (!/^\d{4}$/.test(newPanLast4)) {
      setNewTaskError('PAN Card Last 4 Digits must be exactly 4 numeric digits.');
      return;
    }

    setCreatingTask(true);
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: newCustomerName.trim(),
          customer_email: newCustomerEmail.trim(),
          customer_phone: newCustomerPhone.trim(),
          whatsapp_number: newWhatsapp.trim(),
          pan_last4: newPanLast4,
          business_name: newBusiness.trim(),
          service_type: newService,
          assigned_to: newAssigned ? Number(newAssigned) : null,
          message: newMessage.trim(),
        }),
      });
      setShowNewTaskModal(false);
      setNewCustomerName('');
      setNewCustomerEmail('');
      setNewCustomerPhone('');
      setNewWhatsapp('');
      setNewPanLast4('');
      setNewBusiness('');
      setNewAssigned('');
      setNewMessage('');
      setBanner({ type: 'success', text: 'New project created in All Tasks.' });
      if (effectiveSection !== 'all') {
        onChangeSection('all');
      } else {
        await loadTasks();
      }
    } catch (err) {
      setNewTaskError(err instanceof ApiError ? err.message : 'Could not create task.');
    } finally {
      setCreatingTask(false);
    }
  }

  const navItems: Array<{
    key: AdminSection;
    label: string;
    count?: number;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'all', label: 'All Tasks', count: counts.all_count, icon: ClipboardList },
    { key: 'not_paid', label: 'Not Paid', count: counts.not_paid_count, icon: Clock },
    { key: 'paid', label: 'Paid', count: counts.paid_count, icon: CheckCircle2 },
  ];

  if (isSuperAdmin) {
    navItems.push({ key: 'settings', label: 'Settings', icon: SettingsIcon });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Admin Header: dynamic "<Company Name> Admin" + dynamic Company Phone Number */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
              {settings.company_name} Admin
            </span>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-sm text-slate-600 font-mono tabular-nums whitespace-nowrap shrink-0">
              <Phone className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>{settings.company_phone}</span>
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:block text-right leading-tight">
              <div className="text-xs font-semibold text-slate-900 truncate max-w-[200px]">
                {user.email}
              </div>
              <div className="text-[11px] text-slate-500">
                {isSuperAdmin ? 'Super Admin' : 'Employee'}
              </div>
            </div>
            <button
              type="button"
              onClick={onBackHome}
              className="hidden sm:inline-flex items-center px-3 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              User Panel
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium text-slate-700 hover:text-red-700 bg-white border border-slate-300 rounded-lg hover:bg-red-50 hover:border-red-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Sidebar Navigation (horizontal scrollable bar on mobile, fixed rail on desktop) */}
        <aside className="lg:w-60 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200">
          <nav
            aria-label="Admin sections"
            className="flex lg:flex-col gap-1 p-2 sm:p-3 overflow-x-auto lg:overflow-visible"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = effectiveSection === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setBanner(null);
                    onChangeSection(item.key);
                  }}
                  className={`flex items-center justify-between gap-2.5 px-3.5 h-10 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-teal-50 text-teal-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        active ? 'text-teal-700 font-semibold' : 'text-slate-400'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Collected summary in sidebar */}
          <div className="hidden lg:block mx-3 mt-4 pt-4 border-t border-slate-200 space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Total Paid Collected</span>
            </div>
            <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {formatCurrencyINR(counts.total_paid_amount)}
            </div>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          {effectiveSection === 'settings' && isSuperAdmin ? (
            <SettingsPage
              onSettingsSaved={(updatedSettings, updatedSuperAdmin) => {
                onSettingsUpdated(updatedSettings);
                if (updatedSuperAdmin) {
                  onUserUpdated(updatedSuperAdmin);
                }
                loadEmployees();
              }}
            />
          ) : (
            <div className="space-y-5">
              {/* Section Heading + Action */}
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                    {effectiveSection === 'all'
                      ? 'All Tasks'
                      : effectiveSection === 'not_paid'
                        ? 'Not Paid'
                        : 'Paid'}
                  </h1>
                  <p className="mt-1 text-sm text-slate-600">
                    {effectiveSection === 'all'
                      ? 'Active projects awaiting completion. Marking a project Completed moves it automatically to Not Paid.'
                      : effectiveSection === 'not_paid'
                        ? 'Completed projects pending payment. Enter the amount received and click Mark Paid to move them to Paid.'
                        : `Completed and paid projects. Total collected: ${formatCurrencyINR(counts.total_paid_amount)}.`}
                  </p>
                </div>

                {effectiveSection === 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewTaskError(null);
                      setShowNewTaskModal(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 h-10 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" aria-hidden="true" />
                    <span>New Task</span>
                  </button>
                )}
              </div>

              {banner && (
                <div
                  role={banner.type === 'error' ? 'alert' : 'status'}
                  className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-3 ${
                    banner.type === 'error'
                      ? 'bg-red-50 text-red-800 border-red-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  <span>{banner.text}</span>
                  <button
                    type="button"
                    onClick={() => setBanner(null)}
                    aria-label="Dismiss notification"
                    className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Filters Toolbar */}
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, ref ID, WhatsApp, email, service..."
                    className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700"
                  />
                </div>

                {effectiveSection === 'all' && (
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    aria-label="Filter by status"
                    className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    <option value="">All active statuses</option>
                    {TASK_STATUS_OPTIONS.filter((s) => s !== 'Completed').map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={assignedFilter}
                  onChange={(e) => setAssignedFilter(e.target.value)}
                  aria-label="Filter by employee"
                  className="h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                >
                  <option value="">All assignees</option>
                  <option value="unassigned">Unassigned</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Data Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4 whitespace-nowrap">Ref</th>
                        <th className="py-3 px-4 whitespace-nowrap">Customer</th>
                        <th className="py-3 px-4 whitespace-nowrap">WhatsApp Number</th>
                        <th className="py-3 px-4 whitespace-nowrap">Service</th>
                        <th className="py-3 px-4 whitespace-nowrap">Assigned To</th>
                        {effectiveSection === 'all' && (
                          <th className="py-3 px-4 whitespace-nowrap">Status</th>
                        )}
                        {effectiveSection === 'not_paid' && (
                          <>
                            <th className="py-3 px-4 whitespace-nowrap">Completed</th>
                            <th className="py-3 px-4 whitespace-nowrap">Amount Paid (₹)</th>
                          </>
                        )}
                        {effectiveSection === 'paid' && (
                          <>
                            <th className="py-3 px-4 whitespace-nowrap text-right">Amount Paid</th>
                            <th className="py-3 px-4 whitespace-nowrap">Payment Date</th>
                          </>
                        )}
                        <th className="py-3 px-4 whitespace-nowrap text-right">Action</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-200 text-sm">
                      {loading ? (
                        <tr>
                          <td
                            colSpan={8}
                            className="py-10 px-4 text-center text-sm text-slate-500"
                          >
                            Loading projects...
                          </td>
                        </tr>
                      ) : tasks.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 px-4 text-center">
                            <p className="text-sm font-medium text-slate-900">
                              {effectiveSection === 'all'
                                ? 'No active tasks right now'
                                : effectiveSection === 'not_paid'
                                  ? 'No completed projects awaiting payment'
                                  : 'No paid projects yet'}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {effectiveSection === 'all'
                                ? 'Enquiries submitted on the User Panel will appear here automatically.'
                                : effectiveSection === 'not_paid'
                                  ? 'When a task is marked Completed in All Tasks, it moves here automatically.'
                                  : 'Projects marked Paid in Not Paid will be recorded here with the amount paid.'}
                            </p>
                          </td>
                        </tr>
                      ) : (
                        tasks.map((task) => {
                          const chatUrl = buildCustomerChatUrl(
                            task.whatsapp_number,
                            task.ref_code,
                            settings.company_name
                          );
                          const isBusy = busyTaskId === task.id;

                          return (
                            <tr
                              key={task.id}
                              className="hover:bg-slate-50/80 transition-colors"
                            >
                              <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                {task.ref_code}
                              </td>

                              <td className="py-3 px-4 min-w-[180px]">
                                <div className="font-medium text-slate-900">
                                  {task.customer_name}
                                </div>
                                <div className="text-xs text-slate-500 truncate max-w-[220px]">
                                  {task.customer_email}
                                </div>
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs text-slate-800 tabular-nums">
                                    {formatWhatsAppDisplay(task.whatsapp_number)}
                                  </span>
                                  {chatUrl && (
                                    <a
                                      href={chatUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="Open WhatsApp chat"
                                      className="text-emerald-700 hover:text-emerald-800"
                                    >
                                      <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                    </a>
                                  )}
                                </div>
                              </td>

                              <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                                {task.service_type}
                              </td>

                              <td className="py-3 px-4 whitespace-nowrap">
                                {effectiveSection === 'all' ? (
                                  <select
                                    disabled={isBusy}
                                    value={task.assigned_to ?? ''}
                                    onChange={(e) =>
                                      handleQuickAssignChange(task.id, e.target.value)
                                    }
                                    aria-label={`Assign ${task.customer_name}`}
                                    className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md focus:border-teal-700"
                                  >
                                    <option value="">Unassigned</option>
                                    {employees.map((emp) => (
                                      <option key={emp.id} value={emp.id}>
                                        {emp.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-xs text-slate-600">
                                    {task.assigned_name || 'Unassigned'}
                                  </span>
                                )}
                              </td>

                              {effectiveSection === 'all' && (
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <select
                                    disabled={isBusy}
                                    value={task.status}
                                    onChange={(e) =>
                                      handleQuickStatusChange(
                                        task.id,
                                        e.target.value as TaskStatus
                                      )
                                    }
                                    aria-label={`Status for ${task.customer_name}`}
                                    className="h-8 px-2 text-xs font-medium bg-white border border-slate-300 rounded-md focus:border-teal-700"
                                  >
                                    {TASK_STATUS_OPTIONS.map((st) => (
                                      <option key={st} value={st}>
                                        {st}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              )}

                              {effectiveSection === 'not_paid' && (
                                <>
                                  <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                    {formatShortDate(task.completed_at || task.updated_at)}
                                  </td>
                                  <td className="py-3 px-4 whitespace-nowrap">
                                    {permissions.can_manage_payments ? (
                                      <div className="flex items-center gap-2">
                                        <div className="relative w-28">
                                          <span className="absolute left-2.5 top-1.5 text-xs text-slate-500">
                                            ₹
                                          </span>
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            aria-label={`Amount paid by ${task.customer_name}`}
                                            value={amountDrafts[task.id] ?? ''}
                                            onChange={(e) =>
                                              setAmountDrafts((prev) => ({
                                                ...prev,
                                                [task.id]: e.target.value,
                                              }))
                                            }
                                            placeholder="0"
                                            className="w-full h-8 pl-6 pr-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:border-teal-700"
                                          />
                                        </div>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => handleMarkPaid(task)}
                                          className="px-3 h-8 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-md whitespace-nowrap cursor-pointer"
                                        >
                                          Mark Paid
                                        </button>
                                      </div>
                                    ) : (
                                      <span className="text-xs text-slate-500">
                                        Super Admin only
                                      </span>
                                    )}
                                  </td>
                                </>
                              )}

                              {effectiveSection === 'paid' && (
                                <>
                                  <td className="py-3 px-4 font-mono text-sm font-semibold text-emerald-700 tabular-nums text-right whitespace-nowrap">
                                    {formatCurrencyINR(task.amount_paid)}
                                  </td>
                                  <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                    {formatShortDate(task.payment_updated_at || task.updated_at)}
                                  </td>
                                </>
                              )}

                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTaskId(task.id)}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
                                >
                                  <span>Details</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Task Details Drawer */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        settings={settings}
        employees={employees}
        permissions={permissions}
        onClose={() => setSelectedTaskId(null)}
        onTaskUpdated={() => {
          loadTasks();
        }}
        onTaskDeleted={() => {
          setBanner({ type: 'success', text: 'Project deleted.' });
          loadTasks();
        }}
      />

      {/* New Task Modal */}
      {showNewTaskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[1px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-task-modal-title"
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <h2 id="new-task-modal-title" className="text-lg font-semibold text-slate-900">
                Create New Task
              </h2>
              <button
                type="button"
                onClick={() => setShowNewTaskModal(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {newTaskError && (
              <div
                role="alert"
                className="mt-4 px-3.5 py-2.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
              >
                {newTaskError}
              </div>
            )}

            <form onSubmit={handleCreateTask} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={newCustomerName}
                    onChange={(e) => setNewCustomerName(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={newCustomerEmail}
                    onChange={(e) => setNewCustomerEmail(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={newCustomerPhone}
                    onChange={(e) => setNewCustomerPhone(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    WhatsApp Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={newWhatsapp}
                    onChange={(e) => setNewWhatsapp(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Service *
                  </label>
                  <select
                    value={newService}
                    onChange={(e) => setNewService(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    {SERVICE_OPTIONS.map((svc) => (
                      <option key={svc} value={svc}>
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assign To
                  </label>
                  <select
                    value={newAssigned}
                    onChange={(e) => setNewAssigned(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    <option value="">Unassigned</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    PAN Card Last 4 Digits *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    required
                    value={newPanLast4}
                    onChange={(e) => setNewPanLast4(e.target.value)}
                    placeholder="e.g., 1234"
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums tracking-widest bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business Name (optional)
                  </label>
                  <input
                    type="text"
                    value={newBusiness}
                    onChange={(e) => setNewBusiness(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Details / Notes
                </label>
                <textarea
                  rows={3}
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowNewTaskModal(false)}
                  className="px-4 h-10 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingTask}
                  className="px-5 h-10 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {creatingTask ? 'Creating...' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
