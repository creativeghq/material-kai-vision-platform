import { FIX_STATE_COPY, type FixListState } from '@/components/features/ai/seoFixState';
import { Button } from '@/components/core/ui/button';
import { Loader2, Undo2, Wand2, RefreshCw } from 'lucide-react';

/** The fixes that can be applied to one paragraph, each with its own button. */
export function ApplicableFixes({ state, applyingAnchor, onApply, canRevert, onRevert, onReanalyze, reanalyzing }: {
  state: FixListState;
  applyingAnchor: string | null;
  onApply: (fix: { anchor: string; suggestion: string }) => void;
  canRevert: boolean;
  onRevert: () => void;
  onReanalyze: () => void;
  reanalyzing: boolean;
}) {
  const fixes = state.kind === 'applicable' ? state.fixes : [];
  const empty = state.kind === 'applicable' ? null : FIX_STATE_COPY[state.kind];

  return (
    <div className="rounded-lg border border-hairline bg-card">
      <div className="flex items-start justify-between gap-2 border-b border-hairline px-3 py-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold">
            {empty ? empty.title : 'Fixes you can apply here'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {empty
              ? empty.body
              : 'Each rewrites only the paragraph shown — the rest of the article is untouched.'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Free, and it never touches the article body — so it is safe to press at any time,
              which is what makes "your analysis is stale" an answer rather than a dead end. */}
          <Button size="sm" variant="outline" onClick={onReanalyze} disabled={reanalyzing} className="gap-1.5">
            {reanalyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {reanalyzing ? 'Analysing' : 'Re-Analyse'}
          </Button>
          {canRevert && (
            <Button size="sm" variant="outline" onClick={onRevert} className="gap-1.5">
              <Undo2 className="h-3.5 w-3.5" />
              Revert Last
            </Button>
          )}
        </div>
      </div>

      {fixes.length > 0 && (
        <div className="divide-y divide-hairline">
          {fixes.map((fix) => {
            const busy = applyingAnchor === fix.anchor;
            return (
              <div key={fix.anchor} className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">{fix.suggestion}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {fix.description}
                    {fix.affectedSection ? ` · under “${fix.affectedSection}”` : ''}
                  </p>
                  {/* The words at stake. */}
                  <p className="mt-1.5 line-clamp-2 rounded-sm bg-surface-sunken px-2 py-1 text-[11px] text-muted-foreground">
                    {fix.anchor}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!applyingAnchor}
                  onClick={() => onApply({ anchor: fix.anchor as string, suggestion: fix.suggestion })}
                  className="shrink-0 gap-1.5"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                  {busy ? 'Preparing' : 'Preview Fix'}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
