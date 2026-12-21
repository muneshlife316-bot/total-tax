import React, { useEffect, useState } from 'react';
import { ExternalLink, MessageCircle, Send, Trash2, X } from 'lucide-react';
import type {
  AdminPermissions,
  EmployeeOption,
  PublicCompanySettings,
  TaskCustomFieldValue,
  TaskItem,
  TaskRemark,
  TaskStatus,
} from '../../types.ts';
import { TASK_STATUS_OPTIONS } from '../../types.ts';
import { apiRequest, ApiError } from '../lib/api.ts';
import {
  buildCustomerChatUrl,
  formatCurrencyINR,
  formatShortDate,
  formatWhatsAppDisplay,
} from '../lib/whatsapp.ts';

interface TaskDetailDrawerProps {
  taskId: number | null;
  settings: PublicCompanySettings;
  employees: EmployeeOption[];
  permissions: AdminPermissions;
  onClose: () => void;
  onTaskUpdated: () => void;
  onTaskDeleted: () => void;
}

export function TaskDetailDrawer({
  taskId,
  settings,
  employees,
  permissions,
  onClose,
  onTaskUpdated,
  onTaskDeleted,
}: TaskDetailDrawerProps) {
  const [task, setTask] = useState<TaskItem | null>(null);
  const [remarks, setRemarks] = useState<TaskRemark[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<TaskCustomFieldValue[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [newRemark, setNewRemark] = useState('');
  const [addingRemark, setAddingRemark] = useState(false);

  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!taskId) return;
    let active = true;
    setLoading(true);
    setError(null);
    setConfirmDelete(false);
    setNewRemark('');

    apiRequest<{
      task: TaskItem;
      remarks: TaskRemark[];
      custom_field_values?: TaskCustomFieldValue[];
    }>(`/api/tasks/${taskId}`)
      .then((res) => {
        if (!active) return;
        setTask(res.task);
        setRemarks(res.remarks);
        setCustomFieldValues(
          Array.isArray(res.custom_field_values) ? res.custom_field_values : []
        );
        setPaymentAmountInput(res.task.amount_paid > 0 ? String(res.task.amount_paid) : '');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load task details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [taskId]);

  if (!taskId) return null;

  async function handleStatusChange(nextStatus: TaskStatus) {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ task: TaskItem }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setTask(res.task);
      onTaskUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update status.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAssignChange(assignedValue: string) {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ task: TaskItem }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          assigned_to: assignedValue === '' ? null : Number(assignedValue),
        }),
      });
      setTask(res.task);
      onTaskUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update assignment.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePaymentUpdate(nextPaymentStatus: 'paid' | 'unpaid') {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      const payload =
        nextPaymentStatus === 'paid'
          ? {
              payment_status: 'paid',
              amount_paid: paymentAmountInput === '' ? task.amount_paid : Number(paymentAmountInput),
            }
          : {
              payment_status: 'unpaid',
              amount_paid: 0,
            };

      const res = await apiRequest<{ task: TaskItem }>(`/api/tasks/${task.id}/payment`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setTask(res.task);
      setPaymentAmountInput(res.task.amount_paid > 0 ? String(res.task.amount_paid) : '');
      onTaskUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update payment status.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddRemark(e: React.FormEvent) {
    e.preventDefault();
    if (!task || !newRemark.trim()) return;
    setAddingRemark(true);
    setError(null);
    try {
      const res = await apiRequest<{ remark: TaskRemark }>(`/api/tasks/${task.id}/remarks`, {
        method: 'POST',
        body: JSON.stringify({ body: newRemark.trim() }),
      });
      setRemarks((prev) => [...prev, res.remark]);
      setNewRemark('');
      onTaskUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save remark.');
    } finally {
      setAddingRemark(false);
    }
  }

  async function handleDelete() {
    if (!task) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: 'DELETE' });
      onTaskDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete project.');
    } finally {
      setSaving(false);
    }
  }

  const chatUrl = task
    ? buildCustomerChatUrl(task.whatsapp_number, task.ref_code, settings.company_name)
    : '';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-drawer-title"
        className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <p className="font-mono text-xs text-slate-500 tabular-nums">
              {task ? task.ref_code : 'Loading...'}
            </p>
            <h2 id="task-drawer-title" className="text-lg font-semibold text-slate-900 truncate">
              {task ? task.customer_name : 'Project Details'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div
              role="alert"
              className="px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg"
            >
              {error}
            </div>
          )}

          {loading || !task ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading project details...</div>
          ) : (
            <>
              {/* Customer & WhatsApp Info */}
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm pb-6 border-b border-slate-200">
                <div>
                  <dt className="text-xs text-slate-500">Email</dt>
                  <dd className="mt-0.5 text-slate-900 break-all">{task.customer_email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Phone Number</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                    {task.customer_phone}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Customer WhatsApp Number (for Documents)</dt>
                  <dd className="mt-1 flex flex-wrap items-center gap-3">
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatWhatsAppDisplay(task.whatsapp_number)}
                    </span>
                    {chatUrl && (
                      <a
                        href={chatUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Open WhatsApp</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">PAN Card Last 4 Digits</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums tracking-wider">
                    {task.pan_last4 ? `•••• ${task.pan_last4}` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Service</dt>
                  <dd className="mt-0.5 font-medium text-slate-900">{task.service_type}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Business Name</dt>
                  <dd className="mt-0.5 text-slate-900">{task.business_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Submitted On</dt>
                  <dd className="mt-0.5 font-mono text-xs text-slate-700 tabular-nums">
                    {formatShortDate(task.created_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Last Updated</dt>
                  <dd className="mt-0.5 font-mono text-xs text-slate-700 tabular-nums">
                    {formatShortDate(task.updated_at)}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Project Description</dt>
                  <dd className="mt-1 text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {task.message || '—'}
                  </dd>
                </div>
              </dl>

              {/* Submitted Custom User Fields */}
              {customFieldValues.length > 0 && (
                <div className="pb-6 border-b border-slate-200 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">Additional Information</h3>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    {customFieldValues.map((cv) => (
                      <div key={cv.id}>
                        <dt className="text-xs text-slate-500">
                          {cv.field_label_snapshot}
                          {cv.field_id === null ? ' (archived field)' : ''}
                        </dt>
                        <dd className="mt-0.5 text-slate-900 break-words">
                          {cv.value_text || '—'}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {/* Status & Assignment */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-6 border-b border-slate-200">
                <div>
                  <label htmlFor="detail_status" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Project Status
                  </label>
                  <select
                    id="detail_status"
                    disabled={saving}
                    value={task.status}
                    onChange={(e) => handleStatusChange(e.target.value as TaskStatus)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    {TASK_STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-500">
                    Marking Completed moves this project to Not Paid automatically.
                  </p>
                </div>

                <div>
                  <label htmlFor="detail_assignee" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Assigned Employee
                  </label>
                  <select
                    id="detail_assignee"
                    disabled={saving}
                    value={task.assigned_to ?? ''}
                    onChange={(e) => handleAssignChange(e.target.value)}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                  >
                    <option value="">Unassigned</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name} ({emp.email})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Payment Status (Strictly separate from completion status) */}
              <div className="pb-6 border-b border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Payment Record</h3>
                  <span
                    className={`text-xs font-semibold ${
                      task.payment_status === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {task.payment_status === 'paid' ? 'Paid' : 'Unpaid'}
                  </span>
                </div>

                <dl className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">Amount Paid</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCurrencyINR(task.amount_paid)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Payment Updated</dt>
                    <dd className="mt-0.5 font-mono text-xs text-slate-700 tabular-nums">
                      {formatShortDate(task.payment_updated_at)}
                    </dd>
                  </div>
                </dl>

                {permissions.can_manage_payments && (
                  <div className="pt-2 flex flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[140px]">
                      <span className="absolute left-3 top-2.5 text-sm text-slate-500">₹</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={paymentAmountInput}
                        onChange={(e) => setPaymentAmountInput(e.target.value)}
                        placeholder="Amount paid"
                        aria-label="Amount paid"
                        className="w-full h-10 pl-7 pr-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:border-teal-700"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handlePaymentUpdate('paid')}
                      className="px-4 h-10 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      {task.payment_status === 'paid' ? 'Update Amount' : 'Mark Paid'}
                    </button>
                    {task.payment_status === 'paid' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handlePaymentUpdate('unpaid')}
                        className="px-3 h-10 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        Mark Unpaid
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Remarks Thread */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Remarks & Notes ({remarks.length})
                </h3>

                {remarks.length === 0 ? (
                  <p className="text-sm text-slate-500">No remarks added yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {remarks.map((r) => (
                      <li
                        key={r.id}
                        className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-semibold text-slate-800">{r.author_name}</span>
                          <span className="font-mono tabular-nums">
                            {formatShortDate(r.created_at)}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700 whitespace-pre-wrap">{r.body}</p>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={handleAddRemark} className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={newRemark}
                    onChange={(e) => setNewRemark(e.target.value)}
                    placeholder="Add an internal remark about documents, filing status, or client call..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:border-teal-700 resize-y"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={addingRemark || !newRemark.trim()}
                      className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{addingRemark ? 'Saving...' : 'Add Remark'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </>
          )}
        </div>

        {/* Footer (Super Admin Delete Only) */}
        {task && permissions.can_delete_tasks && (
          <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
            {confirmDelete ? (
              <div className="flex items-center justify-between w-full gap-3">
                <span className="text-xs font-medium text-red-800">
                  Permanently delete this project?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 h-8 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDelete}
                    className="px-3 h-8 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
                  >
                    Confirm Delete
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:text-red-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Delete Project</span>
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
