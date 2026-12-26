/** My Profile's sections — ONE declaration, read by the page that renders it. */
import {
  BadgeCheck, Building2, CalendarCheck, Coins, CreditCard, FileText, Globe, KeyRound, LayoutGrid,
  GraduationCap, Plug, ReceiptText, Share2, Star, Truck, User, Users, Webhook,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { HubSectionGroup } from '@/components/core/hub/HubSectionTabs';

export type ProfileTabId =
  | 'profile' | 'ambassador' | 'schedule' | 'reviews'
  | 'subscription' | 'credits' | 'billing' | 'documents'
  | 'social-accounts' | 'websites' | 'keys' | 'webhooks'
  | 'team' | 'modules' | 'agent-lessons' | 'supplier-portal';

export type ProfileGroupId = 'account' | 'connections' | 'workspace';
export type ProfileGateId = 'team' | 'modules' | 'supplierPortal' | 'agentLessons';

export interface ProfileSection {
  /** The `?tab=` key — the external contract. Notification `action_url`s spell these. */
  value: ProfileTabId;
  label: string;
  icon: LucideIcon;
  group?: ProfileGroupId;
  /** The pane the page opens on. Exactly one section carries it. */
  landing?: boolean;
  /** Hidden unless the page answers yes. On the SECTION, so every reader applies the same gate. */
  gate?: ProfileGateId;
}

export const PROFILE_SECTION_GROUPS = {
  account: 'Account & Billing',
  connections: 'Connections',
  workspace: 'Workspace',
} as const;

export const PROFILE_SECTIONS: readonly ProfileSection[] = [
  { value: 'profile', label: 'Profile', icon: User, landing: true },
  { value: 'ambassador', label: 'Ambassador', icon: BadgeCheck },
  { value: 'schedule', label: 'Schedule', icon: CalendarCheck },
  { value: 'reviews', label: 'Reviews', icon: Star },

  { value: 'subscription', label: 'Subscription', icon: CreditCard, group: 'account' },
  { value: 'credits', label: 'Credits', icon: Coins, group: 'account' },
  { value: 'billing', label: 'Billing', icon: FileText, group: 'account' },
  { value: 'documents', label: 'My Account', icon: ReceiptText, group: 'account' },

  { value: 'social-accounts', label: 'Social Accounts', icon: Share2, group: 'connections' },
  { value: 'websites', label: 'Websites', icon: Globe, group: 'connections' },
  { value: 'keys', label: 'Keys', icon: KeyRound, group: 'connections' },
  { value: 'webhooks', label: 'Webhooks', icon: Webhook, group: 'connections' },

  { value: 'team', label: 'Team', icon: Users, group: 'workspace', gate: 'team' },
  { value: 'modules', label: 'Modules', icon: LayoutGrid, group: 'workspace', gate: 'modules' },
  { value: 'agent-lessons', label: 'Agent Lessons', icon: GraduationCap, group: 'workspace', gate: 'agentLessons' },
  { value: 'supplier-portal', label: 'Supplier Portal', icon: Truck, group: 'workspace', gate: 'supplierPortal' },
];

export const DEFAULT_PROFILE_TAB: ProfileTabId = 'profile';
export const PROFILE_TAB_IDS: readonly ProfileTabId[] = PROFILE_SECTIONS.map((s) => s.value);

export type ProfileGates = Record<ProfileGateId, boolean>;

const GROUP_ICONS: Record<ProfileGroupId, LucideIcon> = { account: CreditCard, connections: Plug, workspace: Building2 };

/** The four tabs with the sections this person may open. A group nothing survives in is dropped. */
export function profileSectionGroups(gates: ProfileGates): HubSectionGroup[] {
  const open = PROFILE_SECTIONS.filter((s) => !s.gate || gates[s.gate]);
  const pick = (group?: ProfileGroupId) => open
    .filter((s) => s.group === group)
    .map((s) => ({ id: s.value, label: s.label, icon: s.icon }));
  return [
    { label: 'Profile', icon: User, items: pick() },
    ...(Object.keys(PROFILE_SECTION_GROUPS) as ProfileGroupId[])
      .map((g) => ({ label: PROFILE_SECTION_GROUPS[g], icon: GROUP_ICONS[g], items: pick(g) })),
  ].filter((g) => g.items.length > 0);
}
