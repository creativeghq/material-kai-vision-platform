import React, { useState } from 'react';
import { ExternalLink, Loader2, MessagesSquare, ScanSearch } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormSection } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import { socialResearchService, type ResearchPost } from '../socialResearchService';
import { COMMENT_TAGS, COMMENT_TAG_LABELS, RESEARCH_PLATFORM_LABELS } from '../socialResearchVocabulary';
import { getErrorMessage } from '@/utils/errorText';

const TRANSCRIPT_NOTE: Record<string, string> = {
  captions: 'Read from the video\'s own captions.',
  ai: 'Read from a machine transcript of the audio.',
  caption_fallback: 'Nothing is spoken in this video, so this is read from the written caption only.',
};

export const ResearchPostDialog: React.FC<{ post: ResearchPost | null; onClose: () => void; onChanged: () => Promise<void> }> = ({ post, onClose, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState<'decode' | 'comments' | null>(null);

  const run = async (kind: 'decode' | 'comments') => {
    if (!post) return;
    setBusy(kind);
    try {
      if (kind === 'decode') await socialResearchService.decode(post.id);
      else await socialResearchService.comments(post.id);
    } catch (e) {
      toast({ title: kind === 'decode' ? 'Not decoded' : 'Comments not analysed', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      await onChanged();
      setBusy(null);
    }
  };

  const decode = post?.decode_status === 'ok' ? post.decode : null;
  const analysis = post?.comment_analysis_status === 'ok' ? post.comment_analysis : null;
  return (
    <Dialog open={!!post} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        {post && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {post.author_handle ? `@${post.author_handle}` : 'Post'}
                <Badge variant="neutral">{RESEARCH_PLATFORM_LABELS[post.platform]}</Badge>
              </DialogTitle>
              <DialogDescription className="line-clamp-3">{post.caption ?? 'No caption.'}</DialogDescription>
              <a href={post.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                Open the post <ExternalLink className="h-3 w-3" />
              </a>
            </DialogHeader>

            <FormSection
              title="Breakdown"
              description="Why the post holds attention, and a template you can reuse. Uses platform credits."
              action={(
                <Button size="sm" variant={decode ? 'outline' : 'secondary'} onClick={() => void run('decode')} disabled={busy !== null}>
                  {busy === 'decode' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="mr-1.5 h-3.5 w-3.5" />}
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

            <FormSection
              title="Comments"
              description="What the audience asks for, complains about and compares you with. Uses platform credits."
              action={(
                <Button size="sm" variant={analysis ? 'outline' : 'secondary'} onClick={() => void run('comments')} disabled={busy !== null}>
                  {busy === 'comments' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <MessagesSquare className="mr-1.5 h-3.5 w-3.5" />}
                  {analysis ? 'Run Again' : 'Read the Comments'}
                </Button>
              )}
            >
              {post.comment_analysis_status === 'failed' && <p className="text-xs text-destructive">{post.comment_analysis_error ?? 'The last analysis failed.'}</p>}
              {post.comment_analysis_status === 'no_comments' && <p className="text-xs text-muted-foreground">The post had no public comments to read.</p>}
              {analysis && (
                <div className="space-y-3 text-sm">
                  <p className="text-xs text-muted-foreground">
                    {analysis.sampled.toLocaleString()} comments read{analysis.unlabelled > 0 ? `, ${analysis.unlabelled.toLocaleString()} of them not classified` : ''}.
                  </p>
                  {COMMENT_TAGS.map((tag) => {
                    const t = analysis.tags[tag];
                    if (!t || t.count === 0) return null;
                    return (
                      <div key={tag}>
                        <p className="text-xs font-semibold text-muted-foreground">{COMMENT_TAG_LABELS[tag]} · {t.count.toLocaleString()}</p>
                        {t.themes.map((th, i) => (
                          <p key={i} className="mt-0.5">{th.label} <span className="text-muted-foreground">“{th.quote}”</span></p>
                        ))}
                      </div>
                    );
                  })}
                  {analysis.ideas.length > 0 && (
                    <div><p className="text-xs font-semibold text-muted-foreground">Content Ideas</p>
                      <ul className="list-disc space-y-0.5 pl-5">{analysis.ideas.map((b, i) => <li key={i}>{b}</li>)}</ul></div>
                  )}
                </div>
              )}
            </FormSection>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
