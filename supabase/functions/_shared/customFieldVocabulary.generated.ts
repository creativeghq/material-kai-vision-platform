// GENERATED MIRROR of src/config/customFieldVocabulary.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

// Custom fields (#290): the closed value-sets both runtimes and the DB share.
// Import-free so vocab:mirror can byte-copy it to Deno. The SQL twins live in the
// _cf_* immutable functions; tests/integration/customFieldVocabulary.test.ts holds them equal.

export const CUSTOM_FIELD_RECORD_TYPES = [
  'lead', 'contact', 'company', 'deal', 'quote', 'invoice', 'order', 'project', 'employee', 'property',
] as const;
export type CustomFieldRecordType = (typeof CUSTOM_FIELD_RECORD_TYPES)[number];

export const CUSTOM_FIELD_HOST_TABLES: Record<CustomFieldRecordType, string> = {
  lead: 'crm_leads',
  contact: 'crm_contacts',
  company: 'crm_companies',
  deal: 'crm_deals',
  quote: 'quotes',
  invoice: 'invoices',
  order: 'orders',
  project: 'projects',
  employee: 'hr_employees',
  property: 'properties',
};

export const CUSTOM_FIELD_RECORD_LABELS: Record<CustomFieldRecordType, string> = {
  lead: 'Lead', contact: 'Contact', company: 'Company', deal: 'Deal', quote: 'Quote',
  invoice: 'Invoice', order: 'Order', project: 'Project', employee: 'Employee', property: 'Property',
};

export const CUSTOM_FIELD_MODULES = ['crm', 'quotes', 'finance', 'projects', 'hr', 'real_estate'] as const;
export type CustomFieldModule = (typeof CUSTOM_FIELD_MODULES)[number];

export const CUSTOM_FIELD_MODULE_LABELS: Record<CustomFieldModule, string> = {
  crm: 'CRM', quotes: 'Quotes', finance: 'Finance', projects: 'Projects', hr: 'HR', real_estate: 'Real Estate',
};

/** The records a module's fields may apply to. Quotes reaches order + invoice because a quote converts into both. */
export const CUSTOM_FIELD_MODULE_RECORDS: Record<CustomFieldModule, readonly CustomFieldRecordType[]> = {
  crm: ['lead', 'contact', 'company', 'deal'],
  quotes: ['quote', 'order', 'invoice'],
  finance: ['invoice', 'order'],
  projects: ['project'],
  hr: ['employee'],
  real_estate: ['property'],
};

/** Conversions that carry every value whose field applies to both records (trg_transfer_custom_fields*). The target's own value wins. */
export const CUSTOM_FIELD_CONVERSIONS: readonly (readonly [CustomFieldRecordType, CustomFieldRecordType])[] = [
  ['lead', 'contact'],
  ['lead', 'deal'],
  ['quote', 'order'],
  ['quote', 'invoice'],
  ['order', 'invoice'],
];

export const CUSTOM_FIELD_STORAGE_KINDS = [
  'text', 'textarea', 'number', 'date', 'boolean', 'select', 'multiselect', 'reference',
] as const;
export type CustomFieldStorageKind = (typeof CUSTOM_FIELD_STORAGE_KINDS)[number];

/** What the manager offers -> how it is stored. The storage kind is immutable; controls sharing one are interchangeable. */
export const CUSTOM_FIELD_CONTROLS = {
  short_text: { kind: 'text', label: 'Short Text' },
  long_text: { kind: 'textarea', label: 'Long Text' },
  email: { kind: 'text', label: 'Email' },
  phone: { kind: 'text', label: 'Phone' },
  url: { kind: 'text', label: 'Link' },
  number: { kind: 'number', label: 'Number' },
  currency: { kind: 'number', label: 'Currency' },
  percent: { kind: 'number', label: 'Percentage' },
  date: { kind: 'date', label: 'Date' },
  checkbox: { kind: 'boolean', label: 'Checkbox (Yes/No)' },
  dropdown: { kind: 'select', label: 'Dropdown' },
  radio: { kind: 'select', label: 'Radio Buttons' },
  searchable_dropdown: { kind: 'select', label: 'Searchable Dropdown' },
  checkbox_list: { kind: 'multiselect', label: 'Checkbox List' },
  multi_select: { kind: 'multiselect', label: 'Multi-Select Tags' },
  record_lookup: { kind: 'reference', label: 'Record Search' },
} as const satisfies Record<string, { kind: CustomFieldStorageKind; label: string }>;
export type CustomFieldControl = keyof typeof CUSTOM_FIELD_CONTROLS;

/** A dropdown with more options than this renders as the searchable one. */
export const CUSTOM_FIELD_SEARCHABLE_THRESHOLD = 15;

export const CUSTOM_FIELD_REFERENCE_TARGETS = ['contact', 'company', 'user', 'product', 'project'] as const;
export type CustomFieldReferenceTarget = (typeof CUSTOM_FIELD_REFERENCE_TARGETS)[number];

export const CUSTOM_FIELD_PLACEMENTS = ['custom_tab', 'own_tab', 'details'] as const;
export type CustomFieldPlacement = (typeof CUSTOM_FIELD_PLACEMENTS)[number];

