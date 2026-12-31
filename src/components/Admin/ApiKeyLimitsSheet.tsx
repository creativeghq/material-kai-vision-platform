import React, { useId, useState } from 'react';
import { Loader2, RotateCcw, Save, Settings } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/core/ui/sheet';
import { apiGatewayService, type ApiKey } from '@/services/apiGateway/apiGatewayService';
import { getErrorMessage } from '@/utils/errorText';

type Limits = { rate_limit_override: number | null; expires_at: string | null };

/** `datetime-local` holds the operator's own clock, never UTC. */
const toLocalInput = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export const ApiKeyLimitsSheet: React.FC<{ apiKey: ApiKey; onSaved: (limits: Limits) => void }> = ({ apiKey, onSaved }) => {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [rate, setRate] = useState('');
  const [expires, setExpires] = useState('');
  const [saving, setSaving] = useState(false);

  const onOpenChange = (next: boolean) => {
    if (next) {
      setRate(apiKey.rate_limit_override ? String(apiKey.rate_limit_override) : '');
      setExpires(toLocalInput(apiKey.expires_at));
    }
    setOpen(next);
  };

  const save = async (limits: Limits) => {
    if (limits.rate_limit_override !== null && !(Number.isInteger(limits.rate_limit_override) && limits.rate_limit_override > 0 && limits.rate_limit_override <= 600)) {
      toast.error('The rate limit must be a whole number from 1 to 600');
      return;
    }
    setSaving(true);
    try {
      await apiGatewayService.updateApiKeyLimits(apiKey.id, limits);
      onSaved(limits);
      setOpen(false);
      toast.success('Key settings saved');
    } catch (err) {
      toast.error('Could not save the key settings', { description: getErrorMessage(err) });
    } finally { setSaving(false); }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button aria-label="Settings" variant="ghost" size="icon" className="h-8 w-8"><Settings className="h-4 w-4" /></Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Key Settings</SheetTitle>
          <SheetDescription>Configure {apiKey.key_name}</SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4">
          <div className="space-y-2">
            <Label htmlFor={`${uid}-rate`}>Rate Limit Override</Label>
            <Input id={`${uid}-rate`} type="number" min={1} max={600} placeholder="Requests per minute" value={rate} onChange={(e) => setRate(e.target.value)} />
            <p className="text-xs text-muted-foreground">Up to 600. Leave empty for the default of 60.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${uid}-expires`}>Expiration Date</Label>
            <Input id={`${uid}-expires`} type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
            <p className="text-xs text-muted-foreground">Leave empty and the key never expires.</p>
          </div>
          <div className="flex gap-2">
            <Button
              disabled={saving}
              onClick={() => void save({ rate_limit_override: rate.trim() ? Number(rate) : null, expires_at: expires ? new Date(expires).toISOString() : null })}
            >
              {saving ? <Loader2 className="animate-spin" /> : <Save />} Update
            </Button>
            <Button variant="outline" disabled={saving} onClick={() => void save({ rate_limit_override: null, expires_at: null })}><RotateCcw /> Reset</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};
