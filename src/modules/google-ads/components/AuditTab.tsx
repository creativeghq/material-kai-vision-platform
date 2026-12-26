import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Loader2 } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { HubEmptyState, HubLead } from '@/components/core/hub';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

import {
  GOOGLE_ADS_AUDIT_STATUS_LABELS, type GoogleAdsAuditStatus, type GoogleAdsControlResult, type GoogleAdsControlState,
} from '../audit';
import { errorSentence, googleAdsService, type GoogleAdsAudit, type GoogleAdsAuditCategory } from '../services/googleAdsService';
import {
  LoadError, LoadingBlock, NotConnected, WindowSelect, enumLabel, isUsable, type GoogleAdsTabContext, type WindowValue,
} from './shared';

const STATE: Record<GoogleAdsControlState, { label: string; variant: 'success' | 'error' | 'warning' | 'neutral' }> = {
  pass: { label: 'Pass', variant: 'success' },
  fail: { label: 'Fail', variant: 'error' },
  unknown: { label: 'Unknown', variant: 'warning' },
  not_applicable: { label: 'Not Applicable', variant: 'neutral' },
};

const AUDIT_VARIANT: Record<GoogleAdsAuditStatus, 'success' | 'warning' | 'neutral'> = {
  graded: 'success', provisional: 'warning', insufficient_evidence: 'neutral',
};

const SEVERITY_VARIANT: Record<string, 'high' | 'medium' | 'low'> = { critical: 'high', high: 'high', medium: 'medium' };

const tally = (controls: GoogleAdsControlResult[], state: GoogleAdsControlState) => controls.filter((c) => c.state === state).length;

export const AuditTab: React.FC<{ ctx: GoogleAdsTabContext }> = ({ ctx }) => {
  const usable = isUsable(ctx.connection);
  const { toast } = useToast();
  const [windowDays, setWindowDays] = useState<WindowValue>('30');
  const [audit, setAudit] = useState<GoogleAdsAudit | null>(null);
  const [categories, setCategories] = useState<GoogleAdsAuditCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAudit(await googleAdsService.latestAudit(ctx.workspaceId));
    } catch (e) {
      setError(errorSentence(e));
    } finally {
      setLoading(false);
    }
  }, [ctx.workspaceId]);

  useEffect(() => { void load(); }, [load]);

  const runAudit = async () => {
    setRunning(true);
    try {
      const fresh = await googleAdsService.runAudit(ctx.workspaceId, Number(windowDays));
      setAudit(fresh);
      setCategories(fresh.categories ?? []);
      setError(null);
      toast({ title: 'Audit finished', description: `Coverage ${formatNumber(fresh.coverage, { maxDecimals: 1 })}%.` });
    } catch (e) {
      toast({ title: 'The audit did not run', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const groups = useMemo(() => {
    const controls = audit?.controls ?? [];
    const order = [...new Set([...categories.map((c) => c.category), ...controls.map((c) => c.category)])];
    return order
      .map((category) => ({
        category,
        label: categories.find((c) => c.category === category)?.label ?? enumLabel(category),
        controls: controls.filter((c) => c.category === category),
      }))
      .filter((g) => g.controls.length > 0);
  }, [audit, categories]);

  if (!usable) return <NotConnected ctx={ctx} />;

  const runControls = (
    <div className="flex flex-wrap items-center gap-2">
      <WindowSelect value={windowDays} onChange={setWindowDays} />
      <Button disabled={running} onClick={() => { void runAudit(); }}>
        {running ? <Loader2 className="animate-spin" /> : <ClipboardCheck />} Run audit
      </Button>
    </div>
  );

  if (loading) return <LoadingBlock text="Loading the latest audit" />;
  if (error) return <Card><LoadError what="the latest audit" message={error} onRetry={() => { void load(); }} /></Card>;

  if (!audit) {
    return (
      <Card>
        <HubEmptyState
          icon={ClipboardCheck}
          title="No audit yet"
          description="An audit checks the account against a fixed list of controls: conversion tracking, wasted spend, negatives, impression share and ad quality."
          action={runControls}
        />
      </Card>
    );
  }

  const controls = audit.controls;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant={AUDIT_VARIANT[audit.status] ?? 'neutral'}>{GOOGLE_ADS_AUDIT_STATUS_LABELS[audit.status] ?? enumLabel(audit.status)}</Badge>
          <span>
            Ran {formatDate(audit.created_at, { withTime: true })}
            {audit.window_days ? ` over the last ${audit.window_days} complete days` : ''}
          </span>
        </div>
        {runControls}
      </div>

      <HubLead
        lead={{
          label: 'Health',
          value: audit.health == null ? 'Not Graded' : `${formatNumber(audit.health, { maxDecimals: 1 })}%`,
          note: audit.health == null
            ? 'Not enough evidence to grade.'
            : audit.status === 'provisional' ? 'Provisional: some controls could not be read.' : undefined,
          help: 'The weighted share of controls that pass, counting only controls with a verdict.',
        }}
        figures={[
          {
            label: 'Coverage',
            value: `${formatNumber(audit.coverage, { maxDecimals: 1 })}%`,
            help: 'How much of the audit reached a verdict. An unknown control lowers coverage, never health.',
          },
          {
            label: 'Pass',
            value: tally(controls, 'pass'),
            help: 'Audit controls the account met in this run.',
          },
          {
            label: 'Fail',
            value: tally(controls, 'fail'),
            help: 'Audit controls the account did not meet in this run. Each is listed below with its finding.',
          },
          {
            label: 'Unknown',
            value: tally(controls, 'unknown'),
            note: 'Could not be read; neither a pass nor a fail.',
            help: 'Audit controls whose data could not be read from Google Ads in this run. They lower coverage, not health.',
          },
          {
            label: 'Not Applicable',
            value: tally(controls, 'not_applicable'),
            help: 'Audit controls that do not apply to this account, for example a Search check on an account with no enabled Search campaign, or no spend in the window.',
          },
        ]}
      />

      {groups.map((group) => (
        <Card key={group.category}>
          <CardHeader>
            <CardTitle>{group.label}</CardTitle>
            <CardDescription>
              {tally(group.controls, 'pass')} pass · {tally(group.controls, 'fail')} fail · {tally(group.controls, 'unknown')} unknown
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y divide-hairline">
              {group.controls.map((control) => {
                const state = STATE[control.state] ?? STATE.unknown;
                return (
                  <li key={control.key} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                    <div className="flex shrink-0 items-center gap-1.5 sm:w-44">
                      <Badge variant={state.variant}>{state.label}</Badge>
                      <Badge variant={SEVERITY_VARIANT[control.severity] ?? 'low'}>{enumLabel(control.severity)}</Badge>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-foreground">{control.label}</p>
                      <p className="text-sm text-muted-foreground">{control.finding}</p>
                      {control.examples.length > 0 && (
                        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                          {control.examples.map((example) => <li key={example}>{example}</li>)}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
};
