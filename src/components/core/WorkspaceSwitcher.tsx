import React, { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Check, Plus, Loader2, Network, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { HubIconTile } from '@/components/core/hub/HubIconTile';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { workspaceManagementService } from '@/services/workspaceManagementService';

/** False for a person with one workspace and nothing to manage: they have nothing to switch. */
export function useCanSwitchWorkspace(): boolean {
  const { memberships } = useWorkspace();
  const { canManageNetwork } = usePermissions();
  return memberships.length > 1 || canManageNetwork;
}

/** WORKSPACES: opened from the profile menu. Pick one to work in, add one, or manage the network. */
export const WorkspacesDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void }> = ({ open, onOpenChange }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { memberships, activeWorkspaceId, rank, switchWorkspace, refresh } = useWorkspace();
  const { canManageNetwork: canManage } = usePermissions();
  const { planName } = useEntitlements();
  const [createOpen, setCreateOpen] = useState(false);
  const [filter, setFilter] = useState('');

  const q = filter.trim().toLowerCase();
  const shown = q ? memberships.filter((m) => m.workspace.name.toLowerCase().includes(q)) : memberships;

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setFilter(''); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Workspaces</DialogTitle>
            <DialogDescription>Choose the workspace you want to work in.</DialogDescription>
          </DialogHeader>
          {memberships.length > 6 && (
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a workspace" aria-label="Find a workspace" />
          )}
          <ul className="max-h-[50vh] overflow-y-auto">
            {shown.map((m) => {
              const current = m.workspaceId === activeWorkspaceId;
              const facts = [current ? 'You are here' : null, m.workspace.isRoot ? 'Root' : null, current ? planName : null, current ? rank : null].filter(Boolean);
              return (
                <li key={m.workspaceId}>
                  <button
                    type="button"
                    aria-current={current ? 'true' : undefined}
                    onClick={() => { onOpenChange(false); if (!current) switchWorkspace(m.workspaceId); }}
                    className="flex min-h-[3.5rem] w-full items-center gap-3.5 border-b border-hairline px-1 py-2 text-left transition-colors hover:bg-surface-hover"
                  >
                    <HubIconTile icon={Building2} tone={current ? 'attention' : 'neutral'} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base">{m.workspace.name}</span>
                      {facts.length > 0 && <span className="block truncate text-sm text-muted-foreground">{facts.join(' · ')}</span>}
                    </span>
                    {current && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="py-4 text-sm text-muted-foreground">No workspace matches “{filter}”.</li>}
          </ul>
          {canManage && (
            <DialogFooter>
              <Button variant="outline" onClick={() => { onOpenChange(false); navigate('/network'); }}>
                <Network className="h-4 w-4" />Manage network
              </Button>
              <Button onClick={() => { onOpenChange(false); setCreateOpen(true); }}>
                <Plus className="h-4 w-4" />New workspace
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <CreateWorkspaceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        parentId={activeWorkspaceId}
        parentRank={rank}
        onCreated={async () => { setCreateOpen(false); await refresh(); toast({ title: 'Workspace created' }); }}
      />
    </>
  );
};

const CreateWorkspaceDialog: React.FC<{
  open: boolean;
  onOpenChange: (v: boolean) => void;
  parentId: string | null;
  parentRank: string | null;
  onCreated: () => void;
}> = ({ open, onOpenChange, parentId, parentRank, onCreated }) => {
  const uid = useId();
  const { toast } = useToast();
  const [name, setName] = useState('');
  // A dealer can only create architects; an operator can create either.
  const [type, setType] = useState<'dealer' | 'architect'>(parentRank === 'operator' ? 'dealer' : 'architect');
  const [catalogAccess, setCatalogAccess] = useState<'operator_catalog' | 'own_products_only'>('operator_catalog');
  const [discountPct, setDiscountPct] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!parentId || !name.trim()) { toast({ title: 'Name is required', variant: 'destructive' }); return; }
    try {
      setBusy(true);
      const raw = parseInt(discountPct, 10);
      const pct = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0;
      await workspaceManagementService.createChild({
        name: name.trim(),
        parentId,
        canSupplyProducts: type === 'dealer',
        catalogAccess,
        discountPct: pct,
      });
      setName('');
      onCreated();
    } catch (err: any) {
      toast({ title: 'Create failed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New Workspace</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={`${uid}-name`}>Name</Label>
            <Input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Tiles (dealer)" />
          </div>
          {parentRank === 'operator' && (
            <div className="space-y-1">
              <Label htmlFor={`${uid}-type`}>Type</Label>
              <Select value={type} onValueChange={(v: any) => setType(v)}>
                <SelectTrigger id={`${uid}-type`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="dealer">Supplier (can add own products)</SelectItem>
                  <SelectItem value="architect">Architect (Catalog Only)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor={`${uid}-catalog-access`}>Catalog Access</Label>
            <Select value={catalogAccess} onValueChange={(v: any) => setCatalogAccess(v)}>
              <SelectTrigger id={`${uid}-catalog-access`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="operator_catalog">Full Operator Catalog</SelectItem>
                <SelectItem value="own_products_only">Own Products Only</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="child-discount-pct">Reseller Discount %</Label>
            <Input
              id="child-discount-pct"
              type="number"
              min={0}
              max={100}
              value={discountPct}
              onChange={(e) => setDiscountPct(e.target.value)}
              placeholder="0"
            />
            <p className="text-xs text-muted-foreground">
              % off your catalog retail that this reseller pays you — that's their cost, and their resale margin room.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}><X />Cancel</Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
