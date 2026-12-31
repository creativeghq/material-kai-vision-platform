import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MessageSquare, Send } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import type { Capability } from '@/auth/capabilities';
import { usePermissions } from '@/hooks/usePermissions';

/** What people ask from each area. The first matching prefix wins. */
const SUGGESTIONS: Array<{ prefix: string; asks: string[] }> = [
  { prefix: '/finance', asks: ['Who owes me money?', 'What do I pay this month?', 'What is my VAT this quarter?'] },
  { prefix: '/quotes', asks: ['Which quote should I chase first?', 'Prepare a quote', 'Which quotes expire soon?'] },
  { prefix: '/crm', asks: ['Who should I call today?', 'Which deals are stuck?', 'Find a company'] },
  { prefix: '/projects', asks: ['Which projects are late?', 'What is due this week?', 'Summarise my projects'] },
  { prefix: '/websites', asks: ['What should I fix first?', 'Which searches find us?', 'Write an article'] },
  { prefix: '/hr', asks: ['Who is off this week?', 'Whose documents expire soon?', 'Summarise attendance'] },
  { prefix: '/warehouse', asks: ['What is low in stock?', 'What arrives this week?', 'Find a product in stock'] },
];

/** Everywhere else, only what this person's role can be answered on. */
const DEFAULT_ASKS: Array<{ ask: string; needs?: Capability }> = [
  { ask: 'What needs me today?' },
  { ask: 'Who owes me money?', needs: 'finance.operate' },
  { ask: 'Prepare a quote', needs: 'quotes.use' },
  { ask: 'What is low in stock?', needs: 'warehouse.manage' },
  { ask: 'Who is off this week?', needs: 'hr.view' },
];

/** ASK JARVIS: the bar that closes every page. Hands the question to the Agent Hub. */
export const AskJarvisBar: React.FC = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [text, setText] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  if (!can('agent.use') || pathname.startsWith('/agent-hub') || pathname.startsWith('/inbox')) return null;

  const asks = SUGGESTIONS.find((s) => pathname.startsWith(s.prefix))?.asks
    ?? DEFAULT_ASKS.filter((a) => !a.needs || can(a.needs)).slice(0, 3).map((a) => a.ask);
  const ask = (q: string) => navigate(`/agent-hub?q=${encodeURIComponent(q)}`);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    if (q) ask(q);
    else inputRef.current?.focus();
  };

  return (
    <section aria-label="Ask JARVIS" className="jarvis-bar page-lower page-gutter py-6">
      <form
        onSubmit={submit}
        className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-hairline bg-card py-2 pl-4 pr-2.5 focus-within:border-primary sm:pl-5"
      >
        <label htmlFor="ask-jarvis" className="text-sm font-semibold text-[hsl(var(--accent-text))]">JARVIS</label>
        <input
          id="ask-jarvis"
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={pathname === '/' ? 'Ask, or search by code, brand or barcode' : 'Ask, or say what you want done'}
          autoComplete="off"
          className="h-11 min-w-0 flex-[1_1_8rem] bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
        />
        <Button type="submit" className="lg:order-last"><Send className="h-4 w-4" />Send</Button>
        <div className="flex w-full gap-2 overflow-x-auto pb-1 lg:w-auto lg:pb-0">
          {asks.map((q) => (
            <Button key={q} type="button" variant="outline" className="shrink-0 font-normal text-muted-foreground" onClick={() => ask(q)}>
              <MessageSquare className="h-4 w-4" />{q}
            </Button>
          ))}
        </div>
      </form>
    </section>
  );
};
