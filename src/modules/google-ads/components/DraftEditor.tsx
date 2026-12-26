import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Plus, Search, Trash2, X, RefreshCw } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/utils/decimal';

import {
  GOOGLE_ADS_BIDDING_LABELS, GOOGLE_ADS_BIDDING_STRATEGIES, GOOGLE_ADS_LIMITS, GOOGLE_ADS_MATCH_TYPES,
  googleAdsTextLength, normalizeGoogleAdsCampaignSpec, validateGoogleAdsCampaignSpec,
  type GoogleAdsAdGroupSpec, type GoogleAdsBiddingStrategy, type GoogleAdsCampaignSpec, type GoogleAdsKeywordSpec,
  type GoogleAdsMatchType, type GoogleAdsRsaSpec, type GoogleAdsSpecIssue,
} from '../campaignSpec';
import {
  errorSentence, googleAdsService, isOutcomeUnknown, type GoogleAdsDraft, type GoogleAdsLanguage, type GoogleAdsLocation,
} from '../services/googleAdsService';
import { ConfirmDialog, Notice, enumLabel, money, type GoogleAdsTabContext, type NoticeTone } from './shared';

const L = GOOGLE_ADS_LIMITS;

const blankAd = (): GoogleAdsRsaSpec => ({
  final_url: '',
  headlines: Array.from({ length: L.headlineMin }, () => ''),
  descriptions: Array.from({ length: L.descriptionMin }, () => ''),
});
const blankKeyword = (): GoogleAdsKeywordSpec => ({ text: '', match_type: 'PHRASE' });
const blankAdGroup = (): GoogleAdsAdGroupSpec => ({ name: '', keywords: [blankKeyword()], ads: [blankAd()] });
const blankSpec = (): GoogleAdsCampaignSpec => ({
  name: '',
  daily_budget: 0,
  bidding: { strategy: 'MAXIMIZE_CLICKS' },
  locations: [],
  languages: [],
  networks: { search_partners: false, display: false },
  negative_keywords: [],
  callouts: [],
  ad_groups: [blankAdGroup()],
});

