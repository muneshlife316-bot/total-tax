export type UserRole = 'super_admin' | 'employee';

export type TaskStatus =
  | 'New'
  | 'Documents Pending'
  | 'In Progress'
  | 'Under Review'
  | 'Completed';

export type PaymentStatus = 'unpaid' | 'paid';

export type AdminSection = 'all' | 'not_paid' | 'paid' | 'settings';

export type CustomFieldType = 'text' | 'number' | 'email' | 'date' | 'dropdown';

export interface PublicCompanySettings {
  company_name: string;
  company_phone: string;
  company_email: string;
  whatsapp_number: string;
  whatsapp_digits: string;
  employees_can_record_payment: boolean;
}

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  updated_at?: string;
}

export interface EmployeeOption {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  is_active?: boolean;
  updated_at?: string;
}

export interface CustomFieldDefinition {
  id: number;
  field_key?: string;
  label: string;
  placeholder: string;
  field_type: CustomFieldType;
  is_required: boolean;
  dropdown_options: string[];
  display_order: number;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface TaskCustomFieldValue {
  id: number;
  task_id: number;
  field_id: number | null;
  field_label_snapshot: string;
  field_type_snapshot: CustomFieldType;
  value_text: string;
  created_at?: string;
  updated_at?: string;
}

export interface TaskItem {
  id: number;
  ref_code: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  whatsapp_number: string;
  pan_last4?: string;
  business_name: string;
  service_type: string;
  message: string;
  status: TaskStatus;
  assigned_to: number | null;
  assigned_name: string | null;
  assigned_email: string | null;
  payment_status: PaymentStatus;
  amount_paid: number;
  completed_at: string | null;
  payment_updated_at: string | null;
  created_at: string;
  updated_at: string;
  remark_count?: number;
}

export interface TaskRemark {
  id: number;
  task_id: number;
  author_id: number | null;
  author_name: string;
  body: string;
  created_at: string;
}

export interface SectionCounts {
  all_count: number;
  not_paid_count: number;
  paid_count: number;
  total_paid_amount: number;
}

export interface AdminPermissions {
  can_manage_payments: boolean;
  can_manage_settings: boolean;
  can_delete_tasks: boolean;
}

export interface EnquiryReceipt {
  ref_code: string;
  customer_name: string;
  service_type: string;
  whatsapp_number: string;
  business_name: string;
  created_at: string;
}

export const SERVICE_OPTIONS = [
  'GST Registration',
  'GST Return Filing',
  'Income Tax Return (ITR)',
  'Company Incorporation',
  'TDS Compliance',
  'Bookkeeping & Accounting',
  'Audit & Advisory',
  'Other Tax Service',
] as const;

export const TASK_STATUS_OPTIONS: TaskStatus[] = [
  'New',
  'Documents Pending',
  'In Progress',
  'Under Review',
  'Completed',
];

export const CUSTOM_FIELD_TYPE_OPTIONS: Array<{ value: CustomFieldType; label: string }> = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'email', label: 'Email' },
  { value: 'date', label: 'Date' },
  { value: 'dropdown', label: 'Dropdown' },
];
