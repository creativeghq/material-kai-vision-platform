import React, { useState } from 'react';
import { AlertTriangle, type LucideIcon } from 'lucide-react';
import { useLocation } from 'react-router-dom';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/core/ui/dialog';

/** QUEUE BUTTON: records waiting on somebody, as a counted button beside a list's actions; pressing it opens them. */
export const HubQueueButton: React.FC<{
  icon: LucideIcon;
  /** Title Case, the dialog's heading. */
  title: string;
  /** Title Case too: it names the list, it is not a verb. */
  label: string;
  /** Null when the queue could not be read: unknown, never 0. */
  count: number | null;
  note?: React.ReactNode;
  /** Buttons on the heading's row, inside the dialog. */
  actions?: React.ReactNode;
  /** Open on arrival, for a link that points at a row inside. */
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ icon: Icon, title, label, count, note, actions, defaultOpen, children }) => {
  // Tied to the location, so following a link inside closes it even when the page stays the same.
  const { key } = useLocation();
  const [openKey, setOpenKey] = useState(defaultOpen ? key : null);
  return (
    <>
      <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => setOpenKey(key)}>
        {count === null ? <AlertTriangle /> : <Icon className={count > 0 ? 'text-[hsl(var(--accent-text))]' : undefined} />}
        {label}
        <span className="tabular-nums">({count ?? 'Unknown'})</span>
      </Button>
      <Dialog open={openKey === key} onOpenChange={(v) => setOpenKey(v ? key : null)}>
        <DialogContent className="max-w-5xl">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pr-8">
            <DialogTitle className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight">
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-[hsl(var(--accent-text))]" />
              {title}
            </DialogTitle>
            <DialogDescription className={note ? 'mr-auto' : 'sr-only'}>{note ?? title}</DialogDescription>
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
          </div>
          <div className="min-w-0">{children}</div>
        </DialogContent>
      </Dialog>
    </>
  );
};
