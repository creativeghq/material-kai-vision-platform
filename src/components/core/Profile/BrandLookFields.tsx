import React, { useRef, useState } from 'react';
import { Loader2, Pipette, Upload, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { BRAND_KIT_COLOR_FIELDS, BRAND_KIT_COLOR_LABELS, BRAND_KIT_FONTS, isHexColor, type BrandKitColorField } from '@/modules/creative-studio/creativeVocabulary';
import { logoColours } from '@/modules/creative-studio/logoImage';
import { creativeStudioService, logoPublicUrl, type BrandLook } from '@/modules/creative-studio/services/creativeStudioService';

const NO_FONT = '__none';
type LogoField = 'logo_storage_path' | 'logo_dark_storage_path';

export const EMPTY_LOOK: BrandLook = {
  logo_storage_path: null, logo_dark_storage_path: null, color_primary: null, color_secondary: null,
  color_accent: null, color_text: null, font_family: null, tagline: null, default_cta: null, disclaimer: null,
};
export const badBrandColours = (look: BrandLook) => BRAND_KIT_COLOR_FIELDS.filter((f) => look[f] !== null && !isHexColor(look[f]));

function LogoPicker({ label, hint, path, fallbackUrl, busy, onPick, onClear, dark }: {
  label: string; hint: string; path: string | null; fallbackUrl?: string | null; busy: boolean; dark?: boolean;
  onPick: (f: File) => void; onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const url = logoPublicUrl(path) ?? fallbackUrl ?? null;
  return (
    <FormField label={label} hint={path ? hint : fallbackUrl ? 'Taken from the company until you upload one here.' : hint} optional={dark}>
      <div className="flex items-center gap-3">
        <div className={`flex h-16 w-28 items-center justify-center rounded-sm border border-hairline ${dark ? 'bg-neutral-900' : 'bg-white'}`}>
          {url ? <img src={url} alt={label} className="max-h-14 max-w-[6.5rem] object-contain" /> : <span className="text-xs text-neutral-500">No logo</span>}
        </div>
        <input ref={input} type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ''; }} />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Upload
        </Button>
        {path && <Button type="button" variant="ghost" size="sm" onClick={onClear}><X className="mr-1 h-4 w-4" />Remove</Button>}
      </div>
    </FormField>
  );
}

