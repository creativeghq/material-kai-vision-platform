/**
 * The one camera QR scanner. Native BarcodeDetector where it exists; jsQR, lazy-loaded, where it does
 * not (iOS Safari, which most drivers' phones run). `onScan` returns true to accept and close.
 */
import { useEffect, useRef, useState } from 'react';
import { QrCode, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { useFocusTrap } from '@/hooks/useFocusTrap';

// deno-lint-ignore no-explicit-any
const BD: any = typeof window !== 'undefined' ? (window as any).BarcodeDetector : undefined;
export const cameraAvailable = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

type Decode = (video: HTMLVideoElement) => Promise<string[]>;

async function makeDecoder(): Promise<Decode> {
  if (BD) {
    const detector = new BD({ formats: ['qr_code'] });
    return async (video) => ((await detector.detect(video)) as { rawValue?: string }[]).map((c) => String(c.rawValue ?? ''));
  }
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (video) => {
    const w = video.videoWidth; const h = video.videoHeight;
    if (!ctx || !w || !h) return [];
    const scale = Math.min(1, 800 / Math.max(w, h));
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
    return hit?.data ? [hit.data] : [];
  };
}

export function QrScanButton({
  onScan, label = 'Scan QR code', prompt = 'Point the camera at the QR code', className = 'w-full h-12',
}: {
  onScan: (raw: string) => boolean;
  label?: string;
  prompt?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const stop = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };
  useEffect(() => () => stop(), []);

  useEscapeKey(open, () => { stop(); setOpen(false); });
  useFocusTrap(overlayRef, open);

  const start = async () => {
    setError(null); setOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      const decode = await makeDecoder();
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          for (const raw of await decode(video)) {
            if (raw && onScan(raw)) { stop(); setOpen(false); return; }
          }
        } catch { /* a frame that fails to decode is not an error; keep scanning */ }
        timerRef.current = window.setTimeout(() => void tick(), BD ? 60 : 180);
      };
      void tick();
    } catch {
      setError('Could not access the camera. Allow camera access for this site, or paste the QR link instead.');
    }
  };

  const close = () => { stop(); setOpen(false); };

  if (!cameraAvailable) return null;

  return (
    <>
      <Button variant="outline" onClick={() => void start()} className={className}><QrCode className="h-5 w-5 mr-2" />{label}</Button>
      {open && (
        <div
          ref={overlayRef}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
        >
          <div className="relative w-full max-w-sm aspect-square rounded-md overflow-hidden bg-black">
            <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            <div className="absolute inset-8 border-2 border-white/70 rounded-md pointer-events-none" />
          </div>
          <p className="text-white/80 text-sm mt-4 text-center max-w-sm">{error ?? prompt}</p>
          <Button variant="secondary" onClick={close} className="mt-4"><X className="h-4 w-4 mr-2" />Cancel</Button>
        </div>
      )}
    </>
  );
}
