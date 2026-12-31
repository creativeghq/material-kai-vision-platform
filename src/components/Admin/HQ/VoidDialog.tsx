import React, { useEffect, useState } from 'react';
import { Ban, Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Textarea } from '@/components/core/ui/textarea';

export interface VoidTarget { title: string; returns: string }

/** Closes something with no work left in it. `onVoid` resolves true once it is stored. */
export const VoidDialog: React.FC<{
  target: VoidTarget | null;
  onClose: () => void;
  onVoid: (reason: string) => Promise<boolean>;
}> = ({ target, onClose, onVoid }) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (target) setReason(''); }, [target]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const done = await onVoid(reason.trim());
    setSaving(false);
    if (done) onClose();
  };

  return (
    <Dialog open={!!target} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Void This Item</DialogTitle>
            <DialogDescription>{target?.title}</DialogDescription>
          </DialogHeader>
          <FormField label="Reason" hint={target?.returns}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} autoFocus placeholder="Why there is nothing to do" />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}><X aria-hidden="true" /> Cancel</Button>
            <Button type="submit" disabled={saving || reason.trim().length < 3}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Ban aria-hidden="true" />} Void
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