export const CUSTOM_FIELD_ACCESS = ['everyone', 'restricted'] as const;
export type CustomFieldAccess = (typeof CUSTOM_FIELD_ACCESS)[number];

/** Opt-in surfaces per record. The record's own detail area and create form are always on. */
export const CUSTOM_FIELD_SURFACES: Record<CustomFieldRecordType, readonly string[]> = {
  lead: ['lead_list_column', 'lead_filters'],
  contact: ['contact_list_column', 'contact_filters', 'quote_customer_block', 'related_contact'],
  company: ['company_list_column', 'company_filters', 'quote_customer_block', 'related_contact'],
  deal: ['deal_pipeline_card'],
  quote: ['quote_list_column', 'quote_filters', 'quote_pdf', 'quote_public_page', 'quote_portal'],
  invoice: ['invoice_list_column', 'invoice_filters', 'invoice_pdf', 'invoice_pay_page'],
  order: ['order_list_column', 'order_filters', 'order_confirmation', 'delivery_note'],
  project: ['project_filters'],
  employee: ['employee_list_column', 'employee_filters'],
  property: ['property_filters', 'property_public_listing'],
};

/** Surfaces that leave the workspace. A restricted field can never carry one, and the server projects them by allowlist. */
export const CUSTOM_FIELD_PUBLIC_SURFACES = [
  'quote_customer_block', 'quote_pdf', 'quote_public_page', 'quote_portal',
  'invoice_pdf', 'invoice_pay_page', 'order_confirmation', 'delivery_note', 'property_public_listing',
] as const;

export const CUSTOM_FIELD_SURFACE_LABELS: Record<string, string> = {
  lead_list_column: 'Lead List Column',
  lead_filters: 'Lead Filters',
  contact_list_column: 'Contact List Column',
  contact_filters: 'Contact Filters',
  company_list_column: 'Company List Column',
  company_filters: 'Company Filters',
  quote_customer_block: "Quote's Customer Block",
  related_contact: 'On Related Contact',
  deal_pipeline_card: 'Pipeline Card',
  quote_list_column: 'Quote List Column',
  quote_filters: 'Quote Filters',
  quote_pdf: 'Quote PDF',
  quote_public_page: 'Public Quote Page',
  quote_portal: 'Customer Portal Page',
  invoice_list_column: 'Invoice List Column',
  invoice_filters: 'Invoice Filters',
  invoice_pdf: 'Printed Invoice',
  invoice_pay_page: 'Customer Pay Page',
  order_list_column: 'Order List Column',
  order_filters: 'Order Filters',
  order_confirmation: 'Order Confirmation',
  delivery_note: 'Delivery Note',
  project_filters: 'Project Filters',
  employee_list_column: 'Employee List Column',
  employee_filters: 'Employee Filters',
  property_filters: 'Property Filters',
  property_public_listing: 'Public Listing Page',
};

/** Stage gates. `before_stage:<stage>` (deal only) is also accepted. */
export const CUSTOM_FIELD_GATES: Record<CustomFieldRecordType, readonly string[]> = {
  lead: ['on_create', 'before_convert'],
  contact: ['on_create'],
  company: ['on_create'],
  deal: ['on_create', 'before_won'],
  quote: ['on_create', 'before_send'],
  order: ['on_create', 'before_confirm'],
  invoice: ['on_create', 'before_issue'],
  project: ['on_create'],
  employee: ['on_create'],
  property: ['on_create'],
};

export const CUSTOM_FIELD_GATE_LABELS: Record<string, string> = {
  on_create: 'On Create',
  before_convert: 'Before Converting',
  before_won: 'Before Marking Won',
  before_send: 'Before Sending',
  before_confirm: 'Before Confirming',
  before_issue: 'Before Issuing',
};

export const CUSTOM_FIELD_CONDITION_OPS = ['equals', 'not_equals', 'in', 'is_set', 'is_empty'] as const;
export type CustomFieldConditionOp = (typeof CUSTOM_FIELD_CONDITION_OPS)[number];

/** Built-in columns a condition may read, per record (`builtin:<name>`). */
export const CUSTOM_FIELD_CONDITION_BUILTINS: Record<CustomFieldRecordType, readonly string[]> = {
  lead: ['source', 'status'],
  contact: ['status'],
  company: ['industry', 'supplier_type'],
  deal: ['deal_type_id', 'stage'],
  quote: ['status'],
  invoice: ['status', 'document_type'],
  order: ['order_type', 'status'],
  project: ['status'],
  employee: ['employment_type'],
  property: ['property_type', 'transaction_type', 'listing_status'],
};

export const CUSTOM_FIELD_KEY_PATTERN = '^[a-z][a-z0-9_]{0,48}$';
export const CUSTOM_FIELD_OPTION_VALUE_PATTERN = '^[a-z0-9][a-z0-9_-]{0,63}$';
export const CUSTOM_FIELD_LIMITS = {
  activePerModule: 100,
  blobBytes: 65536,
  textChars: 5000,
  textareaChars: 20000,
  options: 500,
} as const;
