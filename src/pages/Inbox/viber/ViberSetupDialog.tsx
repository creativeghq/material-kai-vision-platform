import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2, Smartphone, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { viberApi, viberDeviceState, type ViberDevice } from '@/services/viberApi';
import { timeAgo } from '../inboxFormat';
import { GUIDE_STEPS, guideAsText, guideDetails } from './viberSetupGuide';

const STATE_BADGE = {
  waiting: { variant: 'neutral', label: 'Waiting for the Phone' },
  live: { variant: 'success', label: 'Connected' },
  quiet: { variant: 'warning', label: 'Gone Quiet' },
} as const;

function useCopy() {
  const { toast } = useToast();
  return (value: string) => {
    navigator.clipboard.writeText(value).then(
      () => toast({ title: 'Copied' }),
      () => toast({ title: 'Could not copy', description: 'Select the text and copy it by hand.', variant: 'destructive' }),
    );
  };
}

const CopyValue: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const copy = useCopy();
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex items-start gap-2 rounded-sm border border-hairline bg-surface-sunken px-2 py-1.5">
        <code className="flex-1 text-xs break-all whitespace-pre-wrap">{value}</code>
        <button type="button" aria-label={`Copy ${label}`} className="shrink-0 text-muted-foreground hover:text-foreground"
          onClick={() => copy(value)}>
          <Copy className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

const Guide: React.FC<{ deviceKey: string | null }> = ({ deviceKey }) => (
  <ol className="space-y-4 text-sm list-decimal pl-5">
    {GUIDE_STEPS.map((step) => (
      <li key={step.title}>
        <div className="font-medium">{step.title}</div>
        <ul className="mt-1 space-y-1 list-disc pl-4 text-muted-foreground">
          {step.points.map((p) => <li key={p}>{p}</li>)}
        </ul>
        {step.details && (
          <div className="mt-2 space-y-2">
            {guideDetails(deviceKey).map((d) => (deviceKey || !d.secret
              ? <CopyValue key={d.label} label={d.secret ? `${d.label} (Shown Once)` : d.label} value={d.value} />
              : (
                <div key={d.label} className="space-y-1">
                  <div className="text-xs text-muted-foreground">{d.label}</div>
                  <div className="rounded-sm border border-dashed border-hairline px-2 py-1.5 text-xs text-muted-foreground">The key appears here once you press Connect a phone.</div>
                </div>
              )))}
          </div>
        )}
      </li>
    ))}
  </ol>
);

export interface NewViberDevice { device_id: string; key: string }

export const ViberSetupDialog: React.FC<{
  devices: ViberDevice[]; created: NewViberDevice | null; onCreated: (d: NewViberDevice | null) => void;
  onChanged: () => Promise<void>; onClose: () => void;
}> = ({ devices, created, onCreated, onChanged, onClose }) => {
  const copy = useCopy();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const showingKey = !!created && !devices.find((d) => d.id === created.device_id)?.last_seen_at;
  const createdDevice = created ? devices.find((d) => d.id === created.device_id) : undefined;
  const anyLive = devices.some((d) => !!d.last_seen_at);

  useEffect(() => {
    if (!created) return;
    const timer = setInterval(() => { void onChanged(); }, 5000);
    return () => clearInterval(timer);
  }, [created, onChanged]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await onChanged(); } catch (e) {
      toast({ title: 'That did not work', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" onInteractOutside={(e) => { if (showingKey) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>Viber Phone</DialogTitle>
          <DialogDescription>Your Android phone forwards new Viber notifications here. Only you can see them. Muted chats, photos and your own replies do not arrive.</DialogDescription>
        </DialogHeader>
        {devices.length > 0 && (
          <div className="rounded-sm border border-hairline divide-y divide-hairline">
            {devices.map((d) => {
              const state = STATE_BADGE[viberDeviceState(d)];
              return (
                <div key={d.id} className="flex items-center gap-3 px-3 py-2">
                  <Smartphone className="w-4 h-4 shrink-0 text-muted-foreground" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{d.name}</div>
                    <div className="text-xs text-muted-foreground">
                      Last check-in {d.last_seen_at ? timeAgo(d.last_seen_at) : '—'} · Last message {d.last_message_at ? timeAgo(d.last_message_at) : '—'}
                    </div>
                  </div>
                  <Badge variant={state.variant}>{state.label}</Badge>
                  <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busy} aria-label={`Disconnect ${d.name}`} title="Disconnect. Messages already here stay."
                    onClick={() => { void run(async () => { await viberApi.disconnect(d.id); if (created?.device_id === d.id) onCreated(null); }); }}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        {created && createdDevice?.last_seen_at && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {createdDevice.last_message_at ? 'The phone is connected and the first message arrived.' : 'The phone reached us. Waiting for the first message.'}
          </p>
        )}
        {showingKey && (
          <p className="text-xs text-muted-foreground">Use Copy guide to send these steps with the key to the phone, for example in a note to yourself. The key is gone once you leave or reload this page.</p>
        )}
        {anyLive && !showingKey ? (
          <details className="rounded-sm border border-hairline px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">Setup Guide</summary>
            <div className="mt-3"><Guide deviceKey={null} /></div>
          </details>
        ) : <Guide deviceKey={showingKey && created ? created.key : null} />}
        <DialogFooter>
          <Button variant={showingKey ? 'default' : 'outline'} onClick={() => copy(guideAsText(showingKey && created ? created.key : null))}><Copy className="w-4 h-4 mr-1.5" />Copy guide</Button>
          {!created && (
            <Button disabled={busy} onClick={() => { void run(async () => { onCreated(await viberApi.connect('Android phone')); }); }}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : devices.length ? 'Connect another phone' : 'Connect a phone'}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
