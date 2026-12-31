import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Database, FileText, Inbox, Palette, Target } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { HubIconTile } from '@/components/core/hub';
import { PRODUCT_BROWSE_ANY, type Capability } from '@/auth/capabilities';
import { usePermissions } from '@/hooks/usePermissions';
import { INBOX_LINK } from './officeLinks';

const STARTS: Array<{ icon: LucideIcon; label: string; to: string; needs?: readonly Capability[] }> = [
  { icon: FileText, label: 'Prepare a quote', to: '/agent-hub?q=Help%20me%20prepare%20a%20quote%20for%20a%20customer', needs: ['quotes.use'] },
  { icon: Database, label: 'Browse the catalogue', to: '/discover', needs: PRODUCT_BROWSE_ANY },
  { icon: Target, label: 'Compare products', to: '/compare' },
  { icon: Palette, label: 'Build a moodboard', to: '/moodboard' },
  { icon: Inbox, label: 'Open the inbox', to: INBOX_LINK, needs: ['inbox.use'] },
  { icon: BookOpen, label: 'Read the knowledge base', to: '/knowledge-base' },
];

/** The jobs people come here to start, one press each. */
export const StartStrip: React.FC = () => {
  const { can } = usePermissions();
  return (
  <nav aria-label="Start something" className="grid grid-cols-[repeat(auto-fill,minmax(min(11rem,100%),1fr))] gap-2">
    {STARTS.filter((s) => !s.needs || s.needs.some(can)).map((s) => (
      <Link key={s.to} to={s.to} className="flex min-h-[3.25rem] items-center gap-3 rounded-2xl bg-card py-2 pl-2.5 pr-3 text-sm transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <HubIconTile icon={s.icon} />
        <span className="min-w-0 leading-snug">{s.label}</span>
      </Link>
    ))}
  </nav>
  );
};
