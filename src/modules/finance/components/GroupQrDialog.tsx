import React from 'react';
import { Printer } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { escapeHtml } from '@/utils/escapeHtml';
import { formatDate } from '@/utils/datetime';

export interface GroupQr { url: string; count: number; expiresAt: string | null; title?: string; notes?: string[] }

export const GroupQrDialog: React.FC<{ qr: GroupQr | null; onClose: () => void }> = ({ qr, onClose }) => {
  const holder = React.useRef<HTMLDivElement>(null);
  const print = () => {
    const svg = holder.current?.querySelector('svg')?.outerHTML;
    const w = svg ? window.open('', '_blank') : null;
    if (!qr || !svg || !w) return;
    const rows = (qr.notes ?? []).map((n) => `<li>${escapeHtml(n)}</li>`).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Group QR</title>
      <style>body{font-family:Arial,Helvetica,sans-serif;margin:32px;text-align:center}ul{text-align:left;display:inline-block}</style></head>
      <body><h1>${escapeHtml(qr.title ?? `Group QR for ${qr.count} delivery notes`)}</h1>${svg}
      ${qr.expiresAt ? `<p>Valid until ${escapeHtml(formatDate(qr.expiresAt, { withTime: true }))}</p>` : ''}<div><ul>${rows}</ul></div></body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };
  return (
    <Dialog open={!!qr} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Group QR for {qr?.count} Delivery Notes</DialogTitle>
          <DialogDescription>
            Print it or show it on the phone: the carrier and the customer scan this one code for every note in it.
            {qr?.expiresAt ? ` Valid until ${formatDate(qr.expiresAt, { withTime: true })}.` : ''}
          </DialogDescription>
        </DialogHeader>
        {qr && (
          <div className="flex flex-col items-center gap-3">
            <div ref={holder} className="rounded-sm bg-white p-3"><QRCodeSVG value={qr.url} size={220} /></div>
            <a href={qr.url} target="_blank" rel="noreferrer" className="break-all text-xs text-primary underline">{qr.url}</a>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={print}><Printer className="mr-1 h-4 w-4" /> Print</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
