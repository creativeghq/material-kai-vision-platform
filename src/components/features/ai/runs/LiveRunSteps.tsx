import React from 'react';
import { ArrowUpRight, Check, Loader2, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { workingLines } from './runDerivation';
import type { AgentRunState } from './runTypes';

/** The work of a turn while it happens: one plain list, each kind of step once. */
export const LiveRunSteps: React.FC<{
  run?: AgentRunState;
  /** Set when a specialist took the turn over. */
  handedTo?: string;
  timer: React.ReactNode;
  onOpen?: () => void;
}> = ({ run, handedTo, timer, onOpen }) => {
  const lines = run ? workingLines(run) : [];
  return (
    <div className="max-w-md space-y-2">
      <div className="flex items-center gap-2.5 text-sm">
        <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin text-[hsl(var(--accent-text))] motion-reduce:animate-none" />
        <span role="status" className="min-w-0 flex-1 truncate font-medium text-foreground">
          {handedTo ? `${handedTo} is working on it` : lines.length > 0 ? 'Working on it' : 'Reading your question'}
        </span>
        {timer}
        {onOpen && lines.length > 0 && (
          <button
            type="button"
            onClick={onOpen}
            title="See every step"
            aria-label="See every step"
            className="-my-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-surface-sunken hover:text-foreground"
          >
            <ArrowUpRight className="h-4 w-4" />
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <ul className="divide-y divide-hairline border-t border-hairline text-sm">
          {lines.slice(-5).map((line) => (
            <li key={line.title} className="flex items-center gap-2.5 py-2">
              <span className="min-w-0 flex-1">
                <span className={cn('block truncate', line.status === 'running' ? 'text-foreground' : 'text-muted-foreground')}>{line.title}</span>
                {line.detail && <span className="block truncate text-xs text-muted-foreground">{line.detail}</span>}
              </span>
              {line.status === 'running'
                ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="In progress" />
                : line.status === 'failed'
                  ? <X className="h-4 w-4 shrink-0 text-destructive" aria-label="Did not work" />
                  : <Check className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Done" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
