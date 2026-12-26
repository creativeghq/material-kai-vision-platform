import React from 'react';
import { Building2, Loader2, User, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { useToast } from '@/hooks/use-toast';
import { companiesAPI, contactsAPI } from '@/services/crm.service';
import { useWorkspace } from '@/contexts/WorkspaceContext';

export type QuickPartyKind = 'contact' | 'company';

interface Props {
  kind: QuickPartyKind;
  /** Prefills the name — the term the user already searched for and did not find. */
  initialName?: string;
  onClose: () => void;
  /** Called with the new row's id once it exists. */
  onCreated: (id: string, name: string) => void;
}

/** QUICK CREATE — the smallest party a deal can be attached to, made without leaving the deal. */
export const QuickCreatePartyDialog: React.FC<Props> = ({ kind, initialName = '', onClose, onCreated }) => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [name, setName] = React.useState(initialName);
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [duplicate, setDuplicate] = React.useState<{ id: string; name: string; allowOverride: boolean } | null>(null);

  const submit = async (allowDuplicate = false) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!activeWorkspaceId) {
      toast({ title: 'Pick a workspace first', variant: 'destructive' });
      return;
    }
    setBusy(true);
    setDuplicate(null);
    try {
      if (kind === 'contact') {
        const res = await contactsAPI.createContact({
          workspace_id: activeWorkspaceId,
          name: trimmed,
          email: email.trim() || undefined,
          phone: phone.trim() || undefined,
          ...(allowDuplicate ? { allow_duplicate: true } : {}),
        });
        const row = (res as { data?: { id?: string; name?: string } }).data;
        if (!row?.id) throw new Error('The contact was created but came back without an id.');
        toast({ title: 'Contact created', description: trimmed });
        onCreated(row.id, row.name ?? trimmed);
      } else {
        const res = await companiesAPI.createCompany({
          workspace_id: activeWorkspaceId,
          name: trimmed,
          email: email.trim() || undefined,
          phone: phone.trim() || undefined,
          ...(allowDuplicate ? { allow_duplicate: true } : {}),
        });
        const row = (res as { data?: { id?: string; name?: string } }).data;
        if (!row?.id) throw new Error('The company was created but came back without an id.');
        toast({ title: 'Company created', description: trimmed });
        onCreated(row.id, row.name ?? trimmed);
      }
    } catch (err) {
      // crm-api returns the row it matched rather than a bare failure, so the answer to "this
      // already exists" is a button that uses it — not a dead end the user solves by adding a
      // digit to the name.
      const e = err as { code?: string; existing?: { id: string; name: string }; allowOverride?: boolean; message?: string };
      // Both kinds, since the contact endpoint gained the same guarantee (#378 F2). Keyed on the
      // kind being created rather than on "either code", so a company create that somehow answered
      // `duplicate_contact` is reported rather than quietly offering the wrong row.
      const expected = kind === 'contact' ? 'duplicate_contact' : 'duplicate_company';
      if (e.code === expected && e.existing) {
        setDuplicate({ ...e.existing, allowOverride: e.allowOverride === true });
      } else {
        toast({ title: 'Could not create', description: e.message, variant: 'destructive' });
      }
    } finally {
      setBusy(false);
    }
  };

  const Icon = kind === 'contact' ? User : Building2;
  const label = kind === 'contact' ? 'contact' : 'company';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className="h-4 w-4 text-primary" /> New {label}
          </DialogTitle>
          <DialogDescription>
            Created in this workspace and linked to the deal straight away. You can fill in the
            rest on the {label}&rsquo;s own page later.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <FormField label="Name" htmlFor="quick-party-name">
            <Input
              id="quick-party-name"
              value={name}
              autoFocus
              onChange={(e) => { setName(e.target.value); setDuplicate(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void submit(); }}
              placeholder={kind === 'contact' ? 'Elena Papadopoulou' : 'Aegean Interiors'}
            />
          </FormField>
          <FormGrid>
            <FormField label="Email" htmlFor="quick-party-email" optional>
              <Input
                id="quick-party-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </FormField>
            <FormField label="Phone" htmlFor="quick-party-phone" optional>
              <Input
                id="quick-party-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+30 210 000 0000"
              />
            </FormField>
          </FormGrid>

          {duplicate && (
            <div className="rounded-sm border border-hairline bg-surface-sunken p-2.5 text-xs">
              <p className="font-semibold text-foreground">
                &ldquo;{duplicate.name}&rdquo; already exists here.
              </p>
              <p className="mt-0.5 text-muted-foreground">
                Link the deal to that one instead of making a second copy.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onCreated(duplicate.id, duplicate.name)}>
                  Use the existing {label}
                </Button>
                {duplicate.allowOverride && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit(true)}>
                    Create anyway
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}><X />Cancel</Button>
          <Button onClick={() => void submit()} disabled={busy || !name.trim()}>
            {busy && <Loader2 className="animate-spin" />}
            Create {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