/** The part of a brand a picture or video shows. `company` is what an empty field falls back to. */
export const BrandLookFields: React.FC<{
  workspaceId: string; look: BrandLook; company: BrandLook | null; onChange: (patch: Partial<BrandLook>) => void;
}> = ({ workspaceId, look, company, onChange }) => {
  const { toast } = useToast();
  const [uploading, setUploading] = useState<LogoField | null>(null);
  const text = (v: string) => (v.trim() ? v : null);
  const bad = badBrandColours(look);

  const upload = async (field: LogoField, file: File) => {
    setUploading(field);
    try {
      onChange({ [field]: await creativeStudioService.uploadLogo(workspaceId, file) });
    } catch (e) {
      toast({ title: 'Logo not uploaded', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setUploading(null);
    }
  };

  const ownLogo = Boolean(look.logo_storage_path || look.logo_dark_storage_path);
  const fallbackLogo = (field: LogoField) => (ownLogo ? null : logoPublicUrl(company?.[field]));
  const inherited = (field: BrandKitColorField) => (look.color_primary ? null : company?.[field] ?? null);
  const taken = (field: 'tagline' | 'default_cta' | 'disclaimer') => (company?.[field] ? `From the company: ${company[field]}` : undefined);
  const logoUrl = logoPublicUrl(look.logo_storage_path) ?? fallbackLogo('logo_storage_path');
  const fromLogo = async () => {
    try {
      const [primary, accent] = await logoColours(logoUrl!);
      if (!primary) { toast({ title: 'No colour found', description: 'This logo is black, white or grey. Choose the colours yourself.' }); return; }
      onChange({ color_primary: primary, ...(accent ? { color_accent: accent } : {}) });
    } catch (e) { toast({ title: 'The logo could not be read', description: (e as Error).message, variant: 'destructive' }); }
  };

  return (
    <>
      <FormSection title="Look" description="Used on every video and picture made for this brand.">
        <FormGrid>
          <LogoPicker label="Logo" hint="A transparent PNG or SVG, shown on light backgrounds. In an SVG, convert text to outlines: live text is not drawn." path={look.logo_storage_path}
            fallbackUrl={fallbackLogo('logo_storage_path')} busy={uploading === 'logo_storage_path'}
            onPick={(f) => void upload('logo_storage_path', f)} onClear={() => onChange({ logo_storage_path: null })} />
          <LogoPicker label="Logo on Dark" hint="A light version for dark backgrounds." path={look.logo_dark_storage_path} dark
            fallbackUrl={fallbackLogo('logo_dark_storage_path')} busy={uploading === 'logo_dark_storage_path'}
            onPick={(f) => void upload('logo_dark_storage_path', f)} onClear={() => onChange({ logo_dark_storage_path: null })} />
        </FormGrid>
        <FormGrid cols={4}>
          {BRAND_KIT_COLOR_FIELDS.map((field: BrandKitColorField) => (
            <FormField key={field} label={BRAND_KIT_COLOR_LABELS[field]} optional={field !== 'color_primary'}
              hint={bad.includes(field) ? 'Use a six-digit hex colour, e.g. #1F6F5C.' : undefined}>
              <div className="flex items-center gap-2">
                <input type="color" aria-label={`${BRAND_KIT_COLOR_LABELS[field]} picker`} className="h-9 w-10 cursor-pointer rounded-sm border border-hairline bg-transparent"
                  value={isHexColor(look[field]) ? look[field]! : inherited(field) ?? '#000000'} onChange={(e) => onChange({ [field]: e.target.value.toUpperCase() })} />
                <Input aria-label={BRAND_KIT_COLOR_LABELS[field]} value={look[field] ?? ''} placeholder={inherited(field) ? `From the company: ${inherited(field)}` : '#1F6F5C'} maxLength={7}
                  onChange={(e) => onChange({ [field]: text(e.target.value.toUpperCase()) })} />
              </div>
            </FormField>
          ))}
        </FormGrid>
        {logoUrl && <Button type="button" variant="outline" size="sm" onClick={() => void fromLogo()}><Pipette className="h-4 w-4" />Take the Colours from the Logo</Button>}
        <FormGrid>
          <FormField label="Font" optional hint={!look.font_family && company?.font_family ? `From the company: ${company.font_family}` : undefined}>
            <Select value={look.font_family ?? NO_FONT} onValueChange={(v) => onChange({ font_family: v === NO_FONT ? null : v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_FONT}>Not Set</SelectItem>
                {BRAND_KIT_FONTS.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
              </SelectContent>
            </Select>
          </FormField>
        </FormGrid>
      </FormSection>

      <FormSection title="Words on Videos and Pictures">
        <FormGrid>
          <FormField label="Tagline" optional hint="Up to 160 characters.">
            <Input value={look.tagline ?? ''} placeholder={taken('tagline')} maxLength={160} onChange={(e) => onChange({ tagline: text(e.target.value) })} />
          </FormField>
          <FormField label="Default Call to Action" optional hint="Up to 60 characters, e.g. Book a table.">
            <Input value={look.default_cta ?? ''} placeholder={taken('default_cta')} maxLength={60} onChange={(e) => onChange({ default_cta: text(e.target.value) })} />
          </FormField>
        </FormGrid>
        <FormField label="Disclaimer" optional hint="Printed small where an ad needs it, e.g. prices include VAT.">
          <Textarea value={look.disclaimer ?? ''} placeholder={taken('disclaimer')} maxLength={500} rows={2} onChange={(e) => onChange({ disclaimer: text(e.target.value) })} />
        </FormField>
      </FormSection>
    </>
  );
};
