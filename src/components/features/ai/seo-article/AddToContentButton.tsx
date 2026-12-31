import { useState } from 'react';
import { Button } from '@/components/core/ui/button';
import { Loader2, Check } from 'lucide-react';
import type { AddResult } from '@/components/features/ai/seo-article/articleTypes';

/**
 * "Add to content" for one research row. Reports what happened on the button itself — an
 * insertion that silently does nothing is the reason people stop trusting the control.
 */
export function AddToContentButton({ snippet, onAdd, label = 'Add' }: {
  snippet: string;
  onAdd?: (snippet: string) => Promise<AddResult>;
  label?: string;
}) {
  const [state, setState] = useState<'idle' | 'busy' | AddResult>('idle');
  if (!onAdd) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-6 shrink-0 px-2 text-[11px]"
      disabled={state === 'busy' || state === 'inserted'}
      onClick={async () => {
        setState('busy');
        setState(await onAdd(snippet));
      }}
    >
      {state === 'busy' && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
      {state === 'inserted' && <Check className="mr-1 h-3 w-3" />}
      {state === 'inserted' ? 'Added'
        : state === 'exists' ? 'Already In'
          : state === 'failed' ? 'Could Not Add'
            : label}
    </Button>
  );
}
