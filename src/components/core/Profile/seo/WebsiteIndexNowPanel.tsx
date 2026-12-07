import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Loader2, Send, ShieldCheck, Zap } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { userWebsitesService, type IndexNowState, type IndexNowSubmission, type UserWebsite } from '@/services/userWebsitesService';
import { timeAgo } from '@/utils/datetime';

const OUTCOME: Record<IndexNowSubmission['outcome'], { label: string; variant: 'success' | 'warning' | 'error' }> = {
  accepted: { label: 'Accepted', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'warning' },
  failed: { label: 'Failed', variant: 'error' },
};
const TRIGGER: Record<IndexNowSubmission['trigger'], string> = { publish: 'On Publish', manual: 'Manual', agent: 'Agent' };

/** Website → Site Health → IndexNow: serve the key file, verify it, and see every ping and its answer. */
export const WebsiteIndexNowPanel: React.FC<{ website: UserWebsite }> = ({ website }) => {
  const { toast } = useToast();
  const [state, setState] = useState<IndexNowState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'verify' | 'submit' | null>(null);
  const [urls, setUrls] = useState('');
  const currentId = useRef(website.id);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await userWebsitesService.indexNow(website.id);
      if (currentId.current === website.id) setState(s);
    } catch (e) {
      if (currentId.current === website.id) setError(e instanceof Error ? e.message : String(e));
    }
  }, [website.id]);
  useEffect(() => {
    currentId.current = website.id;
    setState(null);
    void load();
  }, [load, website.id]);

  const verify = async () => {
    setBusy('verify');
    try {
      const s = await userWebsitesService.indexNow(website.id, 'verify');
      setState(s);
      toast(s.verified_at
        ? { title: 'Key file verified', description: 'Published articles are now announced to IndexNow.' }
        : { title: 'Not verified', description: s.verify_error ?? 'The key file could not be read.', variant: 'destructive' });
    } catch (e) {
      toast({ title: 'Could not verify', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    const list = urls.split(/\s+/).map((u) => u.trim()).filter(Boolean);
    if (!list.length) return;
    setBusy('submit');
    try {
      const s = await userWebsitesService.indexNow(website.id, 'submit', list);
      setState(s);
      const r = s.result;
      const skipped = r?.skipped.length ? ` ${r.skipped.length} skipped (${r.skipped[0].why}).` : '';
      if (r?.outcome === 'accepted') {
        toast({ title: `${r.submitted.length} URL${r.submitted.length === 1 ? '' : 's'} submitted`, description: `IndexNow accepted them.${skipped}` });
        setUrls('');
      } else {
        toast({ title: 'Not submitted', description: `${r?.error ?? 'No answer from IndexNow.'}${skipped}`, variant: 'destructive' });
      }
    } catch (e) {
      toast({ title: 'Could not submit', description: e instanceof Error ? e.message : String(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => toast({ title: 'Copied' }),
      () => toast({ title: 'Could not copy', variant: 'destructive' }),
    );
  };

  if (error) {
    return <HubEmptyState icon={Zap} title="IndexNow is unavailable right now" description={error} action={<Button variant="outline" onClick={() => void load()}>Try again</Button>} />;
  }
  if (!state) {
    return <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading IndexNow…</div>;
  }

  const keyFileName = `${state.key}.txt`;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                IndexNow
                {state.verified_at
                  ? <Badge variant="success">Verified {timeAgo(state.verified_at)}</Badge>
                  : <Badge variant="warning">Not Verified</Badge>}
              </CardTitle>
              <CardDescription>
                Tells Bing, Yandex, Seznam, Naver and Yep the moment an article goes live, instead of waiting for their crawler.
                Google does not take part; it reads your sitemap. Free.
              </CardDescription>
            </div>
            <Button onClick={() => void verify()} disabled={busy !== null}>
              {busy === 'verify' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1 h-4 w-4" />}
              {state.verified_at ? 'Verify again' : 'Verify key file'}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Create a text file named <code className="rounded-xs bg-surface-sunken px-1">{keyFileName}</code> containing only the key:
              <div className="mt-1 flex items-center gap-2">
                <code className="break-all rounded-xs bg-surface-sunken px-2 py-1 font-mono text-xs">{state.key}</code>
                <Button size="sm" variant="ghost" onClick={() => copy(state.key)} aria-label="Copy the key"><Copy className="h-3.5 w-3.5" /></Button>
              </div>
            </li>
            <li>
              Upload it to the root of the site, so it opens at{' '}
              <a className="break-all text-primary underline" href={state.key_file_url} target="_blank" rel="noopener noreferrer">{state.key_file_url}</a>.
              On WordPress a file in the uploads folder does not count: it only covers pages under that folder.
            </li>
            <li>Press <span className="font-semibold">Verify key file</span>. From then on every article published from here is announced automatically.</li>
          </ol>
          {state.verify_error && !state.verified_at && (
            <p className="text-[hsl(var(--warning))]">Last check: {state.verify_error}.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Submit pages</CardTitle>
          <CardDescription>For a page changed outside this platform. One URL per line, on this site only.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="indexnow-urls" className="text-xs">URLs</Label>
          <Textarea id="indexnow-urls" rows={4} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder={`${state.key_file_url.replace(/\/[^/]*$/, '')}/…`} />
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => void submit()} disabled={busy !== null || !state.verified_at || !urls.trim()}>
              {busy === 'submit' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
              Submit
            </Button>
          </div>
          {!state.verified_at && <p className="text-xs text-muted-foreground">Verify the key file first.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recent Submissions</CardTitle>
          <CardDescription>What IndexNow answered. Accepted means received, not yet indexed.</CardDescription>
        </CardHeader>
        <CardContent>
          {state.submissions.length === 0 ? (
            <HubEmptyState
              icon={Send}
              title="Nothing submitted yet"
              description={state.verified_at ? 'Publish an article or submit a page above.' : 'Verify the key file, then publish an article or submit a page.'}
              action={state.verified_at ? undefined : <Button variant="outline" onClick={() => void verify()} disabled={busy !== null}>Verify key file</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead>Pages</TableHead>
                  <TableHead>Answer</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {state.submissions.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="whitespace-nowrap">{timeAgo(s.submitted_at)}</TableCell>
                    <TableCell>{TRIGGER[s.trigger]}</TableCell>
                    <TableCell className="max-w-md truncate" title={s.urls.join('\n')}>
                      {s.urls.length === 1 ? s.urls[0] : `${s.urls.length} pages`}
                    </TableCell>
                    <TableCell>
                      <Badge variant={OUTCOME[s.outcome].variant}>{OUTCOME[s.outcome].label}</Badge>
                      {s.error && <span className="ml-2 text-xs text-muted-foreground">{s.error}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
