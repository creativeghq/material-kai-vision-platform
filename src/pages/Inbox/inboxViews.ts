import { AlarmClock, Archive, CheckCheck, FilePen, Inbox as InboxIcon, MailOpen, Send, Star, type LucideIcon } from 'lucide-react';
import type { InboxFolder } from './inboxModes';

/** `done` is the Inbox narrowed to finished conversations; the rest are the views `goToView` knows. */
export type InboxNavView = 'all' | 'unread' | 'followup' | 'done' | 'archived' | InboxFolder;

/** The one list of mailbox views: the folder menu on a computer, the drawer on a phone. */
export const INBOX_VIEWS: Array<{ id: InboxNavView; label: string; icon: LucideIcon }> = [
  { id: 'all', label: 'Inbox', icon: InboxIcon },
  { id: 'unread', label: 'Unread', icon: MailOpen },
  { id: 'followup', label: 'Follow Up', icon: AlarmClock },
  { id: 'done', label: 'Done', icon: CheckCheck },
  { id: 'starred', label: 'Starred', icon: Star },
  { id: 'drafts', label: 'Drafts', icon: FilePen },
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'archived', label: 'Archived', icon: Archive },
];
