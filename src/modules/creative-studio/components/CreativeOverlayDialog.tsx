import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Loader2, X } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { brandPageUrl } from '@/utils/brandPage';

import {
  CREATIVE_ASPECT_LABELS, CREATIVE_COPY_LABELS, CREATIVE_COPY_LIMITS, DEFAULT_CREATIVE_PRESET, type CreativeCopyField,
} from '../creativeVocabulary';
import { creativeStudioService, type CreativeCopy, type LayoutPreset } from '../services/creativeStudioService';
import type { CreativeAssetView } from './CreativePlanView';

const FIELDS = Object.keys(CREATIVE_COPY_LIMITS) as CreativeCopyField[];

export const CreativeOverlayDialog: React.FC<{
  asset: CreativeAssetView | null;
  websiteId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}> = ({ asset, websiteId, onClose, onSaved }) => {
  const { toast } = useToast();
  const [presets, setPresets] = useState<LayoutPreset[]>([]);
  const [copy, setCopy] = useState<CreativeCopy>({});
  const [preset, setPreset] = useState(DEFAULT_CREATIVE_PRESET);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);

  useEffect(() => {
    if (!asset) return;
    const { preset: stored, ...rest } = asset.layout ?? {};
    setCopy(rest);
    setPreset(stored ?? DEFAULT_CREATIVE_PRESET);
    setPreview(asset.output_url);
    creativeStudioService.listPresets().then(setPresets).catch(() => setPresets([]));
  }, [asset]);

  if (!asset) return null;
  const ratio = asset.aspect_ratio;
  const suited = presets.filter((p) => !ratio || p.aspect_ratios.includes(ratio));
  const others = presets.filter((p) => ratio && !p.aspect_ratios.includes(ratio));

  const run = async (mode: 'preview' | 'save') => {
    setBusy(mode);
    try {
      const res = await creativeStudioService.compose(asset.id, { copy, preset, preview: mode === 'preview' });
      setPreview(res.preview ?? res.image_url ?? null);
      if (mode === 'save') {
        toast({ title: 'Creative saved', description: 'Its draft post now carries this version.' });
        await onSaved();
        onClose();
      }
    } catch (e) {
      toast({ title: mode === 'save' ? 'Creative not saved' : 'Preview failed', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={!!asset} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Edit Branded Creative</DialogTitle>
          <DialogDescription>
            The preview is the exact image that is saved. Logo, colours, font and disclaimer come from the{' '}
            <Link className="text-primary underline" to={brandPageUrl(websiteId)}>brand</Link> of this plan.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_minmax(0,22rem)]">
          <div className="space-y-4">
            <FormSection title="Words">
              <FormGrid>
                {FIELDS.map((f) => (
                  <FormField key={f} label={CREATIVE_COPY_LABELS[f]} optional>
                    <Input
                      value={copy[f] ?? ''}
                      maxLength={CREATIVE_COPY_LIMITS[f]}
                      onChange={(e) => setCopy((c) => ({ ...c, [f]: e.target.value }))}
                    />
                  </FormField>
                ))}
              </FormGrid>
            </FormSection>
            <FormSection title="Layout">
              <FormField label="Preset" hint={presets.find((p) => p.slug === preset)?.description}>
                <Select value={preset} onValueChange={setPreset}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[...suited, ...others].map((p) => (
                      <SelectItem key={p.slug} value={p.slug}>
                        {p.name}{ratio && !p.aspect_ratios.includes(ratio) ? ` (not made for ${CREATIVE_ASPECT_LABELS[ratio]})` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            </FormSection>
          </div>
          <div className="flex items-start justify-center rounded-sm border border-hairline bg-surface-sunken p-2">
            {busy === 'preview' ? (
              <div className="flex h-64 items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Rendering</div>
            ) : preview ? (
              <img src={preview} alt="Creative preview" className="max-h-[60vh] w-full object-contain" />
            ) : (
              <p className="py-24 text-center text-sm text-muted-foreground">Press Preview to see it.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy !== null}><X />Cancel</Button>
          <Button variant="secondary" onClick={() => void run('preview')} disabled={busy !== null}>
            <Eye className="mr-1 h-4 w-4" />Preview
          </Button>
          <Button onClick={() => void run('save')} disabled={busy !== null}>
            {busy === 'save' && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
