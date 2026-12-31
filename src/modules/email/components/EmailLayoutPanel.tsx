/** How emails look: the platform's own (no workspaceId) or one business's. The built-in layout is asked for, never restated. */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, Loader2, RotateCcw, Save, Upload } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { emailService, type EmailDesign } from '@/modules/email/services/emailService';
import { creativeStudioService, logoPublicUrl } from '@/modules/creative-studio/services/creativeStudioService';
import { getErrorMessage } from '@/utils/errorText';
import { EmailHtmlPreview } from './EmailHtmlPreview';
import { HtmlFileButton } from './HtmlFileButton';

const CONTENT_SLOT = '{{content}}';
const HEX = /^#[0-9a-f]{6}$/i;

const LogoField: React.FC<{
  id: string; label: string; hint: string; value: string; workspaceId?: string; onChange: (url: string) => void;
}> = ({ id, label, hint, value, workspaceId, onChange }) => {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const upload = async (file: File) => {
    setBusy(true);
    try {
      onChange(logoPublicUrl(await creativeStudioService.uploadLogo(workspaceId ?? 'platform', file)) ?? '');
    } catch (err) {
      toast({ title: 'Logo not uploaded', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormField label={label} htmlFor={id} hint={hint} optional>
      <div className="flex items-center gap-2">
        <Input id={id} value={value} placeholder="https://…/logo.png" onChange={(e) => onChange(e.target.value)} />
        <input
          ref={input} type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" className="hidden" aria-label={`Upload ${label}`}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }}
        />
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}Upload
        </Button>
      </div>
    </FormField>
  );
};

export const EmailLayoutPanel: React.FC<{ workspaceId?: string }> = ({ workspaceId }) => {
  const [design, setDesign] = useState<EmailDesign | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [defaultLayout, setDefaultLayout] = useState('');
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    let stale = false;
    setDesign(null);
    setLoadError(null);
    emailService.getDesign(workspaceId)
      .then((d) => { if (!stale) setDesign(d); })
      .catch((err) => { if (!stale) setLoadError(getErrorMessage(err)); });
    return () => { stale = true; };
  }, [workspaceId]);

  if (loadError) return <p className="text-sm text-destructive">The email design could not be loaded: {loadError}</p>;
  if (!design) {
    return <div className="flex justify-center py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>;
  }

  const set = (patch: Partial<EmailDesign>) => setDesign({ ...design, ...patch });
  const isCustom = design.layoutHtml.trim().length > 0;
  const missingSlot = isCustom && !design.layoutHtml.includes(CONTENT_SLOT);
  const badColor = design.brandColor.trim() !== '' && !HEX.test(design.brandColor.trim());
  const { layoutHtml, ...brand } = design;

  const save = async () => {
    setSaving(true);
    try {
      await emailService.saveDesign(design, workspaceId);
      toast({ title: 'Email design saved', description: 'Every email sent from now on uses it.' });
    } catch (err) {
      toast({ title: 'Email design not saved', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle>Email Design</CardTitle>
              <CardDescription>
                {workspaceId
                  ? 'Your logo, colour and footer on every email this business sends: quotes, invoices, statements, campaigns.'
                  : 'The platform\'s own emails: alerts, digests, sign-in codes, invitations. Businesses sending from their own domain keep their own design.'}
              </CardDescription>
            </div>
            <Badge variant={isCustom ? 'info' : 'neutral'}>{isCustom ? 'Own Layout' : 'Built-In Layout'}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormGrid>
            {!workspaceId && (
              <FormField label="Brand Name" htmlFor="brand_name" hint="Shown in the header when there is no logo.">
                <Input id="brand_name" value={design.brandName} onChange={(e) => set({ brandName: e.target.value })} />
              </FormField>
            )}
            {workspaceId && (
              <FormField
                label="Button and Link Colour" htmlFor="brand_color" optional
                hint={badColor ? 'Use a six-digit colour, e.g. #1F6F5C.' : 'Empty means near-black. Button text turns light or dark by itself.'}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="color" aria-label="Pick the colour" className="h-9 w-10 cursor-pointer rounded-sm border border-hairline bg-transparent"
                    value={HEX.test(design.brandColor) ? design.brandColor : '#1f1f1e'} onChange={(e) => set({ brandColor: e.target.value })}
                  />
                  <Input id="brand_color" value={design.brandColor} placeholder="#1F6F5C" onChange={(e) => set({ brandColor: e.target.value })} />
                </div>
              </FormField>
            )}
            <FormField label="Brand Link" htmlFor="brand_url" hint="Where the logo in the header leads." optional>
              <Input id="brand_url" type="url" value={design.brandUrl} placeholder="https://example.com" onChange={(e) => set({ brandUrl: e.target.value })} />
            </FormField>
            <LogoField
              id="brand_logo_url" label="Logo" workspaceId={workspaceId} value={design.logoUrl} onChange={(logoUrl) => set({ logoUrl })}
              hint={workspaceId ? 'Empty uses your company logo from Finance → Settings.' : 'Empty shows the brand name as text.'}
            />
            <LogoField
              id="brand_logo_dark_url" label="Logo for Dark Mode" workspaceId={workspaceId} value={design.logoDarkUrl}
              onChange={(logoDarkUrl) => set({ logoDarkUrl })} hint="A light version, for readers whose email app is dark."
            />
          </FormGrid>
          <FormField label="Extra Footer Line" htmlFor="brand_footer_note" optional hint="Company name, address and tax details are already printed, from Finance → Settings.">
            <Input id="brand_footer_note" value={design.footerNote} onChange={(e) => set({ footerNote: e.target.value })} />
          </FormField>

          <FormField
            label="Own Layout HTML" htmlFor="layout_html" optional
            hint="Upload or paste your own frame for every email. It needs {{content}} where the message goes. Also available: {{brand_logo}}, {{brand_name}}, {{business_block}}, {{footer_note}}, {{unsubscribe_block}}, {{current_year}}."
          >
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <HtmlFileButton label="Upload Layout" onHtml={(html) => set({ layoutHtml: html })} />
                <Button type="button" variant="outline" size="sm" disabled={!defaultLayout} onClick={() => set({ layoutHtml: defaultLayout })}>
                  <Download className="mr-1.5 h-4 w-4" />Start from the Built-In
                </Button>
                {isCustom && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => set({ layoutHtml: '' })}>
                    <RotateCcw className="mr-1.5 h-4 w-4" />Back to the Built-In
                  </Button>
                )}
              </div>
              {isCustom && (
                <Textarea
                  id="layout_html" value={layoutHtml} onChange={(e) => set({ layoutHtml: e.target.value })}
                  spellCheck={false} className="min-h-[220px] font-mono text-xs"
                />
              )}
            </div>
          </FormField>
          {missingSlot && (
            <p className="flex items-start gap-2 text-xs text-destructive">
              <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
              This layout has no {CONTENT_SLOT}, so the message itself would be missing. Add it to save.
            </p>
          )}

          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={saving || missingSlot || badColor}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save Design
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Preview</CardTitle></CardHeader>
        <CardContent>
          <EmailHtmlPreview
            workspaceId={workspaceId ?? null} layoutHtml={missingSlot ? '' : layoutHtml} brand={brand}
            onRendered={(r) => setDefaultLayout(r.defaultLayout)}
          />
        </CardContent>
      </Card>
    </div>
  );
};

export const PlatformEmailLayoutPanel: React.FC = () => <EmailLayoutPanel />;
