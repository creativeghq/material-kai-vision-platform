/** Open a social post — read it, finish it, send it. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, ScanText, Send, Trash2, CalendarClock, Save } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { supabaseConfig } from '@/config/apis/supabaseConfig';
import { formatDate } from '@/utils/datetime';
import { PlatformIcon, platformLabel } from '@/components/core/icons/PlatformIcon';
import { safeHref } from '@/utils/safeUrl';
import { edgeErrorMessage } from '@/utils/edgeError';
import { getErrorMessage } from '@/utils/errorText';
import { titleCoverProblems, type VideoPostRule } from '@/config/videoPostRules';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';

const SUPABASE_FUNCTIONS_URL = `${supabaseConfig.projectUrl}/functions/v1`;

interface ChannelRule extends VideoPostRule {
  max_chars: number | null;
  visible_chars: number | null;
  hashtag_limit: number | null;
  links_clickable: boolean | null;
}

export interface EditableAccount {
  id: string;
  platform: string;
  handle: string | null;
}

interface FullPost {
  id: string;
  workspace_id: string;
  platform: string;
  caption: string | null;
  hashtags: string[] | null;
  image_urls: string[] | null;
  video_url: string | null;
  image_alts: Record<string, string> | null;
  video_title: string | null;
  cover_words: string | null;
  status: string;
  scheduled_at: string | null;
  published_at: string | null;
  social_account_id: string | null;
  metadata: { platform_post_url?: string | null; hashtag_check?: { note?: string; counts?: { tag: string; posts: number | null }[] } | null } | null;
}

/** `2026-09-06T14:30` — what <input type="datetime-local"> wants, in the OPERATOR's clock.
 *  Never `toISOString().slice(0,16)`: that is UTC, and a Greek evening becomes the wrong day. */