const under = (issues: GoogleAdsSpecIssue[], prefix: string): GoogleAdsSpecIssue[] =>
  issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`));
const exactly = (issues: GoogleAdsSpecIssue[], ...paths: string[]): GoogleAdsSpecIssue[] =>
  issues.filter((i) => paths.includes(i.path));

const IssueList: React.FC<{ issues: GoogleAdsSpecIssue[] }> = ({ issues }) => {
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1">
      {issues.map((issue, i) => (
        <li key={`${issue.path}-${i}`} className="flex items-start gap-1.5 text-xs">
          <Badge variant={issue.level === 'error' ? 'error' : 'warning'}>{issue.level === 'error' ? 'Error' : 'Warning'}</Badge>
          <span className={issue.level === 'error' ? 'text-[hsl(var(--error))]' : 'text-muted-foreground'}>{issue.message}</span>
        </li>
      ))}
    </ul>
  );
};

const CountedInput: React.FC<{
  value: string; onChange: (v: string) => void; limit: number; name: string; placeholder?: string; onRemove?: () => void;
}> = ({ value, onChange, limit, name, placeholder, onRemove }) => {
  const used = googleAdsTextLength(value);
  const over = used > limit;
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={name}
        aria-invalid={over}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={cn('min-w-0 flex-1', over && 'border-[hsl(var(--error))]')}
      />
      <span
        aria-label={`${used} of ${limit} characters`}
        className={cn('w-12 shrink-0 text-right text-xs tabular-nums', over ? 'font-semibold text-[hsl(var(--error))]' : 'text-muted-foreground')}
      >
        {used}/{limit}
      </span>
      {onRemove && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={onRemove}><X /></Button>
      )}
    </div>
  );
};

const CountedList: React.FC<{
  values: string[]; onChange: (next: string[]) => void; limit: number; max?: number; min?: number; noun: string;
}> = ({ values, onChange, limit, max, min = 0, noun }) => (
  <div className="space-y-1.5">
    {values.map((value, i) => (
      <CountedInput
        key={i}
        value={value}
        limit={limit}
        name={`${noun} ${i + 1}`}
        onChange={(v) => onChange(values.map((old, j) => (j === i ? v : old)))}
        onRemove={values.length > min ? () => onChange(values.filter((_, j) => j !== i)) : undefined}
      />
    ))}
    <Button type="button" variant="ghost" size="sm" disabled={max !== undefined && values.length >= max} onClick={() => onChange([...values, ''])}>
      <Plus /> Add {noun.toLowerCase()}
    </Button>
  </div>
);

const KeywordRows: React.FC<{ rows: GoogleAdsKeywordSpec[]; onChange: (next: GoogleAdsKeywordSpec[]) => void; noun: string }> = ({
  rows, onChange, noun,
}) => (
  <div className="space-y-1.5">
    {rows.map((row, i) => (
      <div key={i} className="flex items-center gap-2">
        <Input
          aria-label={`${noun} ${i + 1}`}
          value={row.text}
          onChange={(e) => onChange(rows.map((old, j) => (j === i ? { ...old, text: e.target.value } : old)))}
          className="min-w-0 flex-1"
        />
        <Select
          value={row.match_type}
          onValueChange={(v) => onChange(rows.map((old, j) => (j === i ? { ...old, match_type: v as GoogleAdsMatchType } : old)))}
        >
          <SelectTrigger className="w-28 shrink-0" aria-label={`Match type of ${noun.toLowerCase()} ${i + 1}`}><SelectValue /></SelectTrigger>
          <SelectContent>
            {GOOGLE_ADS_MATCH_TYPES.map((m) => <SelectItem key={m} value={m}>{enumLabel(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${noun.toLowerCase()} ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
          <X />
        </Button>
      </div>
    ))}
    <Button type="button" variant="ghost" size="sm" onClick={() => onChange([...rows, blankKeyword()])}>
      <Plus /> Add {noun.toLowerCase()}
    </Button>
  </div>
);

const TagList: React.FC<{ items: Array<{ id: string; name: string }>; onRemove: (id: string) => void; empty: string }> = ({
  items, onRemove, empty,
}) => (
  items.length === 0
    ? <p className="text-xs text-muted-foreground">{empty}</p>
    : (
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <Badge key={item.id} variant="secondary" className="gap-1 pr-0.5">
            {item.name || item.id}
            <button type="button" aria-label={`Remove ${item.name || item.id}`} className="rounded-xs p-0.5 hover:bg-surface-hover" onClick={() => onRemove(item.id)}>
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
      </div>
    )
);

interface Outcome { tone: NoticeTone; title: string; lines: string[] }

interface DraftEditorProps {
  ctx: GoogleAdsTabContext;
  draft: GoogleAdsDraft | null;
  onClose: () => void;
  onChanged: () => void;
}

export const DraftEditor: React.FC<DraftEditorProps> = ({ ctx, draft, onClose, onChanged }) => {
  const { toast } = useToast();
  const ws = ctx.workspaceId;
  const currency = ctx.connection?.currency_code ?? 'EUR';
  const [draftId, setDraftId] = useState<string | undefined>(draft?.id);
  const [status, setStatus] = useState(draft?.status ?? 'draft');
  const [spec, setSpec] = useState<GoogleAdsCampaignSpec>(() => draft?.spec ?? blankSpec());
  const [busy, setBusy] = useState<'save' | 'check' | 'launch' | null>(null);
  const [confirmLaunch, setConfirmLaunch] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [locationQuery, setLocationQuery] = useState('');
  const [locationResults, setLocationResults] = useState<GoogleAdsLocation[] | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [languages, setLanguages] = useState<GoogleAdsLanguage[]>([]);
  const [languagesError, setLanguagesError] = useState<string | null>(null);

  const readOnly = status === 'launched' || status === 'launching' || status === 'launch_unknown';
  const normalized = useMemo(() => normalizeGoogleAdsCampaignSpec(spec), [spec]);
  const issues = useMemo(() => validateGoogleAdsCampaignSpec(normalized), [normalized]);
  const errorCount = issues.filter((i) => i.level === 'error').length;
  const warningCount = issues.length - errorCount;

  const loadLanguages = useCallback(async () => {
    setLanguagesError(null);
    try {
      setLanguages(await googleAdsService.listLanguages(ws));
    } catch (e) {
      setLanguagesError(errorSentence(e));
    }
  }, [ws]);

  useEffect(() => { if (!readOnly) void loadLanguages(); }, [readOnly, loadLanguages]);

  const patch = (change: (next: GoogleAdsCampaignSpec) => void) => setSpec((prev) => {
    const next = structuredClone(prev);
    change(next);
    return next;
  });
  const patchGroup = (gi: number, change: (group: GoogleAdsAdGroupSpec) => void) => patch((s) => change(s.ad_groups[gi]));
  const patchAd = (gi: number, ai: number, change: (ad: GoogleAdsRsaSpec) => void) => patch((s) => change(s.ad_groups[gi].ads[ai]));

  const searchLocations = async () => {
    const query = locationQuery.trim();
    if (!query) return;
    setSearching(true);
    setLocationError(null);
    try {
      setLocationResults(await googleAdsService.suggestLocations(ws, query));
    } catch (e) {
      setLocationResults(null);
      setLocationError(errorSentence(e));
    } finally {
      setSearching(false);
    }
  };

  const save = async (): Promise<string | null> => {
    try {
      const saved = await googleAdsService.saveDraft(ws, normalized, draftId);
      setDraftId(saved.id);
      setStatus(saved.status);
      onChanged();
      return saved.id;
    } catch (e) {
      setOutcome({ tone: 'error', title: 'The draft was not saved', lines: [errorSentence(e)] });
      return null;
    }
  };

  const saveDraft = async () => {
    setBusy('save');
    setOutcome(null);
    const id = await save();
    setBusy(null);
    if (id) toast({ title: 'Draft saved' });
  };

  const checkWithGoogle = async () => {
    setBusy('check');
    setOutcome(null);
    try {
      const id = await save();
      if (!id) return;
      const res = await googleAdsService.launch(ws, id, true);
      if (res.validated) {
        setOutcome({ tone: 'success', title: 'Google accepts this campaign', lines: ['Nothing was created. The draft can be launched paused.'] });
      } else {
        setOutcome({
          tone: 'error',
          title: res.google_errors?.length ? 'Google would refuse this campaign' : 'The draft is not ready to check',
          lines: res.google_errors?.length ? res.google_errors : [res.error ?? 'Fix the errors listed in the form first.'],
        });
      }
    } catch (e) {
      setOutcome({ tone: 'error', title: 'The check did not run', lines: [errorSentence(e), 'Nothing was created.'] });
    } finally {
      setBusy(null);
    }
  };

  const launch = async () => {
    setBusy('launch');
    setOutcome(null);
    try {
      const id = status === 'launch_unknown' ? draftId : await save();
      if (!id) return;
      const res = await googleAdsService.launch(ws, id);
      if (res.launched) {
        setStatus('launched');
        setOutcome({
          tone: 'success',
          title: res.recovered ? 'The campaign was already in Google Ads' : 'Campaign created paused',
          lines: [
            res.recovered
              ? 'The earlier launch had gone through. The draft is now marked launched; nothing new was created.'
              : 'Nothing spends until someone enables it on the Overview tab.',
          ],
        });
      } else {
        if (res.google_errors?.length) setStatus('failed');
        setOutcome({
          tone: 'error',
          title: res.google_errors?.length ? 'Google refused the campaign' : 'The draft was not launched',
          lines: res.google_errors?.length ? res.google_errors : [res.error ?? 'Fix the errors listed in the form first.'],
        });
      }
      onChanged();
    } catch (e) {
      if (isOutcomeUnknown(e)) {
        setStatus('launch_unknown');
        setOutcome({
          tone: 'warning',
          title: 'Outcome unknown',
          lines: [
            'Google Ads did not answer, so it is not known whether the campaign was created.',
            'Launching again checks Google first and recovers the campaign if it exists; it does not create a second one.',
          ],
        });
        onChanged();
      } else {
        setOutcome({ tone: 'error', title: 'The draft was not launched', lines: [errorSentence(e)] });
      }
    } finally {
      setBusy(null);
      setConfirmLaunch(false);
    }
  };

  const strategy = spec.bidding.strategy;
  const availableLanguages = languages.filter((l) => !spec.languages.some((c) => c.id === l.id));

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>{normalized.name || 'New Campaign Draft'}</CardTitle>
          <CardDescription>
            A Search campaign. Launching creates it paused in Google Ads; nothing spends until someone enables it.
          </CardDescription>
        </div>
        <Button variant="ghost" onClick={onClose}><ArrowLeft /> Back to drafts</Button>
      </CardHeader>

      <CardContent className="space-y-6">
        {status === 'launched' && (
          <Notice
            tone="success"
            title="This draft is launched and can no longer be edited"
            action={<Button variant="outline" onClick={() => ctx.goToTab('overview')}>Open overview</Button>}
          >
            <p>The campaign lives in Google Ads now. Enable, pause or change its budget on the Overview tab.</p>
          </Notice>
        )}
        {status === 'launching' && (
          <Notice tone="warning" title="This draft is being launched right now">
            <p>It cannot be edited until the launch settles.</p>
          </Notice>
        )}
        {status === 'launch_unknown' && !outcome && (
          <Notice tone="warning" title="Outcome unknown">
            <p>Google Ads did not answer the last launch, so it is not known whether the campaign was created.</p>
            <p>Launching again checks Google first and recovers the campaign if it exists; it does not create a second one.</p>
          </Notice>
        )}
        {status === 'failed' && draft?.last_error && !outcome && (
          <Notice tone="error" title="Google refused the last launch"><p>{draft.last_error}</p></Notice>
        )}
        {outcome && (
          <Notice tone={outcome.tone} title={outcome.title}>
            {outcome.lines.map((line) => <p key={line}>{line}</p>)}
          </Notice>
        )}

        <fieldset disabled={readOnly} className="min-w-0 space-y-6 disabled:opacity-80">
          <FormSection title="Campaign">
            <FormGrid cols={2}>
              <FormField label="Campaign Name">
                <Input value={spec.name} onChange={(e) => patch((s) => { s.name = e.target.value; })} />
              </FormField>
              <FormField label={`Daily Budget (${currency})`} hint="The most Google may spend on an average day once the campaign is enabled.">
                <MoneyInput value={spec.daily_budget || null} onValueChange={(v) => patch((s) => { s.daily_budget = v ?? 0; })} />
              </FormField>
            </FormGrid>
            <IssueList issues={exactly(issues, 'name', 'daily_budget')} />
          </FormSection>

          <FormSection title="Bidding">
            <FormGrid cols={2}>
              <FormField label="Bidding Strategy">
                <Select value={strategy} onValueChange={(v) => patch((s) => { s.bidding.strategy = v as GoogleAdsBiddingStrategy; })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {GOOGLE_ADS_BIDDING_STRATEGIES.map((b) => <SelectItem key={b} value={b}>{GOOGLE_ADS_BIDDING_LABELS[b]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              {strategy === 'TARGET_CPA' && (
                <FormField label={`Target CPA (${currency})`} hint="What one conversion should cost on average.">
                  <MoneyInput value={spec.bidding.target_cpa ?? null} onValueChange={(v) => patch((s) => { s.bidding.target_cpa = v ?? undefined; })} />
                </FormField>
              )}
              {strategy === 'TARGET_ROAS' && (
                <FormField label="Target ROAS" hint="Conversion value per unit of spend: 4 means 400%.">
                  <MoneyInput value={spec.bidding.target_roas ?? null} onValueChange={(v) => patch((s) => { s.bidding.target_roas = v ?? undefined; })} />
                </FormField>
              )}
              {(strategy === 'MANUAL_CPC' || strategy === 'MAXIMIZE_CLICKS') && (
                <FormField
                  label={`Max CPC (${currency})`}
                  optional={strategy === 'MAXIMIZE_CLICKS'}
                  hint={strategy === 'MANUAL_CPC' ? 'The most to pay for one click, unless an ad group sets its own.' : 'A ceiling on what Google may bid for one click.'}
                >
                  <MoneyInput value={spec.bidding.max_cpc ?? null} onValueChange={(v) => patch((s) => { s.bidding.max_cpc = v ?? undefined; })} />
                </FormField>
              )}
            </FormGrid>
            <IssueList issues={under(issues, 'bidding')} />
          </FormSection>

          <FormSection title="Targeting" description="Where the ads may show, and to speakers of which languages.">
            <FormGrid cols={2}>
              <FormField label="Locations" htmlFor="gads-location-search">
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <Input
                      id="gads-location-search"
                      value={locationQuery}
                      placeholder="City, region or country"
                      onChange={(e) => setLocationQuery(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchLocations(); } }}
                    />
                    <Button type="button" variant="outline" disabled={searching || !locationQuery.trim()} onClick={() => { void searchLocations(); }}>
                      {searching ? <Loader2 className="animate-spin" /> : <Search />} Search
                    </Button>
                  </div>
                  {locationError && (
                    <p className="text-xs text-[hsl(var(--error))]">Could not look up that place: {locationError}</p>
                  )}
                  {locationResults && locationResults.length === 0 && (
                    <p className="text-xs text-muted-foreground">Google knows no targetable place by that name.</p>
                  )}
                  {locationResults && locationResults.length > 0 && (
                    <ul className="max-h-44 divide-y divide-hairline overflow-y-auto rounded-sm border border-hairline">
                      {locationResults.map((loc) => {
                        const chosen = spec.locations.some((c) => c.id === loc.id);
                        return (
                          <li key={loc.id}>
                            <button
                              type="button"
                              disabled={chosen}
                              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-sm hover:bg-surface-hover disabled:opacity-50"
                              onClick={() => patch((s) => { s.locations.push({ id: loc.id, name: loc.name }); })}
                            >
                              <span className="min-w-0 truncate">{loc.name}</span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {[loc.type, loc.reach ? `reach ${formatNumber(loc.reach)}` : null, chosen ? 'added' : null].filter(Boolean).join(' · ')}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <TagList
                    items={spec.locations}
                    empty="No location chosen yet."
                    onRemove={(id) => patch((s) => { s.locations = s.locations.filter((l) => l.id !== id); })}
                  />
                </div>
              </FormField>

              <FormField label="Languages" htmlFor="gads-language-add">
                <div className="space-y-2">
                  {languagesError ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[hsl(var(--error))]">
                      Could not list languages: {languagesError}
                      <Button type="button" variant="outline" size="sm" onClick={() => { void loadLanguages(); }}><RefreshCw />Retry</Button>
                    </div>
                  ) : (
                    <Select
                      value=""
                      onValueChange={(id) => {
                        const lang = languages.find((l) => l.id === id);
                        if (lang) patch((s) => { s.languages.push({ id: lang.id, name: lang.name }); });
                      }}
                    >
                      <SelectTrigger id="gads-language-add"><SelectValue placeholder="Add a language" /></SelectTrigger>
                      <SelectContent>
                        {availableLanguages.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  <TagList
                    items={spec.languages}
                    empty="No language chosen: Google targets every language."
                    onRemove={(id) => patch((s) => { s.languages = s.languages.filter((l) => l.id !== id); })}
                  />
                </div>
              </FormField>
            </FormGrid>
            <IssueList issues={exactly(issues, 'locations', 'languages')} />

            <FormGrid cols={2}>
              <FormField label="Search Partners" htmlFor="gads-search-partners" hint="Also show on sites that use Google search.">
                <Switch
                  id="gads-search-partners"
                  checked={spec.networks.search_partners}
                  onCheckedChange={(v) => patch((s) => { s.networks.search_partners = v; })}
                />
              </FormField>
              <FormField label="Display Network" htmlFor="gads-display" hint="Also show as banners on other websites.">
                <Switch
                  id="gads-display"
                  checked={spec.networks.display}
                  onCheckedChange={(v) => patch((s) => { s.networks.display = v; })}
                />
              </FormField>
            </FormGrid>
            <IssueList issues={under(issues, 'networks')} />
          </FormSection>

          <FormSection title="Campaign Negative Keywords" description="Searches no ad in this campaign should show for.">
            <KeywordRows rows={spec.negative_keywords} noun="Negative keyword" onChange={(next) => patch((s) => { s.negative_keywords = next; })} />
            <IssueList issues={under(issues, 'negative_keywords')} />
          </FormSection>

          <FormSection title="Callouts" description={`Short selling points shown under the ad, up to ${L.calloutChars} characters each.`}>
            <CountedList values={spec.callouts} limit={L.calloutChars} noun="Callout" onChange={(next) => patch((s) => { s.callouts = next; })} />
            <IssueList issues={under(issues, 'callouts')} />
          </FormSection>

          <FormSection
            title="Ad Groups"
            description="Each ad group pairs a set of keywords with the ads that answer them."
            action={<Button type="button" variant="outline" size="sm" onClick={() => patch((s) => { s.ad_groups.push(blankAdGroup()); })}><Plus /> Add ad group</Button>}
          >
            <IssueList issues={exactly(issues, 'ad_groups')} />
            <div className="space-y-4">
              {spec.ad_groups.map((group, gi) => {
                const gp = `ad_groups.${gi}`;
                return (
                  <div key={gi} className="space-y-4 rounded-md border border-hairline bg-surface-sunken p-3">
                    <div className="flex items-end gap-2">
                      <FormGrid cols={2} className="min-w-0 flex-1">
                        <FormField label="Ad Group Name">
                          <Input value={group.name} onChange={(e) => patchGroup(gi, (g) => { g.name = e.target.value; })} />
                        </FormField>
                        {strategy === 'MANUAL_CPC' && (
                          <FormField label={`Ad Group Max CPC (${currency})`} optional>
                            <MoneyInput value={group.max_cpc ?? null} onValueChange={(v) => patchGroup(gi, (g) => { g.max_cpc = v ?? undefined; })} />
                          </FormField>
                        )}
                      </FormGrid>
                      <Button
                        type="button" variant="ghost" size="icon" aria-label={`Remove ad group ${gi + 1}`}
                        onClick={() => patch((s) => { s.ad_groups.splice(gi, 1); })}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    <IssueList issues={exactly(issues, `${gp}.name`)} />

                    <FormField label="Keywords" hint={`Up to ${L.keywordChars} characters and ${L.keywordWords} words each.`}>
                      <KeywordRows rows={group.keywords} noun="Keyword" onChange={(next) => patchGroup(gi, (g) => { g.keywords = next; })} />
                    </FormField>
                    <IssueList issues={under(issues, `${gp}.keywords`)} />

                    <div className="space-y-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <h4 className="text-xs font-semibold text-foreground">Responsive Search Ads</h4>
                        <Button type="button" variant="ghost" size="sm" onClick={() => patchGroup(gi, (g) => { g.ads.push(blankAd()); })}>
                          <Plus /> Add ad
                        </Button>
                      </div>
                      <IssueList issues={exactly(issues, `${gp}.ads`)} />
                      {group.ads.map((ad, ai) => (
                        <div key={ai} className="space-y-3 rounded-md border border-hairline bg-card p-3">
                          <div className="flex items-end gap-2">
                            <FormField label="Final URL" className="flex-1" hint="The landing page, starting with https://.">
                              <Input value={ad.final_url} placeholder="https://" onChange={(e) => patchAd(gi, ai, (a) => { a.final_url = e.target.value; })} />
                            </FormField>
                            <Button
                              type="button" variant="ghost" size="icon" aria-label={`Remove ad ${ai + 1}`} className="mb-5"
                              onClick={() => patchGroup(gi, (g) => { g.ads.splice(ai, 1); })}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                          <FormGrid cols={2}>
                            <FormField label="Headlines" hint={`${L.headlineMin} to ${L.headlineMax}, up to ${L.headlineChars} characters each.`}>
                              <CountedList
                                values={ad.headlines} limit={L.headlineChars} max={L.headlineMax} noun="Headline"
                                onChange={(next) => patchAd(gi, ai, (a) => { a.headlines = next; })}
                              />
                            </FormField>
                            <FormField label="Descriptions" hint={`${L.descriptionMin} to ${L.descriptionMax}, up to ${L.descriptionChars} characters each.`}>
                              <CountedList
                                values={ad.descriptions} limit={L.descriptionChars} max={L.descriptionMax} noun="Description"
                                onChange={(next) => patchAd(gi, ai, (a) => { a.descriptions = next; })}
                              />
                            </FormField>
                            <FormField label="Display Path 1" optional>
                              <CountedInput value={ad.path1 ?? ''} limit={L.pathChars} name="Display path 1" onChange={(v) => patchAd(gi, ai, (a) => { a.path1 = v; })} />
                            </FormField>
                            <FormField label="Display Path 2" optional>
                              <CountedInput value={ad.path2 ?? ''} limit={L.pathChars} name="Display path 2" onChange={(v) => patchAd(gi, ai, (a) => { a.path2 = v; })} />
                            </FormField>
                          </FormGrid>
                          <IssueList issues={under(issues, `${gp}.ads.${ai}`)} />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </FormSection>
        </fieldset>
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {errorCount > 0 && <Badge variant="error">{errorCount} to fix</Badge>}
          {warningCount > 0 && <Badge variant="warning">{warningCount} to review</Badge>}
          {issues.length === 0 && <Badge variant="success">No issues</Badge>}
          {errorCount > 0 && <span>Google would refuse the draft until the errors are fixed.</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status === 'launch_unknown' ? (
            <Button disabled={busy !== null} onClick={() => { void launch(); }}>
              {busy === 'launch' && <Loader2 className="animate-spin" />} Launch again
            </Button>
          ) : !readOnly && (
            <>
              <Button variant="outline" disabled={busy !== null || !normalized.name} onClick={() => { void saveDraft(); }}>
                {busy === 'save' && <Loader2 className="animate-spin" />} Save draft
              </Button>
              <Button variant="outline" disabled={busy !== null || errorCount > 0} onClick={() => { void checkWithGoogle(); }}>
                {busy === 'check' && <Loader2 className="animate-spin" />} Check with Google
              </Button>
              <Button disabled={busy !== null || errorCount > 0} onClick={() => setConfirmLaunch(true)}>Launch paused</Button>
            </>
          )}
        </div>
      </CardFooter>

      <ConfirmDialog
        open={confirmLaunch}
        onOpenChange={setConfirmLaunch}
        title="Launch this campaign paused?"
        confirmLabel="Launch paused"
        busy={busy === 'launch'}
        onConfirm={() => { void launch(); }}
      >
        <p>“{normalized.name}” is created in Google Ads with the status <span className="font-semibold text-foreground">Paused</span>.</p>
        <p>Nothing spends until someone enables it. Once enabled, it may spend up to{' '}
          <span className="font-semibold text-foreground">{money(normalized.daily_budget, currency)} per day</span>.
        </p>
        <p>After launching, the draft can no longer be edited.</p>
      </ConfirmDialog>
    </Card>
  );
};
