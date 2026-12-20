import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Checkbox } from '@/components/core/ui/checkbox';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { VAT_COUNTRY_OPTIONS } from '@/lib/vatCountries';
import type { MailRuleMailbox } from '@/services/mailRulesApi';
import { INBOX_DOCUMENT_KINDS, INBOX_DOCUMENT_KIND_LABELS } from '../inboxDocumentKinds';
import { countryCode, type MailRuleSpec, type MailRuleWhen } from '../mailRules';
import { MAIL_RULE_WORDS } from '../mailRuleWords';

const KINDS = INBOX_DOCUMENT_KINDS.filter((k) => k !== 'unknown').map((k) => ({ value: k as string, label: INBOX_DOCUMENT_KIND_LABELS[k] }));
const COUNTRIES = VAT_COUNTRY_OPTIONS.map((c) => ({ value: countryCode(c.code) ?? c.code, label: c.name })).sort((a, b) => a.label.localeCompare(b.label));

const parse = (v: string) => [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean))];

const ListInput: React.FC<{ id?: string; value: string[]; placeholder: string; onChange: (v: string[]) => void }> = ({ id, value, placeholder, onChange }) => {
  const [text, setText] = useState(value.join(', '));
  const shown = parse(text).join('|') === value.join('|') ? text : value.join(', ');
  return <Input id={id} value={shown} placeholder={placeholder} onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)); }} />;
};

const PickMany: React.FC<{
  id?: string; value: string[]; options: Array<{ value: string; label: string }>; name: (v: string) => string; placeholder: string; onChange: (v: string[]) => void;
}> = ({ id, value, options, name, placeholder, onChange }) => (
  <div className="space-y-1.5">
    <Select value="" onValueChange={(v) => { if (v) onChange([...value, v]); }}>
      <SelectTrigger id={id}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{options.filter((o) => !value.includes(o.value)).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
    {value.length > 0 && (
      <div className="flex flex-wrap gap-1.5">
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-surface-sunken px-2 py-0.5 text-xs">
            {name(v)}
            <button type="button" aria-label={`Remove ${name(v)}`} className="text-muted-foreground hover:text-foreground" onClick={() => onChange(value.filter((x) => x !== v))}><X className="w-3 h-3" /></button>
          </span>
        ))}
      </div>
    )}
  </div>
);

/** Which mailboxes and which emails: the one editor for the Inbox screen and the automation builder. */
export const MailRuleFields: React.FC<{
  rule: MailRuleSpec; mailboxes: MailRuleMailbox[]; cols?: 1 | 2; onChange: (rule: MailRuleSpec) => void;
}> = ({ rule, mailboxes, cols = 2, onChange }) => {
  const when = rule.when ?? {};
  const set = <K extends keyof MailRuleWhen>(key: K, value: MailRuleWhen[K] | undefined) => {
    const next = { ...when };
    if (value === undefined || (Array.isArray(value) && !value.length)) delete next[key]; else next[key] = value;
    onChange({ ...rule, when: next });
  };
  const unseen = rule.sources.filter((s) => !mailboxes.some((m) => m.id === s)).map((id) => ({ id, label: 'A mailbox you cannot see', personal: false }));
  const country = when.country;
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <span className="text-xs font-semibold">Mailboxes It Watches</span>
        <div className="flex flex-col gap-1.5">
          {[...mailboxes, ...unseen].map((m) => (
            <label key={m.id} className="inline-flex flex-wrap items-center gap-1.5 text-sm">
              <Checkbox checked={rule.sources.includes(m.id)} onCheckedChange={(v) => onChange({ ...rule, sources: v === true ? [...rule.sources, m.id] : rule.sources.filter((x) => x !== m.id) })} />
              <span className="min-w-0 break-words">{m.label}</span>
              {m.id !== 'inbox' && mailboxes.includes(m) && <span className="text-xs text-muted-foreground">{m.personal ? 'your Gmail' : 'shared Gmail'}</span>}
            </label>
          ))}
        </div>
        {mailboxes.some((m) => m.personal && rule.sources.includes(m.id)) && (
          <p className="text-xs text-muted-foreground">A rule on your own Gmail is seen and approved only by you.</p>
        )}
      </div>
      <FormGrid cols={cols}>
        <FormField label="Document Attached">
          <PickMany value={when.kinds ?? []} options={KINDS} name={MAIL_RULE_WORDS.kind} placeholder={when.kinds?.length ? 'Add another' : 'Any'} onChange={(v) => set('kinds', v)} />
        </FormField>
        <FormField label="Billed To" hint="Company names or VAT numbers on the document, separated by commas. Greek or English spelling and EE, SP or LTD make no difference."><ListInput value={when.billed_to ?? []} placeholder="Any company" onChange={(v) => set('billed_to', v)} /></FormField>
        <div className="space-y-1.5">
          <FormField label="Sender's Country">
            <Select value={country ? country.mode : 'any'} onValueChange={(v) => set('country', v === 'any' ? undefined : { mode: v as 'outside' | 'inside', codes: country?.codes ?? [] })}>
              <SelectTrigger aria-label="Sender's Country"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any</SelectItem>
                <SelectItem value="outside">Outside These Countries</SelectItem>
                <SelectItem value="inside">Only These Countries</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {country && (
            <PickMany value={country.codes} options={COUNTRIES} name={MAIL_RULE_WORDS.country} placeholder="Add a country" onChange={(codes) => set('country', { ...country, codes })} />
          )}
        </div>
        <FormField label="From" hint="Addresses or domains, separated by commas."><ListInput value={when.from ?? []} placeholder="supplier.com" onChange={(v) => set('from', v)} /></FormField>
        <FormField label="Sent To" hint="Which of your addresses it arrived at."><ListInput value={when.delivered_to ?? []} placeholder="Any" onChange={(v) => set('delivered_to', v)} /></FormField>
        <FormField label="Mentions" hint="One of these words is enough."><ListInput value={when.keywords ?? []} placeholder="delay, refund" onChange={(v) => set('keywords', v)} /></FormField>
        <FormField label="Attachment">
          <Select value={typeof when.has_attachment === 'boolean' ? String(when.has_attachment) : 'any'} onValueChange={(v) => set('has_attachment', v === 'any' ? undefined : v === 'true')}>
            <SelectTrigger aria-label="Attachment"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="any">With or Without</SelectItem>
              <SelectItem value="true">Has an Attachment</SelectItem>
              <SelectItem value="false">No Attachment</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </FormGrid>
    </div>
  );
};
