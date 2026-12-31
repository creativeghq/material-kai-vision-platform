import React, { useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { CountryCombobox } from '@/components/core/CountryCombobox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { ORIGIN_COUNTRY_OPTIONS } from '@/lib/originCountries';
import {
  AD_BUTTON_LABELS, AD_BUTTONS, AD_GOAL_LABELS, AD_SPECIAL_CATEGORIES, AD_SPECIAL_CATEGORY_LABELS,
  type AdButton, type AdNetwork, type AdSpecialCategory,
} from '@/modules/creative-studio/adDraft';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type AdPlace, type BoostablePost, type SocialConnection } from '../services/socialAdsService';
import { PlacePicker } from './PlacePicker';
import { NETWORK_TEXT, Notice, money } from './shared';

const GOALS = ['engagement', 'traffic', 'video_views', 'awareness'] as const;
const NONE = '__none';

export const BoostDialog: React.FC<{
  workspaceId: string;
  network: AdNetwork;
  post: BoostablePost;
  connection: SocialConnection;
  onClose: () => void;
  onChanged: () => void;
}> = ({ workspaceId, network, post, connection, onClose, onChanged }) => {
  const { app, manager } = NETWORK_TEXT[network];
  const [goal, setGoal] = useState<typeof GOALS[number]>('engagement');
  const [budget, setBudget] = useState<number | null>(null);
  const [country, setCountry] = useState('');
  const [whole, setWhole] = useState(true);
  const [places, setPlaces] = useState<AdPlace[]>([]);
  const [landing, setLanding] = useState('');
  const [button, setButton] = useState<AdButton>('LEARN_MORE');
  const [category, setCategory] = useState<AdSpecialCategory | typeof NONE>(post.housing ? 'HOUSING' : NONE);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<'check' | 'boost' | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [accepted, setAccepted] = useState(false);

  const send = async (validateOnly: boolean) => {
    setBusy(validateOnly ? 'check' : 'boost');
    setProblems([]);
    setAccepted(false);
    try {
      const page = landing.trim();
      const res = await socialAdsService.boost(workspaceId, network, {
        post_id: post.post_id, goal, daily_budget: budget, countries: whole && country ? [country] : [], places: whole ? [] : places,
        ...(page ? { landing_url: page, button } : {}), ...(category !== NONE ? { special_category: category } : {}),
        validate_only: validateOnly, checked,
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
          <DialogTitle>Boost this post, paused</DialogTitle>
          <DialogDescription>
            It goes to {connection.account_name ?? 'your ad account'} switched off. It spends nothing until you start it from the list, and then runs until you pause it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-3 text-sm">
          {post.image_url && <img src={post.image_url} alt="" className="h-20 w-20 shrink-0 rounded-sm border border-hairline object-cover" />}
          <p className="line-clamp-4 min-w-0 whitespace-pre-line text-muted-foreground">{post.caption ?? 'This post has no text.'}</p>
        </div>
        <FormGrid cols={2}>
          <FormField label="Goal">
            <Select value={goal} onValueChange={(v) => setGoal(v as typeof goal)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{GOALS.map((g) => <SelectItem key={g} value={g}>{AD_GOAL_LABELS[g]}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label={`Daily Budget (${connection.currency_code})`} hint={connection.min_daily_budget ? `At least ${money(connection.min_daily_budget, connection.currency_code)}.` : undefined}>
            <MoneyInput value={budget} onValueChange={setBudget} />
          </FormField>
          <FormField label={goal === 'traffic' ? 'Page People Land On' : 'Page People Land On (Optional)'}>
            <Input type="url" value={landing} onChange={(e) => setLanding(e.target.value)} placeholder="https://" />
          </FormField>
          <FormField label="Button">
            <Select value={button} onValueChange={(v) => setButton(v as AdButton)} disabled={!landing.trim()}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{AD_BUTTONS.map((b) => <SelectItem key={b} value={b}>{AD_BUTTON_LABELS[b]}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Country">
            <CountryCombobox options={ORIGIN_COUNTRY_OPTIONS} value={country} onChange={setCountry} placeholder="Choose a country" triggerClassName="w-full" />
          </FormField>
          <FormField label="Special Category" hint="The law limits who an ad for homes, jobs or credit may be shown to.">
            <Select value={category} onValueChange={(v) => setCategory(v as typeof category)} disabled={post.housing}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>None of These</SelectItem>
                {AD_SPECIAL_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{AD_SPECIAL_CATEGORY_LABELS[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Where" className="sm:col-span-2">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={whole} onCheckedChange={(v) => setWhole(v === true)} /> Everywhere in this country
              </label>
              {!whole && (
                <PlacePicker
                  workspaceId={workspaceId} network={network} country={country || undefined} regionsOnly={network === 'tiktok'}
                  places={places} onChange={setPlaces} onError={(m) => setProblems([m])}
                />
              )}
            </div>
          </FormField>
        </FormGrid>
        {post.status === 'unknown' && (
          <Notice tone="warning" title="The last attempt may have created something">
            <p>{post.last_error}</p>
            <label className="flex items-center gap-2"><Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} /> I looked in {manager} and the ad is not there</label>
          </Notice>
        )}
        {problems.length > 0 && <Notice tone="error" title="Not ready yet"><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
        {accepted && <Notice tone="success" title="No problem found. Nothing was created yet." />}
        <DialogFooter>
          <Button variant="outline" disabled={busy !== null} onClick={() => { void send(true); }}>
            {busy === 'check' ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Check It
          </Button>
          <Button disabled={busy !== null || (post.status === 'unknown' && !checked)} onClick={() => { void send(false); }}>
            {busy === 'boost' ? <Loader2 className="animate-spin" /> : <Check />} Create Paused
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
