import React, { useState } from 'react';
import { Loader2, PackageCheck, Truck } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { useToast } from '@/hooks/use-toast';
import { MYDATA_TRANSPORT_TYPES } from '@/services/fiscal/fiscalVocabulary';
import { movementScanService } from '../services/movementScanService';
import { groupLegMembers, ownLegProblems, type GroupMember, type OwnMovementEntry, type OwnScanAction } from '../movementScanRules';

export const GroupOwnLegs: React.FC<{
  members: GroupMember[];
  workspaceId: string;
  onDone: (action: OwnScanAction, done: OwnMovementEntry[]) => void;
}> = ({ members, workspaceId, onDone }) => {
  const { toast } = useToast();
  const loadable = groupLegMembers(members, 'load');
  const deliverable = groupLegMembers(members, 'deliver');
  const [action, setAction] = useState<OwnScanAction | null>(null);
  const [vehicle, setVehicle] = useState('');
  const [transportType, setTransportType] = useState(2);
  const [noRecipient, setNoRecipient] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  if (!loadable.length && !deliverable.length) return null;
  const targets = action === 'load' ? loadable : deliverable;
  const problems = action === 'load' ? ownLegProblems('load', { vehicle, transportType }) : [];

  const open = (a: OwnScanAction) => {
    setAction(a);
    if (a === 'load') setVehicle(loadable.find((e) => e.vehicle_number)?.vehicle_number ?? '');
  };

  const run = async () => {
    if (!action) return;
    const done: OwnMovementEntry[] = [];
    const queued: string[] = [];
    const failed: string[] = [];
    try {
      for (const [i, e] of targets.entries()) {
        setProgress(i + 1);
        const r = await movementScanService.submit({
          clientToken: crypto.randomUUID(), workspaceId, kind: 'own', subjectId: e.id, label: e.label ?? 'Movement',
          eventTimestamp: new Date().toISOString(), issuedOffline: false,
          own: action === 'load'
            ? { eventType: 'RegisterTransfer', details: { vehicle_number: vehicle.trim(), transport_type: String(transportType) }, packaging: [] }
            : { eventType: 'ConfirmOutcome', outcome: 'FULL', details: { delivered_without_recipient: noRecipient }, packaging: [] },
        });
        if (r.status === 'filed') done.push(e);
        else if (r.status === 'queued') queued.push(e.label ?? 'Movement');
        else failed.push(`${e.label ?? 'Movement'}: ${r.reason}`);
      }
    } finally { setProgress(null); }
    toast({
      title: `${done.length} of ${targets.length} filed with AADE`,
      description: [queued.length ? `${queued.length} kept on this phone until the connection returns` : '', ...failed].filter(Boolean).join(' · ') || undefined,
      variant: failed.length ? 'destructive' : undefined,
    });
    onDone(action, done);
  };

  if (!action) {
    return (
      <div className="grid grid-cols-1 gap-2">
        {loadable.length > 0 && (
          <Button variant="outline" className="h-14 text-base" onClick={() => open('load')}>
            <Truck className="mr-2 h-5 w-5" />All loaded ({loadable.length})
          </Button>
        )}
        {deliverable.length > 0 && (
          <Button variant="outline" className="h-14 text-base" onClick={() => open('deliver')}>
            <PackageCheck className="mr-2 h-5 w-5" />All delivered ({deliverable.length})
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-sm border border-hairline p-3">
      {action === 'load' ? (
        <>
          <div className="space-y-1">
            <Label htmlFor="group-vehicle" className="text-xs">Vehicle Plate</Label>
            <Input id="group-vehicle" className="h-12 text-base" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="group-vehicle-type" className="text-xs">Vehicle Type</Label>
            <select
              id="group-vehicle-type" className="h-12 w-full rounded-sm border border-hairline bg-background px-2 text-base"
              value={transportType} onChange={(e) => setTransportType(Number(e.target.value))}
            >
              {MYDATA_TRANSPORT_TYPES.map((t) => <option key={t.code} value={t.code}>{t.en}</option>)}
            </select>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm">Every note below was delivered in full. If one was short or refused, open it on its own instead.</p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={noRecipient} onCheckedChange={(v) => setNoRecipient(v === true)} />
            Delivered without the recipient present
          </label>
        </>
      )}
      {problems.map((p) => <p key={p} className="text-xs text-destructive">{p}</p>)}
      <p className="text-xs text-muted-foreground">{targets.length} legs are filed with AADE under your ΑΦΜ and cannot be withdrawn once filed.</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-12" disabled={progress != null} onClick={() => setAction(null)}>Cancel</Button>
        <Button className="h-12" disabled={progress != null || problems.length > 0} onClick={() => void run()}>
          {progress != null ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{progress} / {targets.length}</> : 'File with AADE'}
        </Button>
      </div>
    </div>
  );
};
