import type { InboxSourceKey } from './inboxSource';

export type InboxMode = 'all' | 'platform' | 'whatsapp' | 'gmail' | 'viber';
export type InboxFolder = 'starred' | 'sent' | 'drafts';

export const INBOX_MODES: Array<{ key: InboxMode; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'platform', label: 'Platform' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'gmail', label: 'Gmail' },
  { key: 'viber', label: 'Viber' },
];

const MODE_CHANNELS: Record<InboxMode, string[]> = {
  all: [],
  platform: ['email', 'internal', 'social'],
  whatsapp: ['whatsapp'],
  gmail: [],
  viber: [],
};

const MODE_SOURCES: Record<InboxMode, InboxSourceKey[] | null> = {
  all: null,
  platform: ['public_profile', 'lead_form', 'email', 'social_dm', 'social_comments', 'customer', 'dealer', 'team'],
  whatsapp: [],
  gmail: [],
  viber: [],
};

/** Operator only: Gmail until Google verification lets tenants connect it, Viber because it is one person's phone. */
const OPERATOR_MODES: InboxMode[] = ['gmail', 'viber'];

/** Modes with their own panes, which the platform thread list does not serve. */
export const isExternalMode = (mode: InboxMode) => OPERATOR_MODES.includes(mode);

export function visibleModes(isOperator: boolean) {
  return INBOX_MODES.filter((m) => isOperator || !OPERATOR_MODES.includes(m.key));
}

export function parseInboxMode(raw: string | null | undefined, isOperator = false): InboxMode {
  if (raw === 'gmail' || raw === 'viber') return isOperator ? raw : 'all';
  return raw === 'platform' || raw === 'whatsapp' ? raw : 'all';
}

export function modeChannels(mode: InboxMode): string[] {
  return MODE_CHANNELS[mode];
}

/** The sources a mode's sidebar lists; `null` is every source. */
export function modeSources(mode: InboxMode): InboxSourceKey[] | null {
  return MODE_SOURCES[mode];
}
