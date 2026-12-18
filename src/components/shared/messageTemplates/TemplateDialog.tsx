import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { MESSAGE_TEMPLATE_FIELDS, messageTemplates, type MessageTemplateInput } from '@/services/messageTemplates';

export const TemplateDialog: React.FC<{
  workspaceId: string;
  initial?: Partial<MessageTemplateInput>;
  onClose: () => void;
  onSaved: () => void;
}> = ({ workspaceId, initial, onClose, onSaved }) => {
  const { toast } = useToast();
  const [name, setName] = useState(initial?.name ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [shared, setShared] = useState(initial?.shared ?? false);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await messageTemplates.save(workspaceId, { id: initial?.id, name, body, shared });
      toast({ title: 'Template saved' });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Could not save the template', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{initial?.id ? 'Edit Template' : 'New Template'}</DialogTitle>
          <DialogDescription>Insert it into any message in the Inbox, or any web page with the browser extension. It never appears on the public Knowledge Base.</DialogDescription>
        </DialogHeader>
        <FormGrid cols={1}>
          <FormField label="Name" htmlFor="template-name">
            <Input id="template-name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} placeholder="e.g. Delivery Times" />
          </FormField>
          <FormField label="Text" htmlFor="template-body" hint={`${MESSAGE_TEMPLATE_FIELDS.join(', ')} are filled in for each recipient.`}>
            <Textarea id="template-body" value={body} maxLength={20_000} onChange={(e) => setBody(e.target.value)} className="min-h-[180px] resize-y" />
          </FormField>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <Checkbox checked={shared} onCheckedChange={(v) => setShared(v === true)} />
            Share with my team
          </label>
        </FormGrid>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { void save(); }} disabled={busy || !name.trim() || !body.trim()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
