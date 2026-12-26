import React, { useRef } from 'react';
import { Eraser } from 'lucide-react';
import { Button } from '@/components/core/ui/button';

const WIDTH = 600;
const HEIGHT = 200;

export const SignaturePad: React.FC<{ onChange: (png: Blob | null) => void }> = ({ onChange }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * WIDTH, y: ((e.clientY - r.top) / r.height) * HEIGHT };
  };
  const ctx = () => canvas.current!.getContext('2d')!;

  const start = (e: React.PointerEvent) => {
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const c = ctx();
    c.lineWidth = 3; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = 'black';
    const p = point(e);
    c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + 0.1, p.y); c.stroke();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = point(e);
    ctx().lineTo(p.x, p.y); ctx().stroke();
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const flat = document.createElement('canvas');
    flat.width = WIDTH; flat.height = HEIGHT;
    const f = flat.getContext('2d')!;
    f.fillStyle = 'white'; f.fillRect(0, 0, WIDTH, HEIGHT);
    f.drawImage(canvas.current!, 0, 0);
    flat.toBlob((b) => onChange(b), 'image/png');
  };
  const clear = () => { ctx().clearRect(0, 0, WIDTH, HEIGHT); onChange(null); };

  return (
    <div className="space-y-1">
      <canvas
        ref={canvas} width={WIDTH} height={HEIGHT} aria-label="Signature"
        className="w-full touch-none rounded-sm border border-hairline bg-white"
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      />
      <Button type="button" size="sm" variant="ghost" onClick={clear}><Eraser className="h-4 w-4" />Clear signature</Button>
    </div>
  );
};
