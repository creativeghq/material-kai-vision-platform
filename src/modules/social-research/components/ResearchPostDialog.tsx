import React, { useState } from 'react';
import { ExternalLink, Loader2, ScanSearch } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormSection } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import { socialResearchService, type ResearchPost } from '../socialResearchService';
import { getErrorMessage } from '@/utils/errorText';

const TRANSCRIPT_NOTE: Record<string, string> = {
  ai: 'Read from the words spoken in the video.',
  caption_fallback: 'No spoken words could be read, so this comes from the written caption only.',
};

export const ResearchPostDialog: React.FC<{ post: ResearchPost | null; onClose: () => void; onChanged: () => Promise<void> }> = ({ post, onClose, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!post) return;
    setBusy(true);
    try {
      await socialResearchService.decode(post.id);
    } catch (e) {
      toast({ title: 'Not decoded', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      await onChanged();
      setBusy(false);
    }
  };

  const decode = post?.decode_status === 'ok' ? post.decode : null;
  return (
    <Dialog open={!!post} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {post && (
          <>
            <DialogHeader>
              <DialogTitle>{post.author_handle ? `@${post.author_handle}` : `#${post.search_query ?? 'instagram'}`}</DialogTitle>
              <DialogDescription className="line-clamp-3">{post.caption ?? 'No caption.'}</DialogDescription>
              <a href={post.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                Open the post <ExternalLink className="h-3 w-3" />
              </a>
            </DialogHeader>

            <FormSection
              title="Breakdown"
              description="Why the post holds attention, and a template you can reuse. Uses platform credits."
              action={(
                <Button size="sm" variant={decode ? 'outline' : 'secondary'} onClick={() => void run()} disabled={busy}>
                  {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="mr-1.5 h-3.5 w-3.5" />}
                  {decode ? 'Run Again' : 'Break It Down'}
                </Button>
              )}
            >
              {post.decode_status === 'failed' && <p className="text-xs text-destructive">{post.decode_error ?? 'The last breakdown failed.'}</p>}
              {decode && (
                <div className="space-y-3 text-sm">
                  {post.transcript_method && TRANSCRIPT_NOTE[post.transcript_method] && (
                    <p className="text-xs text-muted-foreground">{TRANSCRIPT_NOTE[post.transcript_method]}</p>
                  )}
                  <div><p className="text-xs font-semibold text-muted-foreground">Hook · {decode.hook.technique}</p><p>{decode.hook.text}</p></div>
                  <div><p className="text-xs font-semibold text-muted-foreground">Tension</p><p>{decode.tension}</p></div>
                  <div><p className="text-xs font-semibold text-muted-foreground">Payoff</p><p>{decode.payoff}</p></div>
                  {decode.beats.length > 0 && (
                    <div><p className="text-xs font-semibold text-muted-foreground">Beats</p>
                      <ol className="list-decimal space-y-0.5 pl-5">{decode.beats.map((b, i) => <li key={i}>{b}</li>)}</ol></div>
                  )}
                  {decode.why_it_works.length > 0 && (
                    <div><p className="text-xs font-semibold text-muted-foreground">Why It Works</p>
                      <ul className="list-disc space-y-0.5 pl-5">{decode.why_it_works.map((b, i) => <li key={i}>{b}</li>)}</ul></div>
                  )}
                  <div className="border-l-2 border-[hsl(var(--accent-text))] pl-3">
                    <p className="text-xs font-semibold text-muted-foreground">Reusable Template</p>
                    <p className="whitespace-pre-wrap">{decode.reusable_template}</p>
                  </div>
                  {decode.limits && <p className="text-xs text-muted-foreground">{decode.limits}</p>}
                </div>
              )}
            </FormSection>

          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
