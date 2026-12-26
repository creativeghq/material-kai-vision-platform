import React, { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Check, ChevronsUpDown, Plus, Loader2, Network } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Badge } from '@/components/core/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useEntitlements } from '@/hooks/useEntitlements';
import { workspaceManagementService } from '@/services/workspaceManagementService';

export const WorkspaceSwitcher: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const {
    memberships, activeWorkspace, activeWorkspaceId, rank,
    switchWorkspace, refresh,
  } = useWorkspace();

  const [createOpen, setCreateOpen] = useState(false);

  const { canManageNetwork: canManage } = usePermissions();
  const { planName } = useEntitlements();
  // Hide entirely for ordinary single-workspace users with nothing to manage.
  if (memberships.length <= 1 && !canManage) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* Mobile: a compact icon button (name/badges/chevron live in the
              dropdown). Desktop: full label with rank + plan badges. */}
          <Button
            variant="ghost"
            size="sm"
            className="h-[38px] px-2 md:max-w-[190px] md:px-2.5"
            title={activeWorkspace?.name ?? 'Workspace'}
            aria-label={`Workspace: ${activeWorkspace?.name ?? 'Workspace'}`}
          >
            <Building2 className="h-4 w-4 shrink-0" />
            <span className="hidden truncate font-light xl:inline">{activeWorkspace?.name ?? 'Workspace'}</span>
            {rank && <Badge variant="outline" className="text-[10px] uppercase hidden 2xl:inline-flex">{rank}</Badge>}
            <Badge variant="secondary" className="text-[10px] hidden 2xl:inline-flex">{planName}</Badge>
            <ChevronsUpDown className="h-3.5 w-3.5 opacity-60 shrink-0 hidden xl:inline" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="flex flex-col gap-1.5">
            <span className="truncate">{activeWorkspace?.name ?? 'Workspace'}</span>
            <span className="flex items-center gap-1.5 font-normal">
              {rank && <Badge variant="outline" className="text-[10px] uppercase">{rank}</Badge>}
              <Badge variant="secondary" className="text-[10px]">{planName}</Badge>
            </span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {memberships.map((m) => (
            <DropdownMenuItem key={m.workspaceId} onClick={() => switchWorkspace(m.workspaceId)} className="gap-2">
              <Check className={`h-4 w-4 ${m.workspaceId === activeWorkspaceId ? 'opacity-100' : 'opacity-0'}`} />
              <span className="truncate flex-1">{m.workspace.name}</span>
              {m.workspace.isRoot && <Badge variant="secondary" className="text-[10px]">Root</Badge>}
            </DropdownMenuItem>
          ))}
          {canManage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCreateOpen(true)} className="gap-2">
                <Plus className="h-4 w-4" /> New workspace…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/network')} className="gap-2">
                <Network className="h-4 w-4" /> Manage network
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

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
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
