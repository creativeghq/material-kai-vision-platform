import React, { useState, useEffect, useMemo, useRef } from 'react';
import { User, Pencil, Save, Loader2, X, Globe, MapPin, Building2, Briefcase, Eye, Plus, Trash2, Check, Star, Tag, ChevronsUpDown, DollarSign, Link as LinkIcon, ChevronDown, ChevronUp, ExternalLink, BarChart2, Calendar, Grid3x3, Mail, MessageCircle, FileText, Layers, Wrench, BadgeCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import { useModule } from '@/modules/_core';
import { Badge } from '@/components/core/ui/badge';
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/core/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { flowEventService } from '@/services/flows/flowEventService';
import { primeDisplayProfile } from '@/services/displayProfilesService';
import { PROFESSIONAL_TYPE_LABELS } from '@/lib/materialCategories';
import { BusinessSection } from '@/components/core/Profile/BusinessSection';
import { AppearanceSection } from '@/components/core/Profile/AppearanceSection';
import { PushNotificationsCard } from '@/components/core/Profile/PushNotificationsCard';
import { MarketplaceParticipationCard } from '@/components/core/Profile/MarketplaceParticipationCard';
import { SupplierIdentityClaimCard } from '@/components/core/Profile/SupplierIdentityClaimCard';
import { ProfileHero, type ProfileHeroStat, type ProfileStrengthItem } from '@/components/core/Profile/ProfileHero';
import { EmailSignatureCard } from '@/components/core/Profile/EmailSignatureCard';
import { useComposerSettings } from '@/pages/Inbox/useComposerSettings';
import type { SignatureCard } from '@/utils/emailSignature';
import { formatNumber, formatMoney } from '@/utils/decimal';
import { HubEmptyState } from '@/components/core/hub';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useQuotaErrorHandler } from '@/hooks/useQuotaErrorHandler';
import {
  servicesService,
  type ProfileService,
  type ProfileServiceInput,
  type ServiceItem as WorkspaceService,
} from '@/modules/finance/services/servicesService';

const MAX_AVATAR_SIZE = 2 * 1024 * 1024;

type ProfessionalType =
  | 'architect_designer' | 'supplier' | 'sourcing_agent' | 'consultant' | 'other' | null;

// ─── Country codes ────────────────────────────────────────────────────────────
const COUNTRY_CODES = [
  { code: '+1',   flag: '🇺🇸', name: 'United States' },
  { code: '+1',   flag: '🇨🇦', name: 'Canada' },
  { code: '+44',  flag: '🇬🇧', name: 'United Kingdom' },
  { code: '+61',  flag: '🇦🇺', name: 'Australia' },
  { code: '+64',  flag: '🇳🇿', name: 'New Zealand' },
  { code: '+353', flag: '🇮🇪', name: 'Ireland' },
  { code: '+49',  flag: '🇩🇪', name: 'Germany' },
  { code: '+33',  flag: '🇫🇷', name: 'France' },
  { code: '+34',  flag: '🇪🇸', name: 'Spain' },
  { code: '+39',  flag: '🇮🇹', name: 'Italy' },
  { code: '+31',  flag: '🇳🇱', name: 'Netherlands' },
  { code: '+32',  flag: '🇧🇪', name: 'Belgium' },
  { code: '+41',  flag: '🇨🇭', name: 'Switzerland' },
  { code: '+43',  flag: '🇦🇹', name: 'Austria' },
  { code: '+46',  flag: '🇸🇪', name: 'Sweden' },
  { code: '+47',  flag: '🇳🇴', name: 'Norway' },
  { code: '+45',  flag: '🇩🇰', name: 'Denmark' },
  { code: '+358', flag: '🇫🇮', name: 'Finland' },
  { code: '+351', flag: '🇵🇹', name: 'Portugal' },
  { code: '+30',  flag: '🇬🇷', name: 'Greece' },
  { code: '+48',  flag: '🇵🇱', name: 'Poland' },
  { code: '+420', flag: '🇨🇿', name: 'Czech Republic' },
  { code: '+36',  flag: '🇭🇺', name: 'Hungary' },
  { code: '+40',  flag: '🇷🇴', name: 'Romania' },
  { code: '+7',   flag: '🇷🇺', name: 'Russia' },
  { code: '+380', flag: '🇺🇦', name: 'Ukraine' },
  { code: '+90',  flag: '🇹🇷', name: 'Turkey' },
  { code: '+972', flag: '🇮🇱', name: 'Israel' },
  { code: '+971', flag: '🇦🇪', name: 'UAE' },
  { code: '+966', flag: '🇸🇦', name: 'Saudi Arabia' },
  { code: '+20',  flag: '🇪🇬', name: 'Egypt' },
  { code: '+27',  flag: '🇿🇦', name: 'South Africa' },
  { code: '+234', flag: '🇳🇬', name: 'Nigeria' },
  { code: '+254', flag: '🇰🇪', name: 'Kenya' },
  { code: '+91',  flag: '🇮🇳', name: 'India' },
  { code: '+92',  flag: '🇵🇰', name: 'Pakistan' },
  { code: '+880', flag: '🇧🇩', name: 'Bangladesh' },
  { code: '+94',  flag: '🇱🇰', name: 'Sri Lanka' },
  { code: '+86',  flag: '🇨🇳', name: 'China' },
  { code: '+81',  flag: '🇯🇵', name: 'Japan' },
  { code: '+82',  flag: '🇰🇷', name: 'South Korea' },
  { code: '+66',  flag: '🇹🇭', name: 'Thailand' },
  { code: '+65',  flag: '🇸🇬', name: 'Singapore' },
  { code: '+60',  flag: '🇲🇾', name: 'Malaysia' },
  { code: '+62',  flag: '🇮🇩', name: 'Indonesia' },
  { code: '+63',  flag: '🇵🇭', name: 'Philippines' },
  { code: '+84',  flag: '🇻🇳', name: 'Vietnam' },
  { code: '+55',  flag: '🇧🇷', name: 'Brazil' },
  { code: '+54',  flag: '🇦🇷', name: 'Argentina' },
  { code: '+56',  flag: '🇨🇱', name: 'Chile' },
  { code: '+57',  flag: '🇨🇴', name: 'Colombia' },
  { code: '+52',  flag: '🇲🇽', name: 'Mexico' },
];

function parsePhone(raw: string): { dialCode: string; number: string } {
  const match = COUNTRY_CODES.map(c => c.code).find(c => raw.startsWith(c + ' ') || raw.startsWith(c));
  if (match) {
    return { dialCode: match, number: raw.slice(match.length).trimStart() };
  }
  return { dialCode: '+1', number: raw };
}

