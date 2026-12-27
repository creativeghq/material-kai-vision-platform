/** Filter definitions for the Inbox thread list. */
import {
  AlarmClock, Bot, BotOff, Building2, CalendarDays, CalendarPlus, CheckCheck, CircleCheck, CircleX, Clock, Hand, Mail, MailOpen,
  MessagesSquare, Phone, Route, ShoppingCart, Tag, UserRound, UserRoundCheck, UserX, Users,
} from 'lucide-react';
import { NONE_VALUE, optionsFromRows, type FilterGroupDef, type FilterOption } from '@/components/core/filters';
import type { InboxLabel, InboxThread } from '@/services/inboxApi';
import { whatsAppNumberLabel, type WhatsAppNumber } from '@/modules/messaging/services/messagingService';
import { WhatsAppIcon } from './components/ChannelIcon';
import { labelDot } from './inboxFormat';
import { inboxSourceKey, inboxSourceOptions } from './inboxSource';

export const threadWhatsAppAccount = (t: InboxThread) =>
  (t.metadata as { zernio_account_id?: string } | null)?.zernio_account_id ?? '';

export function buildInboxFilters(
  labels: InboxLabel[], threads: InboxThread[] = [], myUserId?: string, waNumbers: WhatsAppNumber[] = [],
  activeSource: string | null = null,
): FilterGroupDef[] {
  const labelOptions: FilterOption[] = labels.map((l) => ({ value: l.id, label: l.name, dot: labelDot(l.color) }));
  // A source filter narrows the loaded threads to itself, so the active one is kept on top of what is present.
  const present = new Set(threads.map(inboxSourceKey));
  const sourceOptions = inboxSourceOptions().filter((o) => present.has(o.value as never) || o.value === activeSource);
  return [
    {
      key: 'conversation', label: 'Conversation', icon: MessagesSquare,
      fields: [
        ...(sourceOptions.length > 1 || activeSource ? [{
          key: 'source', type: 'select' as const, label: 'Source', icon: Route,
          description: 'Where the conversation reached you — the door it came through, not just the app it replies on.',
          placeholder: 'All sources',
          options: sourceOptions,
          accessor: (t: InboxThread) => inboxSourceKey(t),
        }] : []),
        ...(waNumbers.length > 1 ? [{
          key: 'wa_number', type: 'select' as const, label: 'WhatsApp Number', icon: Phone,
          description: 'The business number the conversation is on.',
          placeholder: 'All numbers',
          options: waNumbers.map((n) => ({ value: n.zernio_account_id, label: whatsAppNumberLabel(n), icon: WhatsAppIcon })),
          accessor: threadWhatsAppAccount,
        }] : []),
        {
          // #342: an order read out of a conversation is the most actionable state a thread can
          // be in, so it is a first-class filter rather than something you find by scrolling.
          // Client-side (the intake lives in thread metadata, which list_threads returns).
          key: 'order_intake', type: 'multi', label: 'Order', icon: ShoppingCart,
          description: 'Conversations an order was read out of.',
          options: [
            { value: 'pending_review', label: 'Waiting for Approval', icon: Clock },
            { value: 'approved', label: 'Approved', icon: CircleCheck },
            { value: 'rejected', label: 'Dismissed', icon: CircleX },
          ],
          accessor: (t: InboxThread) => {
            const intake = (t.metadata as { order_intake?: { status?: string } } | null)?.order_intake;
            return intake?.status ? [intake.status] : [];
          },
        },
        {
          key: 'thread_type', type: 'multi', label: 'Type', icon: MessagesSquare,
          options: [
            { value: 'internal', label: 'Internal', icon: Users },
            { value: 'customer', label: 'Customer', icon: UserRound },
            { value: 'upstream', label: 'Dealer', icon: Building2 },
          ],
          accessor: (t: InboxThread) => t.thread_type,
        },
        {
          key: 'agent_state', type: 'multi', label: 'AI Assistant', icon: Bot,
          options: [
            { value: 'active', label: 'Handling', icon: Bot },
            { value: 'paused', label: 'Taken Over', icon: Hand },
            { value: 'off', label: 'Off', icon: BotOff },
          ],
          accessor: (t: InboxThread) => t.agent_state,
        },
        {
          key: 'unread', type: 'bool', label: 'Unread', icon: Mail,
          trueLabel: 'Unread only', falseLabel: 'Read only', trueIcon: Mail, falseIcon: MailOpen,
          accessor: (t: InboxThread) => !!t.unread,
        },
        {
          // A DIFFERENT question from Unread, and the one the mailbox could not previously ask:
          // a thread can be read and still owe the customer an answer. Derived server-side by
          // `inbox_thread_reply_state`; an unknown verdict is not "no".
          key: 'needs_reply', type: 'bool', label: 'Waiting on Us', icon: AlarmClock,
          description: 'The customer spoke last and nobody has answered.',
          trueLabel: 'Needs a reply', falseLabel: 'Answered', trueIcon: AlarmClock, falseIcon: CheckCheck,
          accessor: (t: InboxThread) => t.waiting_on === 'us',
        },
      ],
    },
    {
      key: 'people', label: 'Assignment', icon: UserRound,
      fields: [
        {
          key: 'assignee', type: 'multi', label: 'Assigned To', icon: UserRound,
          description: 'Who owns the conversation. Unassigned means nobody has picked it up.',
          options: [
            { value: NONE_VALUE, label: 'Unassigned', icon: UserX },
            ...optionsFromRows(threads, (t: InboxThread) => (t.assignee_name ? [t.assignee_name] : [])).map((o) => ({ ...o, icon: UserRound })),
          ],
          accessor: (t: InboxThread) => (t.assignee_name ? [t.assignee_name] : []),
        },
        ...(myUserId ? [{
          key: 'mine', type: 'bool' as const, label: 'Just Mine', icon: UserRoundCheck,
          description: 'Conversations assigned to you.',
          trueLabel: 'Assigned to Me', falseLabel: 'Not mine', trueIcon: UserRoundCheck, falseIcon: Users,
          accessor: (t: InboxThread) => t.assigned_user_id === myUserId,
        }] : []),
      ],
    },
    ...(labelOptions.length > 0 ? [{
      key: 'labels', label: 'Labels', icon: Tag,
      fields: [{
        key: 'label', type: 'multi' as const, label: 'Labels', icon: Tag,
        description: 'Conversations carrying any of the chosen labels.',
        options: labelOptions,
      }],
    }] : []),
    {
      key: 'dates', label: 'Dates', icon: CalendarDays,
      fields: [
        { key: 'last_message_at', type: 'dateRange', label: 'Last Message', icon: CalendarDays, accessor: (t: InboxThread) => t.last_message_at },
        { key: 'created_at', type: 'dateRange', label: 'Started', icon: CalendarPlus, accessor: (t: InboxThread) => t.created_at },
      ],
    },
  ];
}
