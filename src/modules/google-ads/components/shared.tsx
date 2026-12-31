import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Megaphone, MoreHorizontal, RefreshCw, XCircle } from 'lucide-react';

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import { Badge } from '@/components/core/ui/badge';
import { Button, buttonVariants } from '@/components/core/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/core/ui/dropdown-menu';
import { HubEmptyState, HubSegmented } from '@/components/core/hub';
import { useToast } from '@/hooks/use-toast';
import { formatMoney, formatNumber } from '@/utils/decimal';
import { toTitleCase } from '@/utils/labelCase';
import { cn } from '@/lib/utils';

import type { AdNetwork } from '@/modules/creative-studio/adDraft';
import type { GoogleAdsEntityStatus } from '../campaignSpec';
import {
  errorSentence, googleAdsService, isOutcomeUnknown, type GoogleAdsConnection, type GoogleAdsReport, type GoogleAdsReportRows,
} from '../services/googleAdsService';

export type GoogleAdsTabId = 'overview' | 'results' | 'google' | 'meta' | 'tiktok' | 'competitors' | 'drafts' | 'search-terms' | 'keywords' | 'ads' | 'audit' | 'activity' | 'settings';

export interface GoogleAdsTabContext {
  workspaceId: string;
  connection: GoogleAdsConnection | null;
  canManage: boolean;
  goToTab: (tab: GoogleAdsTabId, view?: string) => void;
}

/** What each network is called in a sentence, and where people check it by hand. */
export const NETWORK_TEXT: Record<AdNetwork, { app: string; ads: string; manager: string }> = {
  meta: { app: 'Facebook', ads: 'Facebook and Instagram', manager: 'Meta Ads Manager' },
  tiktok: { app: 'TikTok', ads: 'TikTok', manager: 'TikTok Ads Manager' },
};
export const NETWORK_LABEL: Record<'google' | AdNetwork, string> = { google: 'Google', meta: 'Facebook & Instagram', tiktok: 'TikTok' };

/** Reads once and again on demand; a late answer to an old question is dropped. */
export function useLoad<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    let live = true;
    setError(null);
    read().then((d) => { if (live) setData(d); }).catch((e: unknown) => { if (live) { setData(null); setError(errorSentence(e)); } });
    return () => { live = false; };
  }, [read]);
  useEffect(() => reload(), [reload]);
  return { data, error, reload };
}

export const isUsable = (c: GoogleAdsConnection | null): c is GoogleAdsConnection =>
  !!c && c.status === 'active' && !!c.customer_id;

export const enumLabel = (value: string | null | undefined): string =>
  (value ? toTitleCase(value.toLowerCase().replace(/_+/g, ' ')) : '—');

export const money = (value: number | null | undefined, currency: string | null | undefined): string =>
  formatMoney(value, currency || 'EUR');

export const count = (value: number | null | undefined): string => formatNumber(value);

export const share = (value: number | null | undefined): string =>
  (value == null ? '—' : `${formatNumber(value * 100, { maxDecimals: 1 })}%`);

export const formatCustomerId = (id: string | null | undefined): string => {
  const digits = (id ?? '').replace(/\D/g, '');
  return digits.length === 10 ? `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}` : (id || '—');
};

export const NUM_HEAD = 'text-right';
export const NUM_CELL = 'text-right tabular-nums whitespace-nowrap';

export const REPORT_ROW_LIMIT = 500;

export const reportCapNote = (shown: number, limit = REPORT_ROW_LIMIT): string =>
  shown >= limit ? ` Showing the top ${limit} by cost — more exist.` : '';

export const WINDOW_OPTIONS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
] as const;
export type WindowValue = (typeof WINDOW_OPTIONS)[number]['value'];

export const WindowSelect: React.FC<{ value: WindowValue; onChange: (v: WindowValue) => void }> = ({ value, onChange }) => (
  <HubSegmented options={WINDOW_OPTIONS} value={value} onChange={onChange} aria-label="Reporting window" />
);

const STATUS_VARIANT: Record<string, 'success' | 'neutral' | 'error'> = {
  ENABLED: 'success', PAUSED: 'neutral', REMOVED: 'error',
};

export const EntityStatusBadge: React.FC<{ status: string | null | undefined }> = ({ status }) =>
  (status ? <Badge variant={STATUS_VARIANT[status] ?? 'neutral'}>{enumLabel(status)}</Badge> : <span>—</span>);

export const NotConnected: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const c = ctx.connection;
  const description = !c
    ? 'Connect the workspace\'s Google Ads account to read its performance and manage campaigns from here.'
    : c.status === 'needs_reconnect'
      ? 'Google access was revoked or expired. Reconnect the account to read it again.'
      : 'Google is connected, but no advertiser account is chosen yet.';
  return (
    <HubEmptyState
      icon={Megaphone}
      title={!c ? 'Google Ads is not connected' : c.status === 'needs_reconnect' ? 'Google Ads needs reconnecting' : 'No account chosen'}
      description={description}
      action={<Button onClick={() => ctx.goToTab('settings', 'google')}>Open Settings</Button>}
    />
  );
};

