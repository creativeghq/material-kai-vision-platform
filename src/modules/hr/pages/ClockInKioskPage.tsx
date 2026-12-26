/**
 * PUBLIC workspace clock-in kiosk — app.materialshub.gr/{workspace-slug}/clockin
 *
 * Mobile / tablet friendly. No login: the employee identifies by VAT number (or by scanning their
 * Ergani work-card QR), optionally a PIN, and taps Clock in / Clock out. Designed for a shared office
 * device or a phone in the field. The workspace must have enabled the kiosk (HR → Attendance →
 * Settings); otherwise this shows a disabled notice.
 */
import { useId, useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Clock, LogIn, LogOut, Loader2, CheckCircle2, AlertTriangle, ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { kioskService, type KioskResolve, type KioskLookup } from '../services/kioskService';
import { QrScanButton } from '@/components/shared/QrScanButton';

type Phase = 'loading' | 'disabled' | 'entry' | 'confirm' | 'done';

export default function ClockInKioskPage() {
  const uid = useId();
  const { slug = '' } = useParams();
  const [phase, setPhase] = useState<Phase>('loading');
  const [meta, setMeta] = useState<KioskResolve | null>(null);
  const [vat, setVat] = useState('');
  const [pin, setPin] = useState('');
  const [emp, setEmp] = useState<KioskLookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ name: string; clocked_in: boolean; is_late: boolean | null } | null>(null);
  const resetTimer = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const m = await kioskService.resolve(slug);
        setMeta(m);
        setPhase(m.enabled ? 'entry' : 'disabled');
      } catch { setPhase('disabled'); }
    })();
  }, [slug]);

  const reset = useCallback(() => {
    setVat(''); setPin(''); setEmp(null); setError(null); setResult(null); setPhase('entry');
  }, []);

  const lookup = async (vatOverride?: string) => {
    const v = (vatOverride ?? vat).trim();
    if (!v) { setError('Enter your VAT number'); return; }
    if (meta?.require_pin && !pin.trim()) { setError('Enter your PIN'); return; }
    setBusy(true); setError(null);
    try {
      const e = await kioskService.lookup(slug, v, pin.trim() || undefined);
      setEmp(e); setPhase('confirm');
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  // Scanned the Ergani work-card QR → fill the VAT; auto-continue unless a PIN is still needed.
  const onScannedVat = (v: string) => {
    setVat(v);
    if (!meta?.require_pin) void lookup(v);
  };

  const doClock = async (punch_type: 'arrival' | 'departure') => {
    setBusy(true); setError(null);
    try {
      const r = await kioskService.clock(slug, vat.trim(), punch_type, pin.trim() || undefined);
      setResult({ name: r.name, clocked_in: r.clocked_in, is_late: r.is_late });
      setPhase('done');
      if (resetTimer.current) window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(reset, 6000);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  useEffect(() => () => { if (resetTimer.current) window.clearTimeout(resetTimer.current); }, []);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2 mb-6 text-muted-foreground">
          <Clock className="h-5 w-5" />
          <span className="text-sm font-medium">{meta?.workspace_name || 'Clock In'}</span>
        </div>

        {phase === 'loading' && <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}

        {phase === 'disabled' && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-8 text-center">
            <AlertTriangle className="h-8 w-8 mx-auto text-primary mb-3" />
            <p className="text-sm text-muted-foreground">The clock-in kiosk is not enabled for this workspace.</p>
          </div>
        )}

        {phase === 'entry' && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-6 space-y-4">
            <h1 className="text-lg font-semibold text-center">Enter your VAT number</h1>
            <div className="space-y-2">
              <Label htmlFor={`${uid}-vat`} className="text-xs">VAT number</Label>
              <Input id={`${uid}-vat`} value={vat} onChange={(e) => setVat(e.target.value.replace(/\D/g, ''))} inputMode="numeric" autoFocus maxLength={9}
                className="h-14 text-center text-2xl font-mono tracking-widest" placeholder="•••••••••"
                onKeyDown={(e) => { if (e.key === 'Enter' && !meta?.require_pin) lookup(); }} />
            </div>
            {meta?.require_pin && (
              <div className="space-y-2">
                <Label htmlFor={`${uid}-pin`} className="text-xs">PIN</Label>
                <Input id={`${uid}-pin`} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} inputMode="numeric" type="password" maxLength={8}
                  className="h-14 text-center text-2xl font-mono tracking-widest" placeholder="••••"
                  onKeyDown={(e) => { if (e.key === 'Enter') lookup(); }} />
              </div>
            )}
            {error && <p className="text-sm text-destructive text-center">{error}</p>}
            <Button onClick={() => lookup()} disabled={busy} className="w-full h-14 text-base">
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <><ArrowRight className="h-5 w-5" />Continue</>}
            </Button>
            <QrScanButton
              prompt="Point the camera at your work-card QR"
              onScan={(raw) => { const vat = raw.match(/\b(\d{9})\b/)?.[1]; if (vat) onScannedVat(vat); return !!vat; }}
            />
          </div>
        )}

        {phase === 'confirm' && emp && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-6 space-y-5 text-center">
            <div>
              <p className="text-xs text-muted-foreground">Welcome</p>
              <h1 className="text-2xl font-semibold">{emp.name}</h1>
              <p className="text-sm text-muted-foreground mt-1">{emp.clocked_in ? 'You are currently clocked in' : 'You are currently clocked out'}</p>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button onClick={() => doClock(emp.clocked_in ? 'departure' : 'arrival')} disabled={busy}
              variant={emp.clocked_in ? 'destructive' : 'default'} className="w-full h-16 text-lg">
              {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : emp.clocked_in ? <><LogOut className="h-6 w-6" />Clock out</> : <><LogIn className="h-6 w-6" />Clock in</>}
            </Button>
            <button onClick={reset} className="text-xs text-muted-foreground underline">Not you? Start over</button>
          </div>
        )}

        {phase === 'done' && result && (
          <div className="rounded-[1.5rem] border border-hairline bg-card p-8 text-center space-y-2">
            <CheckCircle2 className="h-10 w-10 mx-auto text-primary" />
            <h1 className="text-xl font-semibold">{result.clocked_in ? 'Clocked in' : 'Clocked out'}</h1>
            <p className="text-sm text-muted-foreground">{result.name}</p>
            {result.is_late && <p className="text-sm text-primary">Marked late</p>}
            <Button onClick={reset} variant="outline" className="mt-2"><Check className="h-4 w-4" />Done</Button>
          </div>
        )}
      </div>
      <p className="mt-8 text-xs text-muted-foreground">Powered by MaterialsHub</p>
    </div>
  );
}
