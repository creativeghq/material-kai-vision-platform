import React, { useEffect, useState } from 'react';
import { Check, Loader2, Plus, Search, ShieldCheck, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { AD_BUTTON_LABELS, AD_GOAL_LABELS } from '@/modules/creative-studio/adDraft';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type AdPlace, type MetaConnection, type PlanAd } from '../services/socialAdsService';
import { Notice, money } from './shared';

export const MetaLaunchDialog: React.FC<{
  workspaceId: string;
  ad: PlanAd;
  connection: MetaConnection;
  onClose: () => void;
  onChanged: () => void;
}> = ({ workspaceId, ad, connection, onClose, onChanged }) => {
  const { goal, area, countries, headline, button, landing_url: landing } = ad.ad;
  const [budget, setBudget] = useState<number | null>(ad.ad.daily_budget ?? null);
  const [places, setPlaces] = useState<AdPlace[]>([]);
  const [whole, setWhole] = useState(!area);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AdPlace[] | null>(null);
  const [options, setOptions] = useState<Array<{ id: string; name: string }> | null>(null);
  const [option, setOption] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<'search' | 'check' | 'launch' | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false);

  const needs = goal === 'lead_generation' ? 'Lead Form' : goal === 'conversions' ? 'Meta Pixel' : null;
  useEffect(() => {
    if (!needs) return;
    let live = true;
    socialAdsService.launchOptions(workspaceId, goal)
      .then((o) => { if (live) setOptions(o); })
      .catch((e: unknown) => { if (live) { setOptions([]); setProblems([errorSentence(e)]); } });
    return () => { live = false; };
  }, [workspaceId, goal, needs]);

  const search = async () => {
    setBusy('search');
    try {
      setFound(await socialAdsService.searchPlaces(workspaceId, query, countries.length === 1 ? countries[0] : undefined));
    } catch (e) {
      setProblems([errorSentence(e)]);
    } finally {
      setBusy(null);
    }
  };

  const send = async (validateOnly: boolean) => {
    setBusy(validateOnly ? 'check' : 'launch');
    setProblems([]);
    setAccepted(false);
    try {
      const res = await socialAdsService.launch(workspaceId, {
        plan_id: ad.plan_id, group: ad.group, daily_budget: budget, places: whole ? [] : places, whole_country: whole, validate_only: validateOnly, checked,
        ...(goal === 'lead_generation' && option ? { lead_form_id: option } : {}), ...(goal === 'conversions' && option ? { pixel_id: option } : {}),
      });
      setProblems(res.problems);
      if (res.validated) setAccepted(true);
      if (res.launched) { onChanged(); onClose(); }
      if (res.pending) { setProblems(['Facebook is still working on it. Press Create Paused again in a minute: it continues the same attempt.']); onChanged(); }
    } catch (e) {
      setProblems([errorSentence(e)]);
      if (!validateOnly) onChanged();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create this ad, paused</DialogTitle>
          <DialogDescription>
            It goes to {connection.account_name ?? 'your ad account'} switched off. It spends nothing until you start it from the list.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 text-sm">
          {ad.image_url && <img src={ad.image_url} alt={headline ?? ad.plan_title} className="h-24 w-24 shrink-0 rounded-sm border border-hairline object-cover" />}
          {ad.video_url && <video src={ad.video_url} controls preload="metadata" className="h-28 w-24 shrink-0 rounded-sm border border-hairline object-cover" />}
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">{headline}</p>
            <p className="line-clamp-4 whitespace-pre-line text-muted-foreground">{ad.caption}</p>
            <p className="break-all text-xs text-muted-foreground">
              {[AD_GOAL_LABELS[goal], button && AD_BUTTON_LABELS[button], landing].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <FormGrid cols={2}>
          <FormField label={`Daily Budget (${connection.currency_code})`} hint={connection.min_daily_budget ? `At least ${money(connection.min_daily_budget, connection.currency_code)}.` : undefined}>
            <MoneyInput value={budget} onValueChange={setBudget} />
          </FormField>
          {needs && (
            <FormField label={needs} hint={options && !options.length ? 'None found. Create one in Meta Business Suite first.' : undefined}>
              <Select value={option} onValueChange={setOption} disabled={!options?.length}>
                <SelectTrigger><SelectValue placeholder={options ? `Choose a ${needs}` : 'Loading'} /></SelectTrigger>
                <SelectContent>{options?.map((o) => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Where" className="sm:col-span-2" hint={area ? `The plan says: ${area}` : undefined}>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={whole} onCheckedChange={(v) => setWhole(v === true)} /> Everywhere in {countries.join(', ')}
              </label>
              {!whole && (
                <>
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="City or region" aria-label="City or region" />
                    <Button type="submit" variant="outline" disabled={busy !== null || query.trim().length < 2}>
                      {busy === 'search' ? <Loader2 className="animate-spin" /> : <Search />} Find
                    </Button>
                  </form>
                  {found && !found.length && <p className="text-xs text-muted-foreground">Nothing found. Try the name in English.</p>}
                  <div className="flex flex-wrap gap-2">
                    {(found ?? []).filter((p) => !places.some((x) => x.key === p.key)).map((p) => (
                      <Button key={`${p.type}${p.key}`} size="sm" variant="outline" onClick={() => setPlaces((x) => [...x, p])}>
                        <Plus /> {p.name} ({p.type === 'city' ? 'City' : 'Region'})
                      </Button>
                    ))}
                    {places.map((p) => (
                      <Button key={p.key} size="sm" variant="secondary" onClick={() => setPlaces((x) => x.filter((y) => y.key !== p.key))} aria-label={`Remove ${p.name}`}>
                        <X /> {p.name}
                      </Button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </FormField>
        </FormGrid>
        {ad.ad.audience && <p className="text-xs text-muted-foreground">Audience in the plan: {ad.ad.audience}. Facebook finds these people by itself from the ad; this note is not sent.</p>}
        {ad.status === 'unknown' && (
          <Notice tone="warning" title="The last attempt may have created something">
            <p>{ad.last_error}</p>
            <label className="flex items-center gap-2"><Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} /> I looked in Meta Ads Manager and the ad is not there</label>
          </Notice>
        )}
        {problems.length > 0 && <Notice tone="error" title="Not ready yet"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
        {accepted && <Notice tone="success" title="Facebook accepts this ad. Nothing was created yet." />}
        <DialogFooter>
          <Button variant="outline" disabled={busy !== null} onClick={() => { void send(true); }}>
            {busy === 'check' ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check with Facebook
          </Button>
          <Button disabled={busy !== null || (ad.status === 'unknown' && !checked)} onClick={() => { void send(false); }}>
            {busy === 'launch' ? <Loader2 className="animate-spin" /> : <Check />} Create Paused
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
