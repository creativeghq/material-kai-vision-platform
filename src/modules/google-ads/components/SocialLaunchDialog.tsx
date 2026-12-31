import React, { useEffect, useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { AD_BUTTON_LABELS, AD_GOAL_LABELS } from '@/modules/creative-studio/adDraft';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type AdPlace, type SocialConnection, type PlanAd } from '../services/socialAdsService';
import { PlacePicker } from './PlacePicker';
import { NETWORK_TEXT, Notice, money } from './shared';

export const SocialLaunchDialog: React.FC<{
  workspaceId: string;
  ad: PlanAd;
  connection: SocialConnection;
  onClose: () => void;
  onChanged: () => void;
}> = ({ workspaceId, ad, connection, onClose, onChanged }) => {
  const { network } = ad.ad;
  const { app, manager } = NETWORK_TEXT[network];
  const { goal, area, countries, headline, button, landing_url: landing } = ad.ad;
  const [budget, setBudget] = useState<number | null>(ad.ad.daily_budget ?? null);
  const [places, setPlaces] = useState<AdPlace[]>([]);
  const [whole, setWhole] = useState(!area);
  const [options, setOptions] = useState<Array<{ id: string; name: string }> | null>(null);
  const [option, setOption] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<'check' | 'launch' | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false);

  const pixel = goal === 'conversions' || (goal === 'lead_generation' && network === 'tiktok');
  const needs = pixel ? (network === 'tiktok' ? 'TikTok Pixel' : 'Meta Pixel') : goal === 'lead_generation' ? 'Lead Form' : null;
  useEffect(() => {
    if (!needs) return;
    let live = true;
    socialAdsService.launchOptions(workspaceId, network, goal)
      .then((o) => { if (live) setOptions(o); })
      .catch((e: unknown) => { if (live) { setOptions([]); setProblems([errorSentence(e)]); } });
    return () => { live = false; };
  }, [workspaceId, network, goal, needs]);

  const send = async (validateOnly: boolean) => {
    setBusy(validateOnly ? 'check' : 'launch');
    setProblems([]);
    setAccepted(false);
    try {
      const res = await socialAdsService.launch(workspaceId, network, {
        plan_id: ad.plan_id, group: ad.group, daily_budget: budget, places: whole ? [] : places, whole_country: whole, validate_only: validateOnly, checked,
        ...(option ? (pixel ? { pixel_id: option } : { lead_form_id: option }) : {}),
      });
      setProblems(res.problems);
      if (res.validated) setAccepted(true);
      if (res.launched) { onChanged(); onClose(); }
      if (res.pending) { setProblems([`${app} is still working on it. Press Create Paused again in a minute: it continues the same attempt.`]); onChanged(); }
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
            <p className="font-semibold">{headline ?? ad.group}</p>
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
            <FormField label={needs} hint={options && !options.length ? `None found. Create one in ${manager} first.` : undefined}>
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
                <PlacePicker workspaceId={workspaceId} network={network} country={countries.length === 1 ? countries[0] : undefined} places={places} onChange={setPlaces} onError={(m) => setProblems([m])} />
              )}
            </div>
          </FormField>
        </FormGrid>
        {ad.ad.audience && <p className="text-xs text-muted-foreground">Audience in the plan: {ad.ad.audience}. {app} finds these people by itself from the ad; this note is not sent.</p>}
        {ad.status === 'unknown' && (
          <Notice tone="warning" title="The last attempt may have created something">
            <p>{ad.last_error}</p>
            <label className="flex items-center gap-2"><Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} /> I looked in {manager} and the ad is not there</label>
          </Notice>
        )}
        {problems.length > 0 && <Notice tone="error" title="Not ready yet"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
        {accepted && <Notice tone="success" title={network === 'tiktok' ? 'No problem found. TikTok itself checks the video and the text after it is created.' : 'Facebook accepts this ad. Nothing was created yet.'} />}
        <DialogFooter>
          <Button variant="outline" disabled={busy !== null} onClick={() => { void send(true); }}>
            {busy === 'check' ? <Loader2 className="animate-spin" /> : <ShieldCheck />} {network === 'tiktok' ? 'Check It' : 'Check with Facebook'}
          </Button>
          <Button disabled={busy !== null || (ad.status === 'unknown' && !checked)} onClick={() => { void send(false); }}>
            {busy === 'launch' ? <Loader2 className="animate-spin" /> : <Check />} Create Paused
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