function toLocalDateTimeInput(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const SocialPostEditorDialog: React.FC<{
  postId: string | null;
  accounts: EditableAccount[];
  onClose: () => void;
  /** Reload the list — the row's caption, status and time all change from in here. */
  onChanged: () => void;
}> = ({ postId, accounts, onClose, onChanged }) => {
  const { toast } = useToast();
  const [post, setPost] = useState<FullPost | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<null | 'save' | 'publish' | 'schedule' | 'delete' | 'describe'>(null);
  const [caption, setCaption] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [alts, setAlts] = useState<Record<string, string>>({});
  const [videoTitle, setVideoTitle] = useState('');
  const [coverWords, setCoverWords] = useState('');
  const [accountId, setAccountId] = useState<string>('');
  const [when, setWhen] = useState<string>('');

  useEffect(() => {
    if (!postId) { setPost(null); return; }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const { data, error } = await supabase
        .from('social_posts')
        .select('id, workspace_id, platform, caption, hashtags, image_urls, image_alts, video_url, video_title, cover_words, status, scheduled_at, published_at, social_account_id, metadata')
        .eq('id', postId)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        toast({ title: 'Could not open the post', description: error?.message, variant: 'destructive' });
        setLoading(false);
        onClose();
        return;
      }
      const row = data as unknown as FullPost;
      setPost(row);
      setCaption(row.caption ?? '');
      setHashtags((row.hashtags ?? []).join(' '));
      setAlts(row.image_alts ?? {});
      setVideoTitle(row.video_title ?? '');
      setCoverWords(row.cover_words ?? '');
      setWhen(toLocalDateTimeInput(row.scheduled_at));
      // Pre-pick the account it was drafted against, else the first one that can carry this
      // platform. Making the operator choose again for a one-account workspace is noise.
      const sameKind = accounts.filter((a) => a.platform === row.platform);
      setAccountId(row.social_account_id ?? sameKind[0]?.id ?? '');
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [postId, accounts, onClose, toast]);

  const editable = !!post && post.status !== 'published';
  const eligibleAccounts = useMemo(
    () => accounts.filter((a) => !post || a.platform === post.platform),
    [accounts, post],
  );
  const [rule, setRule] = useState<ChannelRule | null>(null);
  useEffect(() => {
    if (!post) { setRule(null); return; }
    let cancelled = false;
    void supabase.from('channel_writing_rules')
      .select('label, max_chars, visible_chars, hashtag_limit, links_clickable, video_min_seconds, video_max_seconds, photo_reel_seconds, title_max_chars, title_subject_chars, cover_max_words')
      .eq('channel', post.platform).eq('is_active', true).maybeSingle()
      .then(({ data }) => { if (!cancelled) setRule((data as ChannelRule | null) ?? null); });
    return () => { cancelled = true; };
  }, [post]);
  const limit = rule?.max_chars ?? undefined;
  // Hashtags ride along in the caption on every platform we post to, so the count has to include
  // them or the editor says 190/280 for a tweet the platform then refuses.
  const composed = [caption.trim(), hashtags.trim()].filter(Boolean).join('\n\n');
  const overLimit = !!limit && composed.length > limit;

  const parsedTags = useMemo(
    () => hashtags.split(/[\s,]+/).map((t) => t.trim().replace(/^#/, '')).filter(Boolean),
    [hashtags],
  );
  const tooManyTags = rule?.hashtag_limit != null && parsedTags.length > rule.hashtag_limit;
  const firstLine = caption.trim().split('\n')[0] ?? '';
  const cutAt = rule?.visible_chars ?? null;
  const hasLink = rule?.links_clickable === false && /https?:\/\/\S+/i.test(caption);

  const hasTitle = !!post?.video_url && post.platform === 'youtube';
  const titleProblems = hasTitle ? titleCoverProblems(videoTitle, coverWords, rule) : [];
  const tagPosts = new Map((post?.metadata?.hashtag_check?.counts ?? []).map((c) => [c.tag.toLowerCase(), c.posts]));
  const measuredTags = parsedTags.flatMap((t) => { const n = tagPosts.get(t.toLowerCase()); return n == null ? [] : [`#${t} ${n.toLocaleString()} posts`]; });

  const save = useCallback(async (): Promise<boolean> => {
    if (!post) return false;
    const { error } = await supabase
      .from('social_posts')
      .update({
        caption: caption.trim() || null, hashtags: parsedTags, image_alts: alts,
        ...(hasTitle ? { video_title: videoTitle.trim() || null, cover_words: coverWords.trim() || null } : {}),
      })
      .eq('id', post.id);
    if (error) {
      toast({ title: 'Could not save', description: error.message, variant: 'destructive' });
      return false;
    }
    return true;
  }, [post, caption, parsedTags, alts, hasTitle, videoTitle, coverWords, toast]);

  const describe = async () => {
    if (!post) return;
    setBusy('describe');
    try {
      if (!(await save())) return;
      const { data, error } = await supabase.functions.invoke('generate-social-content', { body: { action: 'describe_images', post_id: post.id } });
      if (error) throw new Error(await edgeErrorMessage(error));
      if (data?.success === false) throw new Error(data.error);
      setAlts(data.image_alts ?? {});
      toast({ title: data.written ? 'Descriptions written' : 'Every picture already has one', description: data.written ? 'Read them before you publish.' : undefined });
    } catch (e: unknown) {
      toast({ title: 'Could not describe the pictures', description: getErrorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  /** Save, then hand the post to zernio-api — the same path the agent publishes through. */
  const runSend = useCallback(async (action: 'publish_now' | 'schedule') => {
    if (!post) return;
    if (!accountId) {
      toast({ title: 'Pick an account', description: `Connect or choose a ${platformLabel(post.platform)} account first.`, variant: 'destructive' });
      return;
    }
    setBusy(action === 'publish_now' ? 'publish' : 'schedule');
    try {
      // Save FIRST. Publishing sends whatever is STORED on the row, so an unsaved edit would go
      // out as the old caption while the screen showed the new one.
      if (!(await save())) return;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');
      const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/zernio-api`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          post_id: post.id,
          social_account_id: accountId,
          workspace_id: post.workspace_id,
          // Sent as a real instant. `when` is a local wall-clock string with no zone, so the
          // browser is the only place that knows which zone the operator meant.
          ...(action === 'schedule' ? { scheduled_at: new Date(when).toISOString() } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) throw new Error(json?.error || `${action} failed (${res.status})`);
      toast({
        title: action === 'publish_now' ? 'Published' : 'Scheduled',
        description: action === 'publish_now'
          ? `Sent to ${platformLabel(post.platform)}.`
          : `Queued for ${formatDate(new Date(when).toISOString(), { withTime: true })}.`,
      });
      onChanged();
      onClose();
    } catch (e: unknown) {
      toast({
        title: action === 'publish_now' ? 'Could not publish' : 'Could not schedule',
        description: getErrorMessage(e),
        variant: 'destructive',
      });
    } finally {
      setBusy(null);
    }
  }, [post, accountId, when, save, toast, onChanged, onClose]);

  if (!postId) return null;

  return (
    <Dialog open={!!postId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {post && <PlatformIcon platform={post.platform} className="h-4 w-4" />}
            {post ? `${platformLabel(post.platform)} post` : 'Post'}
            {post && <Badge variant="neutral" className="capitalize">{post.status}</Badge>}
          </DialogTitle>
          <DialogDescription>
            {post?.status === 'published'
              ? `Published ${post.published_at ? formatDate(post.published_at, { withTime: true }) : ''} — this is what went out.`
              : 'Edit the copy, then publish it now or put it in the queue.'}
          </DialogDescription>
        </DialogHeader>

        {loading || !post ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="space-y-4">
            {((!editable && !!post.image_urls?.length) || post.video_url) && (
              <div className="flex flex-wrap gap-2">
                {!editable && (post.image_urls ?? []).map((u, i) => (
                  <img key={i} src={u} alt={alts[u] || `Attachment ${i + 1}`} className="h-24 w-24 rounded-sm border border-hairline object-cover" />
                ))}
                {post.video_url && (
                  <video src={post.video_url} controls className="h-24 rounded-sm border border-hairline" />
                )}
              </div>
            )}

            {editable && !!post.image_urls?.length && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">Picture Descriptions</p>
                  <Button variant="outline" size="sm" disabled={!!busy || post.image_urls.every((u) => alts[u]?.trim())} onClick={() => void describe()}>
                    {busy === 'describe' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanText className="h-4 w-4" />}
                    Write Descriptions
                  </Button>
                </div>
                {post.image_urls.map((u, i) => (
                  <div key={u} className="flex items-center gap-2">
                    <img src={u} alt="" className="h-12 w-12 shrink-0 rounded-sm border border-hairline object-cover" />
                    <Input
                      aria-label={`Description of picture ${i + 1}`} value={alts[u] ?? ''} maxLength={400} placeholder="What is in the picture?"
                      onChange={(e) => setAlts((prev) => ({ ...prev, [u]: e.target.value }))}
                    />
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">Read aloud to people who cannot see the picture, and by search. Writing them uses credits.</p>
              </div>
            )}

            {hasTitle && (
              <div>
                <FormGrid cols={2}>
                  <FormField label="Video Title" optional hint={rule?.title_max_chars ? `${[...videoTitle.trim()].length} / ${rule.title_max_chars}. Empty: the first line of the caption is used.` : undefined}>
                    <Input value={videoTitle} disabled={!editable} maxLength={100} onChange={(e) => setVideoTitle(e.target.value)} />
                  </FormField>
                  <FormField label="Words on the Cover" optional hint="Checked against the title. The cover picture itself is made in Creative Studio.">
                    <Input value={coverWords} disabled={!editable} onChange={(e) => setCoverWords(e.target.value)} />
                  </FormField>
                </FormGrid>
                {titleProblems.map((p) => <p key={p} className="mt-1 text-xs text-[hsl(var(--warning))]">{p}</p>)}
              </div>
            )}

            <div>
              <Label htmlFor="social-post-caption" className="text-xs text-muted-foreground">Caption</Label>
              <Textarea
                id="social-post-caption"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                disabled={!editable}
                rows={6}
                className="mt-1"
              />
              <p className={`mt-1 text-xs tabular-nums ${overLimit ? 'text-[hsl(var(--error))]' : 'text-muted-foreground'}`}>
                {composed.length}{limit ? ` / ${limit}` : ''} characters
                {overLimit ? ` — ${platformLabel(post.platform)} will reject this.` : ''}
              </p>
              {cutAt != null && firstLine.length > cutAt && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Readers see «{firstLine.slice(0, cutAt)}…» before “more”. Put the point in the first {cutAt} characters.
                </p>
              )}
              {hasLink && (
                <p className="mt-1 text-xs text-[hsl(var(--warning))]">
                  Links in a {platformLabel(post.platform)} caption are not clickable. Point to the link in your bio instead.
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="social-post-hashtags" className="text-xs text-muted-foreground">Hashtags</Label>
              <Input
                id="social-post-hashtags"
                value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
                disabled={!editable}
                placeholder="renovation thessaloniki interiors"
                className="mt-1 font-mono text-xs"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Space or comma separated. The leading # is added for you.
                {rule?.hashtag_limit != null && (
                  <span className={tooManyTags ? 'text-[hsl(var(--error))]' : ''}>
                    {' '}{parsedTags.length} / {rule.hashtag_limit}{tooManyTags ? ` — ${platformLabel(post.platform)} allows ${rule.hashtag_limit}; publishing will be refused.` : ''}
                  </span>
                )}
              </p>
              {(measuredTags.length > 0 || post.metadata?.hashtag_check?.note) && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {measuredTags.length > 0 ? `Measured on Instagram: ${measuredTags.join(', ')}.` : post.metadata?.hashtag_check?.note}
                </p>
              )}
            </div>

            {editable && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="social-post-account" className="text-xs text-muted-foreground">Post As</Label>
                  <Select value={accountId} onValueChange={setAccountId}>
                    <SelectTrigger id="social-post-account" className="mt-1">
                      <SelectValue placeholder={eligibleAccounts.length ? 'Choose an account…' : `No ${platformLabel(post.platform)} account connected`} />
                    </SelectTrigger>
                    <SelectContent>
                      {eligibleAccounts.map((a) => (
                        <SelectItem key={a.id} value={a.id}>{a.handle || platformLabel(a.platform)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="social-post-when" className="text-xs text-muted-foreground">Schedule for</Label>
                  <Input
                    id="social-post-when"
                    type="datetime-local"
                    value={when}
                    onChange={(e) => setWhen(e.target.value)}
                    className="mt-1"
                  />
                </div>
              </div>
            )}

            {post.metadata?.platform_post_url && (
              <a
                href={safeHref(post.metadata.platform_post_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              >
                View on {platformLabel(post.platform)} <ExternalLink className="h-3 w-3" />
              </a>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3">
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                disabled={!!busy}
                onClick={async () => {
                  if (!confirm('Delete this post? This cannot be undone.')) return;
                  setBusy('delete');
                  const { error } = await supabase.from('social_posts').delete().eq('id', post.id);
                  setBusy(null);
                  if (error) {
                    toast({ title: 'Could not delete', description: error.message, variant: 'destructive' });
                    return;
                  }
                  toast({ title: 'Post deleted' });
                  onChanged();
                  onClose();
                }}
              >
                {busy === 'delete' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                Delete
              </Button>

              {editable && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!!busy || overLimit}
                    onClick={async () => {
                      setBusy('save');
                      const ok = await save();
                      setBusy(null);
                      if (ok) { toast({ title: 'Saved' }); onChanged(); }
                    }}
                  >
                    {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Save
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!!busy || overLimit || !accountId}
                    onClick={() => void runSend('schedule')}
                  >
                    {busy === 'schedule' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
                    Schedule
                  </Button>
                  <Button
                    size="sm"
                    disabled={!!busy || overLimit || !accountId}
                    onClick={() => void runSend('publish_now')}
                  >
                    {busy === 'publish' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Publish Now
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default SocialPostEditorDialog;
