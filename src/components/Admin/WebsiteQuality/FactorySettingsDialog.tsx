import React, { useState } from 'react';
import { Loader2, Save, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { websiteQualityService, type FactoryDetail, type FactoryPriority } from '@/services/websiteQualityService';
import { getErrorMessage } from '@/utils/errorText';
import { PRIORITY_LABEL } from './qualityFormat';

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const isLink = (s: string) => /^https?:\/\/\S+$/i.test(s);

export const FactorySettingsDialog: React.FC<{ factory: FactoryDetail; onClose: () => void; onSaved: () => void }> = ({ factory, onClose, onSaved }) => {
  const { toast } = useToast();
  const [site, setSite] = useState(factory.official_site ?? '');
  const [catalogues, setCatalogues] = useState(factory.catalogue_links.join('\n'));
  const [contact, setContact] = useState(factory.contact ?? '');
  const [priority, setPriority] = useState<FactoryPriority>(factory.priority);
  const [use, setUse] = useState(factory.sources_use.join('\n'));
  const [avoid, setAvoid] = useState(factory.sources_avoid.join('\n'));
  const [notes, setNotes] = useState(factory.notes ?? '');
  const [paused, setPaused] = useState(factory.paused);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const wrong = [site.trim(), ...lines(catalogues)].filter(Boolean).find((s) => !isLink(s));
    if (wrong) {
      toast({ title: 'That is not a full link', description: `${wrong} must start with https://`, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      await websiteQualityService.update(factory.id, {
        official_site: site.trim(), catalogue_links: lines(catalogues), contact, priority,
        sources_use: lines(use), sources_avoid: lines(avoid), notes, paused,
      });
      toast({ title: 'Saved' });
      onSaved();
    } catch (e) {
      toast({ title: 'Not saved', description: getErrorMessage(e), variant: 'destructive' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {factory.name}</DialogTitle>
          <DialogDescription>Where its data should come from, and how urgent it is. The scores are not changed here.</DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <FormSection title="Factory">
            <FormGrid>
              <FormField label="Official Site" hint={factory.reported_site ? `The website uses ${factory.reported_site}` : undefined}>
                <Input type="url" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://" />
              </FormField>
              <FormField label="Contact"><Input value={contact} onChange={(e) => setContact(e.target.value)} /></FormField>
              <FormField label="Priority">
                <Select value={priority} onValueChange={(v) => setPriority(v as FactoryPriority)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PRIORITY_LABEL) as FactoryPriority[]).map((p) => <SelectItem key={p} value={p}>{PRIORITY_LABEL[p]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </FormField>
              <div className="flex items-center gap-2 self-end pb-2">
                <Switch id="wq-paused" checked={paused} onCheckedChange={setPaused} />
                <Label htmlFor="wq-paused" className="text-xs">Paused</Label>
              </div>
            </FormGrid>
          </FormSection>
          <FormSection title="Sources" description="One per line.">
            <FormGrid cols={1}>
              <FormField label="Catalogue Links"><Textarea rows={3} value={catalogues} onChange={(e) => setCatalogues(e.target.value)} /></FormField>
            </FormGrid>
            <FormGrid>
              <FormField label="Sources to Use"><Textarea rows={3} value={use} onChange={(e) => setUse(e.target.value)} /></FormField>
              <FormField label="Sources to Avoid"><Textarea rows={3} value={avoid} onChange={(e) => setAvoid(e.target.value)} /></FormField>
            </FormGrid>
          </FormSection>
          <FormSection title="Notes">
            <FormField label="Notes"><Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
          </FormSection>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X /> Cancel</Button>
          <Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="animate-spin" /> : <Save />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
