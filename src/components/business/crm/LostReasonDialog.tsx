import { X } from 'lucide-react';
import React, { useState } from 'react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';

/** Asked at the moment a deal or lead is marked lost: the reason is the only thing a lost record
 *  is worth reading later, and a separate Edit step afterwards is one nobody takes. */
export const LostReasonDialog: React.FC<{
  subject: 'deal' | 'lead';
  initialReason?: string | null;
  onClose: () => void;
  onConfirm: (reason: string | null) => void;
}> = ({ subject, initialReason, onClose, onConfirm }) => {
  const [reason, setReason] = useState(initialReason ?? '');
  const confirm = () => onConfirm(reason.trim() || null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{initialReason !== undefined ? 'Lost reason' : `Mark this ${subject} lost`}</DialogTitle>
          <DialogDescription>Why it did not go ahead. Shown on the {subject} and in the lost list.</DialogDescription>
        </DialogHeader>
        <div>
          <Label className="text-xs" htmlFor="lost-reason">Reason (optional)</Label>
          <Input
            id="lost-reason" value={reason} autoFocus
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') confirm(); }}
            placeholder="Price, timing, went elsewhere…"
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}><X />Cancel</Button>
          <Button onClick={confirm}>{initialReason !== undefined ? 'Save' : 'Mark lost'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
