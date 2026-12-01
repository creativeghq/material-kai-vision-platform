export interface MergeMove { table: string; column: string; rows: number }

const TABLE_LABELS: Record<string, string> = {
  crm_company_contacts: 'Company Links',
  crm_category_members: 'Category Memberships',
  crm_activities: 'Activity',
  crm_notes: 'Notes',
  crm_meetings: 'Meetings',
  crm_deals: 'Deals',
  crm_phones: 'Phone Numbers',
  crm_bank_accounts: 'Bank Accounts',
  crm_address_units: 'Addresses',
  crm_company_representations: 'Representations',
  crm_leads: 'Converted Leads',
  invoices: 'Invoices',
  quotes: 'Quotes',
  orders: 'Orders',
  order_items: 'Order Lines',
  payments: 'Payments',
  planned_payments: 'Planned Payments',
  supplier_bills: 'Supplier Bills',
  supplier_credit_notes: 'Supplier Credit Notes',
  delivery_notes: 'Delivery Notes',
  cheques: 'Cheques',
  contracts: 'Contracts',
  projects: 'Projects',
  moodboards: 'Moodboards',
  products: 'Products',
  supplier_products: 'Supplier Products',
  inbox_participants: 'Inbox Conversations',
  mail_thread_index: 'Email Threads',
  messaging_logs: 'Messages',
  appointments: 'Appointments',
  custom_field_changes: 'Custom Field History',
  custom_field_private_values: 'Restricted Custom Values',
  customer_assets: 'Installed Equipment',
  time_entries: 'Time Entries',
  hr_employees: 'Employee Records',
  properties: 'Properties',
};

const humanize = (s: string) => s.replace(/^crm_/, '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

export const mergeTableLabel = (table: string): string => TABLE_LABELS[table] ?? humanize(table);
export const mergeFieldLabel = (key: string): string => humanize(key).replace(/\bVat\b/g, 'VAT');

/** Rows per table, summed across the columns that pointed at the merged record. */
export function summarizeMoves(moves: MergeMove[] | undefined): Array<{ label: string; rows: number }> {
  const byLabel = new Map<string, number>();
  for (const m of moves ?? []) {
    const label = mergeTableLabel(m.table);
    byLabel.set(label, (byLabel.get(label) ?? 0) + m.rows);
  }
  return [...byLabel.entries()].map(([label, rows]) => ({ label, rows })).sort((a, b) => b.rows - a.rows);
}
