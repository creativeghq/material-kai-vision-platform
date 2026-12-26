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
  type PageFacts,
  type PageFamilyRule,
} from '@/services/seo/pageFamiliesService';
import { WebsiteLeadEventsCard } from './WebsiteLeadEventsCard';
import { PageCheckCard } from './PageCheckCard';

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

interface Draft extends PageFamilyRule { key: string; patternsText: string; membersText: string; sitemapsText: string; typesText: string }

let seq = 0;
const toDraft = (r: PageFamilyRule): Draft => ({
  ...r, key: `f${seq++}`,
  patternsText: r.patterns.join('\n'), membersText: r.members.join('\n'),
  sitemapsText: (r.sitemaps ?? []).join('\n'), typesText: (r.page_types ?? []).join('\n'),
});
const fromDraft = (d: Draft): PageFamilyRule => ({
  name: d.name.trim(), patterns: lines(d.patternsText), members: lines(d.membersText),
  sitemaps: lines(d.sitemapsText), page_types: lines(d.typesText), source: d.source,
});
const fromSuggestion = (s: FamilySuggestion): Draft =>
  toDraft({ name: s.name, patterns: s.patterns, page_types: s.page_types ?? [], sitemaps: [], members: [], source: 'suggested' });
const hasRule = (d: Draft) => [d.patternsText, d.membersText, d.sitemapsText, d.typesText].some((t) => lines(t).length > 0);

/** Websites → Page Families → Families: the site's own grouping of its pages. */
export const WebsiteFamilyRulesPanel: React.FC<{ websiteId: string; onSaved?: () => void }> = ({ websiteId, onSaved }) => {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'suggest' | 'preview' | 'save' | null>(null);
  const [preview, setPreview] = useState<FamilyPreview | null>(null);
  const [suggestions, setSuggestions] = useState<FamilySuggestion[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [facts, setFacts] = useState<PageFacts | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, pageFacts] = await Promise.all([pageFamiliesService.list(websiteId), pageFamiliesService.facts(websiteId).catch(() => null)]);
      setDrafts(list.map(toDraft));
      setFacts(pageFacts);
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

  const invalid = useMemo(() => drafts.find((d) => !d.name.trim() || !hasRule(d)), [drafts]);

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
            Group pages you want to read together. A page joins the first family it matches; the rest are reported as Other.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <details className="w-full text-sm text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">How to write a rule</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>In a path, <code>*</code> is one folder level and <code>**</code> any depth. <code>/tiles/**</code> also matches <code>/tiles</code>.</li>
              <li>If different kinds of page share a folder, match on the page type the page declares (e.g. <code>Product</code>, or <code>CollectionPage+Brand</code> for both) or on the sitemap that lists it.</li>
              <li>Every rule you fill in must hold. Exact pages always match.</li>
            </ul>
          </details>
          <Button size="sm" variant="outline" onClick={suggest} disabled={busy !== null}>
            {busy === 'suggest' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />} Suggest from the site
          </Button>
          <Button size="sm" variant="outline" onClick={() => add(toDraft({ name: '', patterns: [], sitemaps: [], page_types: [], members: [], source: 'owner' }))} disabled={busy !== null}>
            <Plus className="mr-1 h-4 w-4" /> Add family
          </Button>
          <Button size="sm" variant="outline" onClick={runPreview} disabled={busy !== null || !!invalid}>
            {busy === 'preview' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Eye className="mr-1 h-4 w-4" />} Preview counts
          </Button>
          <Button size="sm" onClick={save} disabled={busy !== null || !dirty || !!invalid}>
            {busy === 'save' ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />} Save
          </Button>
          {invalid && <span className="self-center text-xs text-primary">Every family needs a name and at least one rule.</span>}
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
                  <p className="truncate text-xs text-muted-foreground">
                    {s.reason} · {s.patterns.slice(0, 3).join(', ')}{s.patterns.length > 3 ? ` +${s.patterns.length - 3}` : ''}
                    {s.page_types?.length ? ` · type ${s.page_types.join(', ')}` : ''}
                  </p>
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
                      <Label htmlFor={`typ-${d.key}`}>Page Types (One per Line)</Label>
                      <Textarea id={`typ-${d.key}`} rows={2} className="font-mono text-xs" placeholder="Product"
                        value={d.typesText} onChange={(e) => update(d.key, { typesText: e.target.value })} />
                    </div>
                    <div>
                      <Label htmlFor={`sm-${d.key}`}>Listed in Sitemap (One per Line)</Label>
                      <Textarea id={`sm-${d.key}`} rows={2} className="font-mono text-xs" placeholder="/sitemap-products.xml"
                        value={d.sitemapsText} onChange={(e) => update(d.key, { sitemapsText: e.target.value })} />
                    </div>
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

      <PageCheckCard websiteId={websiteId} onChecked={() => { void pageFamiliesService.facts(websiteId).then(setFacts).catch(() => undefined); }} />

      {facts && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">What the Site's Pages Declare</CardTitle>
            <CardDescription>
              Read from {facts.typed_pages.toLocaleString()} of {facts.live_pages.toLocaleString()} live pages — run the page check above to read the rest.
              Use these names in Page Types and Listed in Sitemap.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1">
              <p className="text-xs font-semibold">Page Types</p>
              {facts.page_types.length === 0 ? <p className="text-xs text-muted-foreground">None read yet.</p> : facts.page_types.slice(0, 20).map((t) => (
                <p key={t.type} className="flex justify-between gap-2 text-xs"><code>{t.type}</code><span className="tabular-nums text-muted-foreground">{t.pages.toLocaleString()}</span></p>
              ))}
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold">Sitemaps</p>
              {facts.sitemaps.length === 0 ? <p className="text-xs text-muted-foreground">Recorded on the next crawl.</p> : facts.sitemaps.slice(0, 20).map((m) => (
                <p key={m.sitemap} className="flex justify-between gap-2 text-xs"><code className="truncate">{m.sitemap.replace(/^https?:\/\/[^/]+/, '')}</code><span className="tabular-nums text-muted-foreground">{m.pages.toLocaleString()}</span></p>
              ))}
              {facts.sitemaps.length > 20 && <p className="text-xs text-muted-foreground">+{facts.sitemaps.length - 20} more</p>}
            </div>
          </CardContent>
        </Card>
      )}

      <WebsiteLeadEventsCard websiteId={websiteId} />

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
              <p className="pt-1 text-xs text-muted-foreground">Other includes, for example: {preview.other.sample.join(' · ')}</p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default WebsiteFamilyRulesPanel;
