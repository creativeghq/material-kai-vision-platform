import React, { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { companyLogoService, companyLogoUrl, type CompanyLogoFields, type CompanyLogoResult } from '@/services/companyLogoService';

interface Props extends CompanyLogoFields {
  companyId: string;
  name: string;
  website?: string | null;
  onChange: (next: CompanyLogoFields) => void;
}

const POLL_MS = 4000;
const POLLS = 8;

/** Logos are drawn for paper, so they always sit on white, in dark mode too. */
export const CompanyLogoMark: React.FC<{ path: string; name: string; className?: string }> = ({ path, name, className }) => (
  <span className={`inline-flex shrink-0 items-center justify-center rounded-sm border border-hairline bg-white ${className ?? ''}`}>
    <img src={companyLogoUrl(path) ?? undefined} alt={`${name} logo`} className="max-h-full max-w-full object-contain" loading="lazy" />
  </span>
);

export const CompanyLogo: React.FC<Props> = ({ companyId, name, website, logo_path: path, logo_origin: origin, logo_checked_at: checkedAt, onChange }) => {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'find' | 'upload' | 'remove' | null>(null);
  const [waiting, setWaiting] = useState(false);
  const seenWebsite = useRef(website);
  const latest = useRef(onChange);
  latest.current = onChange;

  // The database asks for the logo by itself when a website is saved; this only waits for the answer.
  useEffect(() => {
    const moved = seenWebsite.current !== website;
    seenWebsite.current = website;
    if (!website || origin === 'uploaded' || origin === 'removed' || (checkedAt && !moved)) return;
    let left = POLLS;
    setWaiting(true);
    const timer = setInterval(() => {
      left -= 1;
      void companyLogoService.read(companyId).then((row) => {
        if (row?.logo_checked_at && row.logo_checked_at !== checkedAt) latest.current(row);
      });
      if (left <= 0) { clearInterval(timer); setWaiting(false); }
    }, POLL_MS);
    return () => { clearInterval(timer); setWaiting(false); };
  }, [companyId, website, origin, checkedAt]);

  const run = async (kind: 'find' | 'upload' | 'remove', fn: () => Promise<CompanyLogoResult>) => {
    setBusy(kind);
    try {
      const r = await fn();
      toast({ title: r.message, variant: r.outcome === 'saved' ? undefined : 'destructive' });
      const row = await companyLogoService.read(companyId);
      onChange(row ?? { logo_path: r.logo_path });
    } catch (e) {
      toast({ title: 'The logo was not changed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const icon = (kind: typeof busy, Icon: typeof Globe) => (busy === kind
    ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Icon className="mr-1 h-3.5 w-3.5" />);

  return (
    <div className="space-y-2">
      {path ? (
        <CompanyLogoMark path={path} name={name} className="h-20 w-full p-3" />
      ) : (
        <div className="flex h-16 items-center justify-center rounded-sm border border-dashed border-hairline px-3 text-center text-xs text-muted-foreground">
          {waiting ? <><Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />Looking for the logo on the website</>
            : checkedAt && origin !== 'removed' ? 'No logo found on the website. Upload one.' : 'No logo yet'}
        </div>
      )}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="Company logo file" className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run('upload', () => companyLogoService.upload(companyId, file));
        }} />
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => input.current?.click()}>
          {icon('upload', Upload)}{path ? 'Replace logo' : 'Upload logo'}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={!!busy || !website} title={website ? undefined : 'Add the website first'}
          onClick={() => void run('find', () => companyLogoService.find(companyId))}>
          {icon('find', Globe)}Get from website
        </Button>
        {path && (
          <Button type="button" size="sm" variant="ghost" disabled={!!busy} aria-label="Remove logo" title="Remove logo"
            onClick={() => void run('remove', () => companyLogoService.remove(companyId))}>
            {busy === 'remove' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          </Button>
        )}
      </div>
    </div>
  );
};
