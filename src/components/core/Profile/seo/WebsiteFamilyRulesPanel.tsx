import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Layers, Loader2, Plus, Save, Sparkles, Trash2 } from 'lucide-react';

import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { HubEmptyState } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import {
  pageFamiliesService,
  type FamilyPreview,
  type FamilySuggestion,
  type PageFamilyRule,
} from '@/services/seo/pageFamiliesService';

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

interface Draft extends PageFamilyRule { key: string; patternsText: string; membersText: string }

let seq = 0;
const toDraft = (r: PageFamilyRule): Draft => ({
  ...r, key: `f${seq++}`, patternsText: r.patterns.join('\n'), membersText: r.members.join('\n'),
});
const fromDraft = (d: Draft): PageFamilyRule => ({
  name: d.name.trim(), patterns: lines(d.patternsText), members: lines(d.membersText), source: d.source,
});
const fromSuggestion = (s: FamilySuggestion): Draft =>
  toDraft({ name: s.name, patterns: s.patterns, members: [], source: 'suggested' });

/** Websites → Page Families → Families: the site's own grouping of its pages. */
export const WebsiteFamilyRulesPanel: React.FC<{ websiteId: string; onSaved?: () => void }> = ({ websiteId, onSaved }) => {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'suggest' | 'preview' | 'save' | null>(null);
  const [preview, setPreview] = useState<FamilyPreview | null>(null);
  const [suggestions, setSuggestions] = useState<FamilySuggestion[] | null>(null);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDrafts((await pageFamiliesService.list(websiteId)).map(toDraft));
      setDirty(false);
      setPreview(null);
    } catch (e: any) {
      toast({ title: 'Could not load the families', description: e.message, variant: 'destructive' });
    } finally { setLoading(false); }
  }, [websiteId, toast]);

  useEffect(() => { void load(); }, [load]);

  const update = (key: string, patch: Partial<Draft>) => {
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch, source: patch.source ?? (d.source === 'suggested' ? 'owner' : d.source) } : d)));
    setDirty(true);
    setPreview(null);
  };
  const move = (i: number, by: -1 | 1) => {
    setDrafts((ds) => {
      const next = [...ds];
      const j = i + by;
      if (j < 0 || j >= next.length) return ds;
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    setDirty(true);
    setPreview(null);
  };
  const remove = (key: string) => { setDrafts((ds) => ds.filter((d) => d.key !== key)); setDirty(true); setPreview(null); };
  const add = (d: Draft) => { setDrafts((ds) => [...ds, d]); setDirty(true); setPreview(null); };

  const suggest = async () => {
    setBusy('suggest');
    try { setSuggestions(await pageFamiliesService.suggest(websiteId)); } catch (e: any) {
      toast({ title: 'No suggestions', description: e.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const invalid = useMemo(() => drafts.find((d) => !d.name.trim() || (!lines(d.patternsText).length && !lines(d.membersText).length)), [drafts]);

  const runPreview = async () => {
    setBusy('preview');
    try { setPreview(await pageFamiliesService.preview(websiteId, drafts.map(fromDraft))); } catch (e: any) {
      toast({ title: 'Preview failed', description: e.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const save = async () => {
    setBusy('save');
    try {
      const saved = await pageFamiliesService.save(websiteId, drafts.map(fromDraft));
      toast({ title: 'Families saved', description: `${saved} ${saved === 1 ? 'family' : 'families'}. Reports re-group all stored data at once.` });
      await load();
      onSaved?.();
    } catch (e: any) {
      toast({ title: 'Not saved', description: e.message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const previewCount = (name: string) => preview?.families.find((f) => f.name === name.trim())?.pages;
  const existing = new Set(drafts.map((d) => d.name.trim().toLowerCase()));

  if (loading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Page Families</CardTitle>
          <CardDescription>
            A family is a group of pages you want to read together — product types, articles, locations. A page belongs to the FIRST family it matches, top to bottom; a page no family matches is reported as Other, never dropped.
            Patterns match the URL path: <code>*</code> is one folder level, <code>**</code> any depth, and <code>/tiles/**</code> also matches <code>/tiles</code> itself.
            Where pages share a folder but are different kinds (series and factory pages side by side), list the exact pages instead — paths or full URLs, one per line.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={suggest} disabled={busy !== null}>
            {busy === 'suggest' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />} Suggest from the site
          </Button>
          <Button size="sm" variant="outline" onClick={() => add(toDraft({ name: '', patterns: [], members: [], source: 'owner' }))} disabled={busy !== null}>
            <Plus className="mr-1 h-4 w-4" /> Add family
          </Button>
          <Button size="sm" variant="outline" onClick={runPreview} disabled={busy !== null || !!invalid}>
            {busy === 'preview' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Eye className="mr-1 h-4 w-4" />} Preview counts
          </Button>
          <Button size="sm" onClick={save} disabled={busy !== null || !dirty || !!invalid}>
            {busy === 'save' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />} Save
          </Button>
          {invalid && <span className="self-center text-xs text-amber-800 dark:text-amber-300">Every family needs a name and a pattern or a list of pages.</span>}
        </CardContent>
      </Card>

      {suggestions && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Suggested From the Site's Structure</CardTitle>
            <CardDescription>Read from the live pages in the sitemap. Add the ones that fit, then rename them.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {suggestions.length === 0 && <p className="text-sm text-muted-foreground">The site has too few pages in shared folders to suggest a grouping. Add families by hand.</p>}
            {suggestions.map((s) => (
              <div key={s.name + s.patterns[0]} className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-hairline p-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{s.name} <span className="text-xs font-normal text-muted-foreground">· {s.pages.toLocaleString()} pages</span></p>
                  <p className="truncate text-[11px] text-muted-foreground">{s.reason} · {s.patterns.slice(0, 3).join(', ')}{s.patterns.length > 3 ? ` +${s.patterns.length - 3}` : ''}</p>
                </div>
                <Button size="sm" variant="ghost" disabled={existing.has(s.name.toLowerCase())} onClick={() => add(fromSuggestion(s))}>
                  {existing.has(s.name.toLowerCase()) ? 'Added' : 'Add'}
                </Button>
              </div>
            ))}
            {suggestions.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => suggestions.filter((s) => !existing.has(s.name.toLowerCase())).forEach((s) => add(fromSuggestion(s)))}>
                Add all
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {drafts.length === 0 ? (
        <HubEmptyState
          icon={Layers}
          title="No families yet"
          description="Start from the site's structure, then rename and adjust."
          action={<Button size="sm" onClick={suggest} disabled={busy !== null}>Suggest from the site</Button>}
        />
      ) : (
        <div className="space-y-2">
          {drafts.map((d, i) => {
            const memberCount = lines(d.membersText).length;
            const count = previewCount(d.name);
            return (
              <Card key={d.key}>
                <CardContent className="space-y-3 pt-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[14rem] flex-1">
                      <Label htmlFor={`fam-${d.key}`}>Name</Label>
                      <Input id={`fam-${d.key}`} value={d.name} maxLength={80} onChange={(e) => update(d.key, { name: e.target.value })} />
                    </div>
                    {d.source !== 'owner' && <Badge variant="neutral">{d.source === 'imported' ? 'Imported' : 'Suggested'}</Badge>}
                    {count != null && <Badge variant={count ? 'info' : 'warning'}>{count.toLocaleString()} pages</Badge>}
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${d.name || 'family'} up`}><ArrowUp className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => move(i, 1)} disabled={i === drafts.length - 1} aria-label={`Move ${d.name || 'family'} down`}><ArrowDown className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => remove(d.key)} aria-label={`Delete ${d.name || 'family'}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                    </div>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div>
                      <Label htmlFor={`pat-${d.key}`}>URL Patterns (one per line)</Label>
                      <Textarea id={`pat-${d.key}`} rows={3} className="font-mono text-xs" placeholder="/products/tiles/**"
                        value={d.patternsText} onChange={(e) => update(d.key, { patternsText: e.target.value })} />
                    </div>
                    <div>
                      <Label htmlFor={`mem-${d.key}`}>Exact Pages (optional, one per line) {memberCount > 0 && <span className="font-normal text-muted-foreground">· {memberCount.toLocaleString()}</span>}</Label>
                      <Textarea id={`mem-${d.key}`} rows={3} className="font-mono text-xs" placeholder="/products/tiles/marazzi"
                        value={d.membersText} onChange={(e) => update(d.key, { membersText: e.target.value })} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {preview && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Preview</CardTitle>
            <CardDescription>{preview.total_pages.toLocaleString()} live pages. Not saved yet.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {preview.families.map((f) => (
              <p key={f.name} className="flex justify-between gap-2"><span>{f.name}</span><span className="tabular-nums">{f.pages.toLocaleString()}</span></p>
            ))}
            <p className="flex justify-between gap-2 text-muted-foreground"><span>Other</span><span className="tabular-nums">{preview.other.pages.toLocaleString()}</span></p>
            {preview.other.sample.length > 0 && (
              <p className="pt-1 text-[11px] text-muted-foreground">Other includes, for example: {preview.other.sample.join(' · ')}</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default WebsiteFamilyRulesPanel;