// ─── Phone input with country code dropdown ───────────────────────────────────
function PhoneInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { dialCode, number } = parsePhone(value);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selected = COUNTRY_CODES.find(c => c.code === dialCode) ?? COUNTRY_CODES[0];

  const filtered = search
    ? COUNTRY_CODES.filter(c =>
        c.name.toLowerCase().includes(search.toLowerCase()) ||
        c.code.includes(search),
      )
    : COUNTRY_CODES;

  const setDialCode = (code: string) => {
    onChange(`${code} ${number}`);
    setOpen(false);
    setSearch('');
  };

  return (
    <div className="flex gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="flex items-center gap-1.5 h-10 px-3 rounded-md border bg-background text-sm hover:bg-accent transition-colors shrink-0"
          >
            <span className="text-base leading-none">{selected.flag}</span>
            <span className="text-muted-foreground">{selected.code}</span>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-64 p-0" align="start">
          <div className="p-2 border-b">
            <input
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search country…"
              className="w-full text-sm outline-none bg-transparent placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-56 overflow-y-auto">
            {filtered.map((c, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setDialCode(c.code)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-accent transition-colors text-left ${c.code === dialCode ? 'bg-primary/10 text-primary' : ''}`}
              >
                <span className="text-base">{c.flag}</span>
                <span className="flex-1 truncate">{c.name}</span>
                <span className="text-muted-foreground text-xs">{c.code}</span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      <Input
        value={number}
        onChange={e => onChange(`${dialCode} ${e.target.value}`)}
        placeholder="555 123 4567"
        className="flex-1"
      />
    </div>
  );
}

// ─── Location autocomplete via Nominatim (OpenStreetMap) ─────────────────────
interface NominatimResult { display_name: string; }

function LocationAutocomplete({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [query, setQuery] = useState(value);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setQuery(value); }, [value]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.length < 3) { setSuggestions([]); setOpen(false); return; }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&addressdetails=1&limit=6&featuretype=city`,
          { headers: { 'Accept-Language': 'en' } },
        );
        const data: NominatimResult[] = await res.json();
        // Simplify to "City, Country" format
        const seen = new Set<string>();
        const results: string[] = [];
        for (const r of data) {
          const parts = r.display_name.split(',');
          const simplified = parts.length >= 2
            ? `${parts[0].trim()}, ${parts[parts.length - 1].trim()}`
            : r.display_name;
          if (!seen.has(simplified)) { seen.add(simplified); results.push(simplified); }
        }
        setSuggestions(results);
        setOpen(results.length > 0);
      } catch { /* ignore */ }
      setLoading(false);
    }, 400);
  }, [query]);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const select = (s: string) => { setQuery(s); onChange(s); setOpen(false); setSuggestions([]); };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        {loading && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground animate-spin" />}
        <Input
          value={query}
          onChange={e => { setQuery(e.target.value); onChange(e.target.value); }}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          placeholder="Search city or country…"
          className="pl-9"
        />
      </div>
      {open && suggestions.length > 0 && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-card shadow-lg overflow-hidden">
          {suggestions.map((s, i) => (
            <button
              key={i}
              type="button"
              onMouseDown={() => select(s)}
              className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-accent transition-colors text-left"
            >
              <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Types ────────────────────────────────────────────────────────────────────
interface PersonalData {
  full_name: string; company: string; phone: string; address: string;
  bio: string; avatar_url: string; location: string; website_url: string;
  professional_type: ProfessionalType;
}

/**
 * A service on a profile IS a Finance service (`products`, item_type='service') this member has
 * listed — the public shape, re-exported under the name the marketplace surfaces already import.
 * The jsonb blob with a free-text price that used to live on `user_profiles` is gone: nothing
 * could invoice it, and Finance had a second list nobody on the profile could see.
 */
export type ServiceItem = ProfileService;

/** What the profile form edits. Price NULL = "on request": shown, but not orderable. */
type ServiceFormData = ProfileServiceInput;

interface FactoryOption { name: string; source: string; }

const EMPTY_PERSONAL: PersonalData = {
  full_name: '', company: '', phone: '', address: '',
  bio: '', avatar_url: '', location: '', website_url: '',
  professional_type: null,
};

const EMPTY_SERVICE: ServiceFormData = {
  name: '', description: '', unit: '', price: null, currency: 'EUR', previous_work: [],
};

// ─── Searchable combobox ──────────────────────────────────────────────────────
function SearchCombobox({
  options, value, onSelect, placeholder = 'Search…', emptyText = 'No results.', id,
}: {
  options: { value: string; label: string; sub?: string }[];
  value: string; onSelect: (v: string) => void;
  // Forwarded to the trigger so a <label htmlFor> can name it. Without this the combobox is
  // announced only by its current value, and an empty one announces the placeholder as if it
  // were the field's name.
  placeholder?: string; emptyText?: string; id?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" role="combobox" aria-expanded={open}
          className="w-full justify-between font-normal text-sm">
          <span className={selected ? '' : 'text-muted-foreground'}>
            {selected ? selected.label : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-full p-0" align="start">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem key={o.value} value={o.label}
                  onSelect={() => { onSelect(o.value); setOpen(false); }}>
                  <Check className={`mr-2 h-4 w-4 ${value === o.value ? 'opacity-100' : 'opacity-0'}`} />
                  <div>
                    <p className="text-sm">{o.label}</p>
                    {o.sub && <p className="text-xs text-muted-foreground">{o.sub}</p>}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ─── Service form (add / edit) ────────────────────────────────────────────────
function ServiceForm({
  initial,
  onSave,
  onCancel,
  busy = false,
}: {
  initial: ServiceFormData;
  onSave: (data: ServiceFormData) => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const [form, setForm] = useState<ServiceFormData>(initial);
  const [newWorkTitle, setNewWorkTitle] = useState('');
  const [newWorkUrl, setNewWorkUrl] = useState('');

  const addWork = () => {
    if (!newWorkTitle.trim()) return;
    setForm((p) => ({
      ...p,
      previous_work: [...(p.previous_work ?? []), { title: newWorkTitle.trim(), url: newWorkUrl.trim() || undefined }],
    }));
    setNewWorkTitle('');
    setNewWorkUrl('');
  };

  const removeWork = (i: number) =>
    setForm((p) => ({ ...p, previous_work: p.previous_work?.filter((_, idx) => idx !== i) }));

  return (
    <div className="rounded-sm border bg-muted/20 p-4 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="profiletab-service-name" className="text-xs text-muted-foreground">Service name *</label>
          <Input id="profiletab-service-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. Interior Design Consultation" autoFocus />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="profiletab-unit" className="text-xs text-muted-foreground">Unit</label>
          <Input id="profiletab-unit" value={form.unit ?? ''} onChange={(e) => setForm({ ...form, unit: e.target.value })}
            placeholder="hour, job, m²" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="profiletab-price" className="text-xs text-muted-foreground flex items-center gap-1">
            <DollarSign className="h-3 w-3" /> Price (net, before VAT)
          </label>
          <div className="flex gap-2">
            <MoneyInput id="profiletab-price" className="flex-1" value={form.price} onValueChange={(v) => setForm({ ...form, price: v })} placeholder="Leave empty for on request" />
            <Select value={form.currency ?? 'EUR'} onValueChange={(v) => setForm({ ...form, currency: v })}>
              <SelectTrigger className="w-24" aria-label="Currency"><SelectValue /></SelectTrigger>
              <SelectContent>{['EUR', 'USD', 'GBP'].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <p className="text-[11px] text-muted-foreground">
            A priced service can be hired and paid from your profile. Without a price it is shown as on request and a hire is an enquiry.
          </p>
        </div>
        <div className="space-y-1.5 md:col-span-2">
          <label htmlFor="profiletab-description" className="text-xs text-muted-foreground">Description</label>
          <Textarea id="profiletab-description" value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Describe what's included in this service…" rows={2} className="resize-none" />
        </div>
      </div>

      {/* Previous work */}
      <div className="space-y-2">
        <span className="text-xs text-muted-foreground flex items-center gap-1">
          <LinkIcon className="h-3 w-3" /> Previous Work
        </span>
        {(form.previous_work ?? []).map((w, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            {w.url ? (
              <a href={w.url} target="_blank" rel="noopener noreferrer"
                className="text-primary hover:underline flex-1 truncate">{w.title}</a>
            ) : (
              <span className="flex-1 truncate">{w.title}</span>
            )}
            <button onClick={() => removeWork(i)} className="text-muted-foreground hover:text-destructive shrink-0">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <Input value={newWorkTitle} onChange={(e) => setNewWorkTitle(e.target.value)}
            placeholder="Project title" className="flex-1 text-sm h-8" />
          <Input value={newWorkUrl} onChange={(e) => setNewWorkUrl(e.target.value)}
            placeholder="URL (optional)" className="flex-1 text-sm h-8" />
          <Button type="button" size="sm" variant="outline" className="h-8" onClick={addWork}
            disabled={!newWorkTitle.trim()}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex gap-2 justify-end pt-1">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={() => onSave(form)} disabled={!form.name.trim() || busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />} Save service
        </Button>
      </div>
    </div>
  );
}

// ─── Service card (display) ───────────────────────────────────────────────────
function ServiceCard({
  service,
  onEdit,
  onUnlist,
}: {
  service: ServiceItem;
  onEdit: () => void;
  onUnlist: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = service.description || (service.previous_work?.length ?? 0) > 0;

  return (
    <div className="rounded-sm border bg-card overflow-hidden">
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm">{service.name}</p>
            <Badge variant="secondary" className="mt-1 text-xs gap-1 tabular-nums">
              <DollarSign className="h-2.5 w-2.5" />
              {service.list_price != null
                ? `${formatMoney(service.list_price, service.currency)}${service.unit ? ` / ${service.unit}` : ''} + VAT`
                : 'On request'}
            </Badge>
          </div>
          <div className="flex gap-1 shrink-0">
            <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" onClick={onUnlist}
              aria-label="Remove from profile" title="Remove from your profile (it stays sellable under Finance → Settings → Catalogue → Services)">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {service.description && !expanded && (
          <p className="text-xs text-muted-foreground mt-2 line-clamp-2">{service.description}</p>
        )}
      </div>

      {hasDetails && (
        <>
          {expanded && (
            <div className="px-4 pb-3 space-y-3 border-t pt-3">
              {service.description && (
                <p className="text-sm text-muted-foreground leading-relaxed">{service.description}</p>
              )}
              {(service.previous_work?.length ?? 0) > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1.5">Previous Work</p>
                  <div className="space-y-1">
                    {service.previous_work!.map((w, i) => (
                      <div key={i}>
                        {w.url ? (
                          <a href={w.url} target="_blank" rel="noopener noreferrer"
                            className="text-sm text-primary hover:underline flex items-center gap-1">
                            <LinkIcon className="h-3 w-3 shrink-0" />{w.title}
                          </a>
                        ) : (
                          <p className="text-sm">{w.title}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            onClick={() => setExpanded((v) => !v)}
            className="w-full flex items-center justify-center gap-1 py-1.5 text-xs text-muted-foreground hover:text-foreground border-t bg-muted/20 hover:bg-muted/40 transition-colors"
          >
            {expanded ? <><ChevronUp className="h-3 w-3" />Show less</> : <><ChevronDown className="h-3 w-3" />Show details</>}
          </button>
        </>
      )}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────
export const ProfileTab: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  // A service belongs to the business that invoices it, so the profile lists services of the
  // ACTIVE workspace; the public page shows every workspace's listings for this member.
  const { activeWorkspaceId, activeWorkspace } = useWorkspace();
  const composer = useComposerSettings(activeWorkspaceId, user?.id ?? null);
  const [signatureDesignerOpen, setSignatureDesignerOpen] = useState(false);
  const [business, setBusiness] = useState<{ name: string; website: string; logoUrl: string }>({ name: '', website: '', logoUrl: '' });
  const handleQuota = useQuotaErrorHandler();

  const [personal, setPersonal] = useState<PersonalData>(EMPTY_PERSONAL);
  const [personalForm, setPersonalForm] = useState<PersonalData>(EMPTY_PERSONAL);
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [savingPersonal, setSavingPersonal] = useState(false);

  const [isPublic, setIsPublic] = useState(false);
  const [showListings, setShowListings] = useState(true); // Show property listings on public profile
  const { enabled: realEstateEnabled } = useModule('real-estate');
  const [services, setServices] = useState<ServiceItem[]>([]);
  // Every service of the active workspace, so the ones not yet on this profile can be listed
  // with one click instead of being typed a second time.
  const [workspaceServices, setWorkspaceServices] = useState<WorkspaceService[]>([]);
  const [servicesBusy, setServicesBusy] = useState(false);
  const [skillTags, setSkillTags] = useState<string[]>([]);
  const [featuredMoodboardId, setFeaturedMoodboardId] = useState<string | null>(null);
  const [profileViews, setProfileViews] = useState(0);

  // Analytics
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analytics, setAnalytics] = useState<Record<
    | 'followers' | 'totalMoodboardViews' | 'featuredMoodboardViews' | 'hireRequestsTotal' | 'hireRequestsUnread'
    | 'appointmentsTotal' | 'appointmentsPending' | 'appointmentsConfirmed' | 'appointmentsCompleted'
    | 'moodboardQuoteRequests' | 'reviewsCount' | 'reviewsAvg' | 'quotesCreated' | 'projectsCreated' | 'moodboardComments',
    number | null
  >>({
    followers: 0,
    totalMoodboardViews: 0,
    featuredMoodboardViews: 0,
    hireRequestsTotal: 0,
    hireRequestsUnread: 0,
    appointmentsTotal: 0,
    appointmentsPending: 0,
    appointmentsConfirmed: 0,
    appointmentsCompleted: 0,
    moodboardQuoteRequests: 0,
    reviewsCount: 0,
    reviewsAvg: 0,
    quotesCreated: 0,
    projectsCreated: 0,
    moodboardComments: 0,
  });

  const [addingService, setAddingService] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [addingSkill, setAddingSkill] = useState(false);
  const [editingFeatured, setEditingFeatured] = useState(false);

  const [newSkill, setNewSkill] = useState('');

  const [moodboards, setMoodboards] = useState<{ id: string; title: string }[]>([]);
  const [factoryOptions, setFactoryOptions] = useState<FactoryOption[]>([]);

  const [factoryVerified, setFactoryVerified] = useState(false);

  const [factoryClaimedName, setFactoryClaimedName] = useState<string | null>(null);
  const [regRequest, setRegRequest] = useState<{ status: string; rejection_reason?: string | null } | null>(null);
  const [showRegForm, setShowRegForm] = useState(false);
  const [regForm, setRegForm] = useState({ company_name: '', factory_claimed_name: '', message: '' });
  const [regSubmitting, setRegSubmitting] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    Promise.all([loadProfile(), loadMoodboards(), loadFactoryOptions(), loadRegistrationRequest(), loadAnalytics()]);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void loadServices();
  }, [user, activeWorkspaceId]);

  useEffect(() => {
    setBusiness({ name: '', website: '', logoUrl: '' });
    if (!activeWorkspaceId) return;
    let live = true;
    void supabase.from('finance_settings').select('business_name, business_website, business_logo_path')
      .eq('workspace_id', activeWorkspaceId).maybeSingle()
      .then(({ data }) => {
        if (!live || !data) return;
        setBusiness({
          name: data.business_name ?? '',
          website: data.business_website ?? '',
          logoUrl: data.business_logo_path ? supabase.storage.from('generation-images').getPublicUrl(data.business_logo_path).data.publicUrl : '',
        });
      });
    return () => { live = false; };
  }, [activeWorkspaceId]);

  const loadProfile = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('user_profiles')
      .select(
        'full_name, company, phone, address, bio, avatar_url, location, website_url, professional_type,' +
        'is_public, services, skill_tags, featured_moodboard_id, profile_views,' +
        'factory_verified, factory_claimed_name',
      )
      .eq('user_id', user.id)
      .maybeSingle();
    if (!data) return;

    const p: PersonalData = {
      full_name: data.full_name || '', company: data.company || '',
      phone: data.phone || '', address: data.address || '',
      bio: data.bio || '', avatar_url: data.avatar_url || '',
      location: data.location || '', website_url: data.website_url || '',
      professional_type: (data.professional_type as ProfessionalType) ?? null,
    };
    setPersonal(p); setPersonalForm(p);
    setIsPublic(data.is_public ?? false);
    setShowListings((data as any).show_listings ?? true);
    setSkillTags(data.skill_tags ?? []);
    setFeaturedMoodboardId(data.featured_moodboard_id ?? null);
    setProfileViews(data.profile_views ?? 0);
    setFactoryVerified(data.factory_verified ?? false);
    setFactoryClaimedName(data.factory_claimed_name ?? null);
  };

  const loadMoodboards = async () => {
    if (!user) return;
    const { data } = await supabase.from('moodboards').select('id, title')
      .eq('user_id', user.id).order('updated_at', { ascending: false });
    if (data) setMoodboards(data);
  };

  const loadRegistrationRequest = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('factory_registration_requests')
      .select('status, rejection_reason')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) setRegRequest(data);
  };

  const loadFactoryOptions = async () => {
    const { data } = await supabase.rpc('get_distinct_factory_names');
    if (data) setFactoryOptions(data as FactoryOption[]);
  };

  const loadAnalytics = async () => {
    if (!user) return;
    setAnalyticsLoading(true);
    try {
      // A failed read is null (rendered "—"), never 0.
      const [
        { count: fwrCount, error: fwrErr },
        { data: profileData, error: profileErr },
        { data: mbData, error: mbErr },
        { data: hireData, error: hireErr },
        { data: apptData, error: apptErr },
        { data: reviewData, error: reviewErr },
        { count: mqrCount, error: mqrErr },
        { count: quotesCount, error: quotesErr },
        { count: dpCount, error: dpErr },
      ] = await Promise.all([
        supabase.from('user_follows').select('*', { count: 'exact', head: true }).eq('following_id', user.id),
        supabase.from('user_profiles').select('featured_moodboard_id').eq('user_id', user.id).maybeSingle(),
        supabase.from('moodboards').select('id, view_count').eq('user_id', user.id),
        // Hire enquiries are Inbox threads tagged `source: public_profile` (there is no separate
        // contact-request table any more). Read is the participant's own `last_read_at` against
        // the thread's last message — the SAME read state the Inbox shows, rather than a second
        // `is_read` flag that drifted from it.
        supabase.from('inbox_participants')
          .select('last_read_at, inbox_threads!inner(last_message_at, metadata)')
          .eq('user_id', user.id)
          .eq('participant_type', 'member')
          .eq('inbox_threads.metadata->>source', 'public_profile'),
        supabase.from('appointments').select('status').eq('professional_user_id', user.id),
        supabase.from('profile_reviews').select('overall_rating').eq('to_user_id', user.id),
        supabase.from('moodboard_quote_requests').select('*', { count: 'exact', head: true }).eq('moodboard_creator_id', user.id),
        supabase.from('quotes').select('*', { count: 'exact', head: true }).eq('user_id', user.id),
        // `projects`, not `designer_projects` (#378 D2). The old table has 0 rows, no writer
        // anywhere and this count was its ONLY reader, so the tile could read nothing but 0
        // forever — a metric that is a hidden zero rather than a value or a stated reason there
        // is none. The live table is `projects`, which is what "Projects" means everywhere else
        // in the product.
        supabase.from('projects').select('*', { count: 'exact', head: true }).eq('user_id', user.id),
      ]);

      // Moodboard views
      const mbRows = (mbData ?? []) as { id: string; view_count: number }[];
      const totalMbViews = mbErr ? null : mbRows.reduce((s, m) => s + (m.view_count ?? 0), 0);
      const featuredId = profileData?.featured_moodboard_id;
      const featuredViews = mbErr || profileErr ? null
        : featuredId ? (mbRows.find((m) => m.id === featuredId)?.view_count ?? 0) : 0;

      // Moodboard comments (depends on moodboard IDs)
      let mbComments: number | null = mbErr ? null : 0;
      if (!mbErr && mbRows.length > 0) {
        const mbIds = mbRows.map((m) => m.id);
        const { count: cmtCount, error: cmtErr } = await supabase
          .from('moodboard_comments').select('*', { count: 'exact', head: true }).in('moodboard_id', mbIds);
        mbComments = cmtErr ? null : (cmtCount ?? 0);
      }

      // Hire requests. PostgREST types every embed as an array even where the FK makes it
      // one row, so normalize rather than asserting a shape and being wrong on one of them.
      type HireRow = { last_read_at: string | null; inbox_threads: { last_message_at: string } | { last_message_at: string }[] | null };
      const hireRows = (hireData ?? []) as HireRow[];
      const hireTotal = hireRows.length;
      const hireUnread = hireRows.filter((r) => {
        const t = Array.isArray(r.inbox_threads) ? r.inbox_threads[0] : r.inbox_threads;
        if (!t) return false;
        return !r.last_read_at || new Date(t.last_message_at) > new Date(r.last_read_at);
      }).length;

      // Appointments breakdown
      const apptRows = (apptData ?? []) as { status: string }[];
      const apptTotal = apptRows.length;
      const apptPending = apptRows.filter((r) => r.status === 'pending').length;
      const apptConfirmed = apptRows.filter((r) => r.status === 'confirmed').length;
      const apptCompleted = apptRows.filter((r) => r.status === 'completed').length;

      // Reviews
      const revRows = (reviewData ?? []) as { overall_rating: number }[];
      const revCount = revRows.length;
      const revAvg = revCount > 0 ? revRows.reduce((s, r) => s + r.overall_rating, 0) / revCount : 0;

      setAnalytics({
        followers: fwrErr ? null : (fwrCount ?? 0),
        totalMoodboardViews: totalMbViews,
        featuredMoodboardViews: featuredViews,
        hireRequestsTotal: hireErr ? null : hireTotal,
        hireRequestsUnread: hireErr ? null : hireUnread,
        appointmentsTotal: apptErr ? null : apptTotal,
        appointmentsPending: apptErr ? null : apptPending,
        appointmentsConfirmed: apptErr ? null : apptConfirmed,
        appointmentsCompleted: apptErr ? null : apptCompleted,
        moodboardQuoteRequests: mqrErr ? null : (mqrCount ?? 0),
        reviewsCount: reviewErr ? null : revCount,
        reviewsAvg: reviewErr ? null : revAvg,
        quotesCreated: quotesErr ? null : (quotesCount ?? 0),
        projectsCreated: dpErr ? null : (dpCount ?? 0),
        moodboardComments: mbComments,
      });
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const patch = async (fields: Record<string, unknown>) => {
    if (!user) return false;
    const { error } = await supabase.from('user_profiles')
      .update({ ...fields, updated_at: new Date().toISOString() }).eq('user_id', user.id);
    if (error) { toast({ title: 'Error', description: 'Could not save.', variant: 'destructive' }); return false; }
    return true;
  };

  const savePersonal = async () => {
    if (!user) return;
    setSavingPersonal(true);
    const ok = await patch({
      full_name: personalForm.full_name, company: personalForm.company,
      phone: personalForm.phone, address: personalForm.address,
      bio: personalForm.bio, location: personalForm.location,
      website_url: personalForm.website_url, professional_type: personalForm.professional_type,
    });
    if (ok) {
      setPersonal({ ...personalForm });
      primeDisplayProfile(user.id, { fullName: personalForm.full_name || null });
      setEditingPersonal(false);
      toast({ title: 'Profile updated' });
    }
    setSavingPersonal(false);
  };

  const handleVisibilityToggle = async (checked: boolean) => {
    setIsPublic(checked);
    const ok = await patch({ is_public: checked });
    if (!ok) {
      setIsPublic(!checked);
    } else {
      toast({ title: checked ? 'Profile is now public' : 'Profile is now private' });
      if (checked && user) {
        flowEventService.emit('profile_published', {
          user_id: user.id,
          published_at: new Date().toISOString(),
        });
      }
    }
  };

  // ── Services ──────────────────────────────────────────────────
  // A profile service IS a Finance service (products, item_type='service') this member lists.
  // Reads use the same RPC the public page uses; writes go through self-guarding RPCs, because a
  // profile owner is often a plain member and products UPDATE RLS is admin/owner only.
  // `user_profiles.services` — what Discover searches — is a trigger-derived cache of these rows,
  // so nothing here writes it.
  const loadServices = async () => {
    if (!user) return;
    try {
      const [mine, all] = await Promise.all([
        servicesService.listForProfile(user.id),
        activeWorkspaceId ? servicesService.list(activeWorkspaceId) : Promise.resolve([] as WorkspaceService[]),
      ]);
      setServices(mine);
      setWorkspaceServices(all);
    } catch (err) {
      toast({ title: 'Could not load services', description: (err as Error)?.message, variant: 'destructive' });
    }
  };

  const saveService = async (productId: string | null, data: ServiceFormData) => {
    if (!activeWorkspaceId) {
      toast({ title: 'No workspace selected', description: 'A service belongs to the business that invoices it — pick a workspace first.', variant: 'destructive' });
      return;
    }
    setServicesBusy(true);
    try {
      await servicesService.upsertProfileService(activeWorkspaceId, productId, data);
      setAddingService(false);
      setEditingServiceId(null);
      await loadServices();
      toast({
        title: productId ? 'Service updated' : 'Service added',
        description: 'It is on your public profile and in the invoice and quote pickers.',
      });
    } catch (err) {
      // Services count against the plan's `max_services`; route that to the upsell, not a
      // generic failure that only says the row did not save.
      if (!handleQuota(err)) {
        toast({ title: 'Could not save service', description: (err as Error)?.message, variant: 'destructive' });
      }
    } finally {
      setServicesBusy(false);
    }
  };

  const setListing = async (productId: string, listed: boolean) => {
    setServicesBusy(true);
    try {
      await servicesService.setProfileListing(productId, listed);
      await loadServices();
      toast({
        title: listed ? 'Listed on your profile' : 'Removed from your profile',
        description: listed ? undefined : 'It stays sellable under Finance → Settings → Catalogue → Services.',
      });
    } catch (err) {
      toast({ title: 'Could not update the listing', description: (err as Error)?.message, variant: 'destructive' });
    } finally {
      setServicesBusy(false);
    }
  };

  const unlistedWorkspaceServices = workspaceServices.filter((s) => !s.profile_user_id);
  const toFormData = (svc: ServiceItem): ServiceFormData => ({
    name: svc.name, description: svc.description ?? '', unit: svc.unit ?? '',
    price: svc.list_price, currency: svc.currency, previous_work: svc.previous_work,
  });

  // ── Skill tags ────────────────────────────────────────────────
  const addSkill = async () => {
    const t = newSkill.trim();
    if (!t || skillTags.includes(t)) return;
    const next = [...skillTags, t];
    setSkillTags(next); setNewSkill('');
    await patch({ skill_tags: next });
  };

  const removeSkill = async (t: string) => {
    const next = skillTags.filter((x) => x !== t);
    setSkillTags(next); await patch({ skill_tags: next });
  };

  // ── Factory registration ──────────────────────────────────────
  const submitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !regForm.company_name.trim() || !regForm.factory_claimed_name.trim()) return;
    setRegSubmitting(true);
    try {
      const { error } = await supabase.from('factory_registration_requests').insert({
        user_id: user.id,
        company_name: regForm.company_name.trim(),
        factory_claimed_name: regForm.factory_claimed_name.trim(),
        professional_type: personal.professional_type ?? '',
        message: regForm.message.trim() || null,
      });
      if (error) throw error;
      setRegRequest({ status: 'pending' });
      setShowRegForm(false);
      toast({ title: 'Registration submitted', description: 'An admin will review your request.' });
    } catch {
      toast({ title: 'Submission failed', description: 'Could not submit registration.', variant: 'destructive' });
    } finally {
      setRegSubmitting(false);
    }
  };

  const saveFeatured = async (id: string | null) => {
    setFeaturedMoodboardId(id); setEditingFeatured(false);
    await patch({ featured_moodboard_id: id });
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    e.target.value = '';
    if (file.size > MAX_AVATAR_SIZE) { toast({ title: 'File too large', description: 'Max 2MB.', variant: 'destructive' }); return; }
    setUploading(true);
    try {
      // A camera pick often has no extension at all, and storage rejects an odd key with the
      // same opaque 400 a policy denial gives.
      const named = file.name.includes('.') ? file.name.split('.').pop() : '';
      const ext = (named || file.type.split('/')[1] || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const path = `${user.id}/avatar.${ext}`;
      const { error: uploadError } = await supabase.storage.from('profile-avatars').upload(path, file, { upsert: true });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('profile-avatars').getPublicUrl(path);
      const publicUrl = `${urlData.publicUrl}?t=${Date.now()}`;
      // The file is already in storage; this row is what makes it the user's avatar. Discarding
      // the result meant an RLS denial showed "Avatar updated" and reverted on next load — the
      // catch below cannot see it, because supabase-js resolves rather than throwing (#347).
      const { error: avatarErr } = await supabase.from('user_profiles')
        .update({ avatar_url: publicUrl, updated_at: new Date().toISOString() }).eq('user_id', user.id);
      if (avatarErr) throw avatarErr;
      setPersonal((p) => ({ ...p, avatar_url: publicUrl }));
      setPersonalForm((p) => ({ ...p, avatar_url: publicUrl }));
      primeDisplayProfile(user.id, { avatarUrl: publicUrl });
      toast({ title: 'Avatar updated' });
    } catch (err) {
      toast({
        title: 'Upload failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'destructive',
      });
    } finally { setUploading(false); }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(`${window.location.origin}/u/${user?.id}`);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  };

  const initials = (personal.full_name || user?.email || '?')
    .split(/[\s@]/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');

  const moodboardOptions = [
    { value: '', label: 'None' },
    ...moodboards.map((m) => ({ value: m.id, label: m.title })),
  ];

  const phoneNumber = parsePhone(personal.phone).number.trim() ? personal.phone.trim() : '';
  const signatureDefaults = useMemo<SignatureCard>(() => ({
    name: personal.full_name, title: '', company: personal.company || business.name,
    phone: phoneNumber, email: user?.email ?? '',
    website: (personal.website_url || business.website).replace(/^https?:\/\//i, '').replace(/\/$/, ''),
    address: personal.location, tagline: '', logo_url: business.logoUrl, confidentiality: false,
  }), [personal, business, phoneNumber, user?.email]);

  const strength: ProfileStrengthItem[] = [
    { key: 'photo', label: 'Photo', done: !!personal.avatar_url },
    { key: 'name', label: 'Name', done: !!personal.full_name.trim() },
    { key: 'role', label: 'Professional Type', done: !!personal.professional_type },
    { key: 'phone', label: 'Phone', done: !!phoneNumber },
    { key: 'location', label: 'Location', done: !!personal.location.trim() },
    { key: 'bio', label: 'Bio', done: !!personal.bio.trim() },
    { key: 'services', label: 'A service', done: services.length > 0 },
    { key: 'skills', label: 'Skills', done: skillTags.length > 0 },
    { key: 'signature', label: 'Email Signature', done: !!composer.settings.signature_card || !!composer.settings.email_signature.trim() },
  ];

  const jumpTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const fixStrength = (key: string) => {
    if (key === 'photo') { fileInputRef.current?.click(); return; }
    if (key === 'services') { setAddingService(true); setEditingServiceId(null); jumpTo('profile-services'); return; }
    if (key === 'skills') { setAddingSkill(true); jumpTo('profile-skills'); return; }
    if (key === 'signature') { setSignatureDesignerOpen(true); return; }
    setPersonalForm({ ...personal }); setEditingPersonal(true); jumpTo('profile-about');
  };

  const heroStats: ProfileHeroStat[] = isPublic ? [
    { label: 'Profile Visits', value: profileViews },
    { label: 'Followers', value: analytics.followers ?? '—' },
    { label: 'Hire Requests', value: analytics.hireRequestsTotal ?? '—', hint: analytics.hireRequestsUnread ? `${analytics.hireRequestsUnread} unread` : undefined },
    { label: 'Reviews', value: analytics.reviewsCount ?? '—', hint: analytics.reviewsCount && analytics.reviewsAvg != null ? `${analytics.reviewsAvg.toFixed(1)} ★ average` : undefined },
  ] : [];

  return (
    <div className="space-y-6">
      <input ref={fileInputRef} type="file" accept="image/*" onChange={handleAvatarUpload} className="hidden" />
      <ProfileHero
        userId={user?.id} name={personal.full_name} email={user?.email ?? ''} initials={initials}
        avatarUrl={personal.avatar_url}
        roleLabel={personal.professional_type ? PROFESSIONAL_TYPE_LABELS[personal.professional_type] : null}
        company={personal.company} location={personal.location} website={personal.website_url} bio={personal.bio}
        uploading={uploading} onPickAvatar={() => fileInputRef.current?.click()}
        isPublic={isPublic} onTogglePublic={(v) => { void handleVisibilityToggle(v); }}
        copied={copied} onCopyLink={copyLink}
        strength={strength} onFix={fixStrength} stats={heroStats}
      />

      {/* Records on the left; the short settings panels stack beside them from `xl:`. */}
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0 space-y-6">
      <Card id="profile-about" className="scroll-mt-20">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <User className="h-4 w-4 text-primary" />About you
            </CardTitle>
            {!editingPersonal ? (
              <Button size="sm" onClick={() => { setPersonalForm({ ...personal }); setEditingPersonal(true); }}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" />Edit
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditingPersonal(false)}><X className="h-3.5 w-3.5 mr-1.5" />Cancel</Button>
                <Button size="sm" onClick={savePersonal} disabled={savingPersonal}>
                  {savingPersonal ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}Save
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {editingPersonal ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Field label="Full Name"><Input value={personalForm.full_name} onChange={(e) => setPersonalForm({ ...personalForm, full_name: e.target.value })} placeholder="John Doe" /></Field>
              <Field label="Email Address"><Input value={user?.email || ''} disabled className="opacity-60" /></Field>
              <Field label="Phone Number">
                <PhoneInput
                  value={personalForm.phone}
                  onChange={(v) => setPersonalForm({ ...personalForm, phone: v })}
                />
              </Field>
              <Field label="Company"><Input value={personalForm.company} onChange={(e) => setPersonalForm({ ...personalForm, company: e.target.value })} placeholder="Acme Inc." /></Field>
              <Field label={<span className="flex items-center gap-1"><MapPin className="h-3 w-3" />Location</span>}>
                <LocationAutocomplete
                  value={personalForm.location}
                  onChange={(v) => setPersonalForm({ ...personalForm, location: v })}
                />
              </Field>
              <Field label={<span className="flex items-center gap-1"><Globe className="h-3 w-3" />Website</span>}>
                <Input value={personalForm.website_url} onChange={(e) => setPersonalForm({ ...personalForm, website_url: e.target.value })} placeholder="https://yourwebsite.com" />
              </Field>
              <Field label="Professional Type">
                <SearchCombobox
                  options={Object.entries(PROFESSIONAL_TYPE_LABELS).map(([v, l]) => ({ value: v, label: l }))}
                  value={personalForm.professional_type ?? ''}
                  onSelect={(v) => setPersonalForm({ ...personalForm, professional_type: (v as ProfessionalType) || null })}
                  placeholder="Select type…"
                />
              </Field>
              <Field label="Address" className="md:col-span-2">
                <Input value={personalForm.address} onChange={(e) => setPersonalForm({ ...personalForm, address: e.target.value })} placeholder="123 Main St, City, Country" />
              </Field>
              <Field label="Bio" className="md:col-span-2">
                <Textarea value={personalForm.bio} onChange={(e) => setPersonalForm({ ...personalForm, bio: e.target.value })} placeholder="Tell us about yourself..." rows={3} />
              </Field>
            </div>
          ) : (
            <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
              <FieldDisplay icon={User} label="Full Name" value={personal.full_name} />
              <FieldDisplay icon={Mail} label="Email" value={user?.email || ''} />
              <FieldDisplay icon={Briefcase} label="Professional Type" value={personal.professional_type ? PROFESSIONAL_TYPE_LABELS[personal.professional_type] : ''} />
              <FieldDisplay icon={MessageCircle} label="Phone" value={phoneNumber} />
              <FieldDisplay icon={Building2} label="Company" value={personal.company} />
              <FieldDisplay icon={MapPin} label="Location" value={personal.location} />
              <FieldDisplay icon={Globe} label="Website" value={personal.website_url} />
              <FieldDisplay icon={Grid3x3} label="Address" value={personal.address} />
              <FieldDisplay icon={FileText} label="Bio" value={personal.bio} className="sm:col-span-2" />
            </dl>
          )}
        </CardContent>
      </Card>

      <EmailSignatureCard
        settings={composer.settings} loaded={composer.loaded} save={composer.save}
        defaults={signatureDefaults} workspaceName={activeWorkspace?.name ?? null}
        designerOpen={signatureDesignerOpen} onDesignerOpenChange={setSignatureDesignerOpen}
      />

      <BusinessSection />

      <Card id="profile-services" className="scroll-mt-20">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-primary" />Services
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => { setAddingService(true); setEditingServiceId(null); }}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />Add service
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            The services on your public profile are the same services Finance invoices — a visitor can hire a priced one and pay online, and every one of them is in the invoice and quote pickers.
          </p>
          {services.map((svc) =>
            editingServiceId === svc.id ? (
              <ServiceForm
                key={svc.id}
                initial={toFormData(svc)}
                onSave={(data) => saveService(svc.id, data)}
                onCancel={() => setEditingServiceId(null)}
                busy={servicesBusy}
              />
            ) : (
              <ServiceCard
                key={svc.id}
                service={svc}
                onEdit={() => { setEditingServiceId(svc.id); setAddingService(false); }}
                onUnlist={() => setListing(svc.id, false)}
              />
            ),
          )}
          {addingService && (
            <ServiceForm
              initial={EMPTY_SERVICE}
              onSave={(data) => saveService(null, data)}
              onCancel={() => setAddingService(false)}
              busy={servicesBusy}
            />
          )}
          {services.length === 0 && !addingService && (
            <HubEmptyState
              icon={Wrench}
              title="No services on your profile yet"
              description="Name it, price it, and it shows on your public profile with a Hire button — and lands in the invoice picker at the same time."
              action={
                <Button size="sm" onClick={() => { setAddingService(true); setEditingServiceId(null); }}>
                  <Plus /> Add a service
                </Button>
              }
            />
          )}
          {unlistedWorkspaceServices.length > 0 && (
            <div className="rounded-sm border border-dashed p-3 space-y-2">
              <p className="text-xs text-muted-foreground">
                Already under Finance → Settings → Catalogue → Services, not on your profile yet:
              </p>
              <div className="space-y-1">
                {unlistedWorkspaceServices.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <span className="font-medium truncate">{s.name}</span>
                      <span className="text-xs text-muted-foreground ml-2 tabular-nums">
                        {s.list_price != null ? `${formatMoney(s.list_price, s.currency)}${s.unit ? ` / ${s.unit}` : ''}` : 'On request'}
                      </span>
                    </div>
                    <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" disabled={servicesBusy} onClick={() => setListing(s.id, true)}>
                      <Plus className="h-3 w-3 mr-1" />List on profile
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
      </div>

      <div className="grid min-w-0 content-start gap-6 lg:grid-cols-2 xl:grid-cols-1">
        {isPublic && realEstateEnabled && (
          <Card>
            <CardContent className="flex items-center justify-between gap-3 pt-6">
              <div>
                <p className="text-sm font-medium">Show property listings</p>
                <p className="text-xs text-muted-foreground">Adds your live listings as a Listings tab on your public page.</p>
              </div>
              <Switch checked={showListings} onCheckedChange={async (v) => { setShowListings(v); await patch({ show_listings: v }); }} aria-label="Show property listings" />
            </CardContent>
          </Card>
        )}
        <MarketplaceParticipationCard />
        <SupplierIdentityClaimCard />
        <Card id="profile-skills" className="scroll-mt-20">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2"><Tag className="h-4 w-4 text-primary" />Skills & Expertise</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setAddingSkill((v) => !v)}>
                <Plus className="h-3.5 w-3.5 mr-1.5" />Add skill
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {skillTags.map((t) => (
                <Badge key={t} className="text-sm px-3 py-1 gap-2 bg-primary/10 text-primary border-primary/20">
                  {t}
                  <button type="button" onClick={() => removeSkill(t)} className="opacity-60 hover:opacity-100"><X className="h-3 w-3" /></button>
                </Badge>
              ))}
              {skillTags.length === 0 && !addingSkill && <p className="text-sm text-muted-foreground">No skills added yet.</p>}
            </div>
            {addingSkill && (
              <div className="flex gap-2 pt-1">
                <Input value={newSkill} onChange={(e) => setNewSkill(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addSkill())}
                  placeholder="e.g. AutoCAD, Sustainability, Textiles…" className="flex-1" autoFocus />
                <Button size="sm" onClick={addSkill} disabled={!newSkill.trim()}>Add</Button>
                <Button size="sm" variant="ghost" onClick={() => { setAddingSkill(false); setNewSkill(''); }}><X className="h-4 w-4" /></Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Link to="/profile?tab=ambassador" className="panel-interactive flex items-center gap-3 rounded-md border border-hairline bg-card p-4">
          <BadgeCheck className="h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Brands you represent</p>
            <p className="text-xs text-muted-foreground">Which brands, in which categories, and whether each confirmed it.</p>
          </div>
          <ExternalLink className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Link>


        {/* Supplier Verification — gated on professional_type='supplier'. The
            underlying column is factory_verified for historical reasons; the
            user-facing label is "Supplier" since the merge of
            brand/manufacturer/supplier → supplier. */}
        {personal.professional_type === 'supplier' && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />Supplier Verification
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {factoryVerified ? (
                <div className="flex items-center gap-3 p-3 rounded-sm bg-green-500/10 border border-green-500/30">
                  <div className="h-8 w-8 rounded-full bg-green-500/20 flex items-center justify-center shrink-0">
                    <Check className="h-4 w-4 text-green-600" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-green-700 dark:text-green-400">Verified Supplier</p>
                    {factoryClaimedName && (
                      <p className="text-xs text-muted-foreground">{factoryClaimedName}</p>
                    )}
                  </div>
                  <Badge className="ml-auto bg-green-500/20 text-green-700 dark:text-green-400 border-green-500/30">
                    Verified
                  </Badge>
                </div>
              ) : regRequest ? (
                <div className={`p-3 rounded-sm border ${
                  regRequest.status === 'pending'
                    ? 'bg-amber-500/10 border-amber-500/30'
                    : regRequest.status === 'approved'
                    ? 'bg-green-500/10 border-green-500/30'
                    : 'bg-destructive/10 border-destructive/30'
                }`}>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium capitalize">{regRequest.status}</p>
                    <Badge variant={regRequest.status === 'pending' ? 'secondary' : regRequest.status === 'approved' ? 'default' : 'destructive'} className="text-xs">
                      {regRequest.status}
                    </Badge>
                  </div>
                  {regRequest.status === 'pending' && (
                    <p className="text-xs text-muted-foreground mt-1">Your supplier verification request is under review.</p>
                  )}
                  {regRequest.status === 'rejected' && regRequest.rejection_reason && (
                    <p className="text-xs text-muted-foreground mt-1">{regRequest.rejection_reason}</p>
                  )}
                </div>
              ) : showRegForm ? (
                <form onSubmit={submitRegistration} className="rounded-sm border p-4 space-y-3 bg-muted/20">
                  <div className="space-y-1.5">
                    <label htmlFor="profiletab-company-name" className="text-xs text-muted-foreground">Company name *</label>
                    <Input id="profiletab-company-name"
                      value={regForm.company_name}
                      onChange={(e) => setRegForm({ ...regForm, company_name: e.target.value })}
                      placeholder={personal.company || 'Your company name'}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-claim-factory" className="text-xs text-muted-foreground">Claim factory from catalog *</label>
                    <SearchCombobox
                      id="profile-claim-factory"
                      options={factoryOptions.map((f) => ({ value: f.name, label: f.name }))}
                      value={regForm.factory_claimed_name}
                      onSelect={(v) => setRegForm({ ...regForm, factory_claimed_name: v })}
                      placeholder="Search brand catalog…"
                      emptyText="No brands found. Enter manually below."
                    />
                    {!regForm.factory_claimed_name && (
                      <Input
                        value={regForm.factory_claimed_name}
                        onChange={(e) => setRegForm({ ...regForm, factory_claimed_name: e.target.value })}
                        placeholder="Or type brand name manually"
                        className="mt-1.5"
                      />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profiletab-message-to-admin-optional" className="text-xs text-muted-foreground">Message to admin (optional)</label>
                    <Textarea id="profiletab-message-to-admin-optional"
                      value={regForm.message}
                      onChange={(e) => setRegForm({ ...regForm, message: e.target.value })}
                      placeholder="Any additional information…"
                      rows={2}
                      className="resize-none"
                    />
                  </div>
                  <div className="flex gap-2 justify-end pt-1">
                    <Button size="sm" type="button" variant="ghost" onClick={() => setShowRegForm(false)}>Cancel</Button>
                    <Button size="sm" type="submit" disabled={regSubmitting || !regForm.company_name.trim() || !regForm.factory_claimed_name.trim()}>
                      {regSubmitting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                      Submit Request
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Verify your supplier identity to get a verified badge and unlock supplier analytics.
                  </p>
                  <Button
                    size="sm"
                    onClick={() => {
                      setRegForm({ company_name: personal.company || '', factory_claimed_name: '', message: '' });
                      setShowRegForm(true);
                    }}
                  >
                    <Building2 className="h-3.5 w-3.5 mr-1.5" />Register as verified supplier
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Featured Moodboard */}
        <Card className="h-full">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2"><Star className="h-4 w-4 text-primary" />Featured Moodboard</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setEditingFeatured((v) => !v)}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" />{featuredMoodboardId ? 'Change' : 'Set'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 flex flex-col flex-1">
            <p className="text-xs text-muted-foreground">Pin one moodboard to the top of your public profile.</p>
            {!editingFeatured ? (
              <p className="text-sm font-medium">
                {featuredMoodboardId ? moodboards.find((m) => m.id === featuredMoodboardId)?.title ?? 'Pinned board' : '—'}
              </p>
            ) : (
              <div className="space-y-2">
                <SearchCombobox options={moodboardOptions} value={featuredMoodboardId ?? ''}
                  onSelect={(v) => saveFeatured(v || null)} placeholder="Select a moodboard…" />
                <Button size="sm" variant="ghost" onClick={() => setEditingFeatured(false)}>Cancel</Button>
              </div>
            )}
            <div className="flex-1" />
            {featuredMoodboardId && isPublic && (
              <div className="flex items-center gap-1.5 pt-2 border-t border-border/40">
                <Eye className="h-3 w-3 text-muted-foreground/50" />
                <span className="text-xs font-semibold tabular-nums text-primary">{analytics.featuredMoodboardViews == null ? '—' : formatNumber(analytics.featuredMoodboardViews)}</span>
                <span className="text-xs text-muted-foreground">visits</span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Profile Analytics */}
        {isPublic && (
        <Card className="h-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><BarChart2 className="h-4 w-4 text-primary" />Profile Analytics</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {analyticsLoading ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-muted-foreground">Visibility</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2">
                  {[
                    { icon: Grid3x3, label: 'Board Visits',   value: analytics.totalMoodboardViews },
                  ].map(({ icon: Icon, label, value }) => (
                    <div key={label} className="rounded-sm border border-hairline bg-surface-sunken p-2">
                      <div className="flex items-center gap-1.5 leading-none">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="text-base font-semibold tabular-nums">{value == null ? '—' : formatNumber(value)}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">{label}</p>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] font-semibold text-muted-foreground">Inbound</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2">
                  {[
                    { icon: Calendar, label: 'Appts',      value: analytics.appointmentsTotal,      badge: (analytics.appointmentsPending ?? 0) > 0 ? analytics.appointmentsPending : null, badgeClass: 'bg-amber-100 text-amber-700' },
                    { icon: FileText, label: 'Quote Reqs', value: analytics.moodboardQuoteRequests, badge: null, badgeClass: '' },
                  ].map(({ icon: Icon, label, value, badge, badgeClass }) => (
                    <div key={label} className="rounded-sm border border-hairline bg-surface-sunken p-2">
                      <div className="flex items-center gap-1.5 leading-none">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="text-base font-semibold tabular-nums">{value == null ? '—' : formatNumber(value)}</span>
                        {badge !== null && (
                          <span className={`text-[8px] font-medium rounded-full px-1 leading-[14px] ${badgeClass}`}>{badge}</span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">{label}</p>
                    </div>
                  ))}
                </div>

                <p className="text-[11px] font-semibold text-muted-foreground">Content</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2">
                  {[
                    { icon: FileText,      label: 'Quotes',    value: analytics.quotesCreated },
                    { icon: Layers,        label: 'Projects',  value: analytics.projectsCreated },
                    { icon: MessageCircle, label: 'Comments',  value: analytics.moodboardComments },
                  ].map(({ icon: Icon, label, value }) => (
                    <div key={label} className="rounded-sm border border-hairline bg-surface-sunken p-2">
                      <div className="flex items-center gap-1.5 leading-none">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="text-base font-semibold tabular-nums">{value == null ? '—' : formatNumber(value)}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">{label}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
        )}

        <PushNotificationsCard />

        <AppearanceSection />
      </div>
      </div>
    </div>
  );
};

function Field({ label, children, className = '' }: { label: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label className="text-xs text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

function FieldDisplay({ icon: Icon, label, value, className = '' }: { icon: React.ElementType; label: string; value: string; className?: string }) {
  return (
    <div className={`flex min-w-0 gap-3 ${className}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 space-y-0.5">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="whitespace-pre-wrap break-words text-sm font-medium">{value || '—'}</dd>
      </div>
    </div>
  );
}
