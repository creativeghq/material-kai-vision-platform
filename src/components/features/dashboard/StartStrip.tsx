import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Database, FileText, Inbox, Palette, Target } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { INBOX_LINK } from './officeLinks';

const STARTS = [
  { icon: FileText, label: 'Prepare a quote', to: '/agent-hub?q=Help%20me%20prepare%20a%20quote%20for%20a%20customer' },
  { icon: Database, label: 'Browse the catalogue', to: '/discover' },
  { icon: Target, label: 'Compare products', to: '/compare' },
  { icon: Palette, label: 'Build a moodboard', to: '/moodboard' },
  { icon: Inbox, label: 'Open the inbox', to: INBOX_LINK },
  { icon: BookOpen, label: 'Read the knowledge base', to: '/knowledge-base' },
];

/** The jobs people come here to start, one press each. */
export const StartStrip: React.FC = () => (
  <nav aria-label="Start something" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
    {STARTS.map((s) => (
      <Button key={s.to} asChild variant="outline" className="shrink-0">
        <Link to={s.to}><s.icon className="h-4 w-4" />{s.label}</Link>
      </Button>
    ))}
  </nav>
);