export const LoadError: React.FC<{ what: string; message: string; onRetry: () => void }> = ({ what, message, onRetry }) => (
  <div role="alert" className="flex flex-col items-center px-6 py-10 text-center">
    <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-md bg-[hsl(var(--error-bg))]">
      <AlertTriangle className="h-6 w-6 text-[hsl(var(--error))]" aria-hidden="true" />
    </div>
    <p className="font-sans text-base font-semibold text-foreground">Could not load {what}</p>
    <p className="mt-1 max-w-xl text-sm text-muted-foreground">{message}</p>
    <Button variant="outline" className="mt-4" onClick={onRetry}>
      <RefreshCw /> Retry
    </Button>
  </div>
);

export const LoadingBlock: React.FC<{ text?: string }> = ({ text = 'Loading' }) => (
  <div className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-muted-foreground">
    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {text}
  </div>
);

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open, onOpenChange, title, children, confirmLabel, destructive, busy, onConfirm,
}) => (
  <AlertDialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="space-y-2 text-sm text-muted-foreground">{children}</div>
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
        <AlertDialogAction
          disabled={busy}
          className={destructive ? buttonVariants({ variant: 'destructive' }) : undefined}
          onClick={(e) => { e.preventDefault(); onConfirm(); }}
        >
          {busy && <Loader2 className="animate-spin" />}
          {confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
);

export interface RowAction { label: string; onSelect: () => void; destructive?: boolean }

export const RowActions: React.FC<{ label: string; actions: RowAction[] }> = ({ label, actions }) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="ghost" size="icon-sm" aria-label={label}>
        <MoreHorizontal />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      {actions.map((a) => (
        <DropdownMenuItem
          key={a.label}
          onSelect={a.onSelect}
          className={a.destructive ? 'text-[hsl(var(--error))] focus:text-[hsl(var(--error))]' : undefined}
        >
          {a.label}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

export function statusActions(current: string, ask: (next: GoogleAdsEntityStatus) => void): RowAction[] {
  return [
    ...(current === 'ENABLED' ? [{ label: 'Pause', onSelect: () => ask('PAUSED') }] : [{ label: 'Enable', onSelect: () => ask('ENABLED') }]),
    { label: 'Remove', onSelect: () => ask('REMOVED'), destructive: true },
  ];
}

export interface ReportState<K extends keyof GoogleAdsReportRows> {
  data: GoogleAdsReport<K> | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useGoogleAdsReport<K extends keyof GoogleAdsReportRows>(
  workspaceId: string, kind: K, days: number, enabled: boolean, limit = REPORT_ROW_LIMIT,
): ReportState<K> {
  const [data, setData] = useState<GoogleAdsReport<K> | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) { setData(null); setLoading(false); setError(null); return; }
    let live = true;
    setLoading(true);
    setError(null);
    googleAdsService.report(workspaceId, kind, days, limit)
      .then((res) => { if (live) setData(res); })
      .catch((e: unknown) => { if (live) { setData(null); setError(errorSentence(e)); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [workspaceId, kind, days, enabled, limit, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, loading, error, reload };
}

export function useAdsMutation(onDone: () => void) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (change: () => Promise<unknown>, success: string): Promise<boolean> => {
    setBusy(true);
    try {
      await change();
      toast({ title: success });
      onDone();
      return true;
    } catch (e) {
      const unknown = isOutcomeUnknown(e);
      toast({ title: unknown ? 'Outcome unknown' : 'Change not applied', description: errorSentence(e), variant: 'destructive' });
      if (unknown) onDone();
      return false;
    } finally {
      setBusy(false);
    }
  }, [toast, onDone]);
  return { busy, run };
}

const NOTICE_TONE = {
  success: { box: 'border-[hsl(var(--success)/0.25)] bg-[hsl(var(--success-bg))]', icon: 'text-[hsl(var(--success))]', Icon: CheckCircle2 },
  warning: { box: 'border-[hsl(var(--warning)/0.25)] bg-[hsl(var(--warning-bg))]', icon: 'text-[hsl(var(--warning))]', Icon: AlertTriangle },
  error: { box: 'border-[hsl(var(--error)/0.25)] bg-[hsl(var(--error-bg))]', icon: 'text-[hsl(var(--error))]', Icon: XCircle },
} as const;

export type NoticeTone = keyof typeof NOTICE_TONE;

export const Notice: React.FC<{ tone: NoticeTone; title: string; children?: React.ReactNode; action?: React.ReactNode }> = ({
  tone, title, children, action,
}) => {
  const t = NOTICE_TONE[tone];
  return (
    <div role={tone === 'success' ? 'status' : 'alert'} className={cn('flex flex-wrap items-start justify-between gap-3 rounded-md border p-3', t.box)}>
      <div className="flex min-w-0 items-start gap-2.5">
        <t.Icon className={cn('mt-0.5 h-4 w-4 shrink-0', t.icon)} aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          {children && <div className="space-y-1 text-sm text-muted-foreground">{children}</div>}
        </div>
      </div>
      {action}
    </div>
  );
};
