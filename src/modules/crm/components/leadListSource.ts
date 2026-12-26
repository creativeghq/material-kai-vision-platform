import type React from 'react';

import {
  LEAD_STATUSES, LEAD_STATUS_LABEL, LEAD_STATUS_VARIANT, type LeadStatus,
} from '@/modules/crm/leadVocabulary';
import type { Lead } from '@/services/crmLeadsService';

/** A row of the leads list. A `Lead` is one; so is a property enquiry. */
export type ListedLead = Omit<Lead, 'status' | 'source'> & { status: string; source: string };

export interface LeadStatusOption {
  value: string;
  label: string;
  variant: 'info' | 'warning' | 'success' | 'neutral';
  open: boolean;
}

/** What another module passes to `LeadsPanel` to list its own leads in it. */
export interface LeadListSource {
  /** Keeps this list's remembered filters apart from the CRM's. */
  key: string;
  statuses: readonly LeadStatusOption[];
  canEdit: boolean;
  emptyText: string;
  /** Keep it stable: a new function reloads the list. */
  list: (workspaceId: string) => Promise<ListedLead[]>;
  setStatus: (lead: ListedLead, to: string) => Promise<void>;
  remove: (lead: ListedLead) => Promise<void>;
  open: (lead: ListedLead) => void;
  interestHeader: string;
  interest: (lead: ListedLead) => React.ReactNode;
  rowActions: (lead: ListedLead) => React.ReactNode;
  newAction?: React.ReactNode;
  toolbar?: React.ReactNode;
  summary: (leads: ListedLead[]) => React.ReactNode;
}

const OPEN: ReadonlySet<LeadStatus> = new Set(['new', 'contacted', 'quoted']);

export const CRM_LEAD_STATUSES: readonly LeadStatusOption[] = LEAD_STATUSES.map((s) => ({
  value: s, label: LEAD_STATUS_LABEL[s], variant: LEAD_STATUS_VARIANT[s], open: OPEN.has(s),
}));
