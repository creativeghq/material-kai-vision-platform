import React, { useEffect, useState } from 'react';
import { timeAgo } from '@/utils/datetime';
import { Loader2, RefreshCw, Gauge, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/core/ui/card';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { userWebsitesService, type UserWebsite, type WebsiteHealth } from '@/services/userWebsitesService';
import { buildCheckInventory } from './seo/onPageChecks';
import { CheckInventoryList } from './seo/CheckInventoryList';
import { Link } from 'react-router-dom';
import { RunPrice } from './seo/RunPrice';


const scoreColor = (s: number | null) =>
  s == null ? 'text-muted-foreground'
    : s >= 90 ? 'text-[hsl(var(--delta-good))]'
    : s >= 50 ? 'text-primary'
    : 'text-[hsl(var(--error))]';

function Gauge100({ label, score }: { label: string; score: number | null }) {
  const s = score ?? 0;
  const ring = score == null ? 'stroke-muted' : s >= 90 ? 'stroke-[hsl(var(--delta-good))]' : s >= 50 ? 'stroke-primary' : 'stroke-[hsl(var(--error))]';
  const c = 2 * Math.PI * 26;
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-[72px] h-[72px]">
        <svg viewBox="0 0 60 60" className="w-full h-full -rotate-90">
          <circle cx="30" cy="30" r="26" fill="none" className="stroke-muted" strokeWidth="5" opacity="0.35" />
          <circle cx="30" cy="30" r="26" fill="none" className={ring} strokeWidth="5" strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={c - (s / 100) * c} />
        </svg>
        <span className={`absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums ${scoreColor(score)}`}>
          {score == null ? '—' : score}
        </span>
      </div>
      <span className="text-xs text-muted-foreground text-center">{label}</span>
    </div>
  );
}

/** Site Health tab — homepage Lighthouse (Core Web Vitals) + on-page issues. */
export const WebsiteHealthPanel: React.FC<{ website: UserWebsite }> = ({ website }) => {
  const { toast } = useToast();
  const [health, setHealth] = useState<WebsiteHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setHealth(await userWebsitesService.healthLatest(website.id)); }
    catch (e: any) { toast({ title: 'Could not load Site Health', description: e.message, variant: 'destructive' }); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [website.id]);

  const run = async () => {
    setRunning(true);
    try {
      await userWebsitesService.healthRun(website.id);
      toast({ title: 'Site Health checked' });
      load();
    } catch (e: any) {
      toast({ title: 'Audit failed', description: e.message, variant: 'destructive' });
    } finally { setRunning(false); }
  };

  if (loading) {
    return <Card className="dashboard-card"><CardContent className="flex items-center justify-center py-14"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></CardContent></Card>;
  }

  return (
    <div className="space-y-4">
      <Card className="dashboard-card">
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2"><Gauge className="w-4 h-4 text-primary" />Site Health</CardTitle>
            <CardDescription>
              Homepage Lighthouse (Core Web Vitals) + on-page audit.
              {health ? <> · last checked {timeAgo(health.created_at)}</> : null}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={run} disabled={running}>
            {running ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1" />}
            {health ? 'Re-Check' : 'Run Check'}<RunPrice websiteId={website.id} collector="site_audit" />
          </Button>
        </CardHeader>
        <CardContent>
          {!health ? (
            <div className="text-center py-8 text-sm text-muted-foreground">
              <NoneYet>No Site Health check yet. Run one to score the homepage — or the nightly audit will populate it.</NoneYet>
            </div>
          ) : health.status === 'error' ? (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-[hsl(var(--error-bg))] border border-[hsl(var(--error)/0.25)] text-xs">
              <AlertTriangle className="w-3.5 h-3.5 text-[hsl(var(--error))] mt-0.5 flex-shrink-0" />
              <span className="break-all">{health.error || 'Audit failed'}</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-6 justify-center sm:justify-start">
              {/* Every gauge is ALWAYS rendered. Hiding the Lighthouse three when they
                  were null is what made a broken Lighthouse call look like a design
                  choice: the request asked for `best-practices` where DataForSEO wants
                  `best_practices`, the whole task 40501'd, and all three scores were
                  NULL on every audit ever taken. A missing score now says so. */}
              <Gauge100 label="On-Page SEO" score={health.seo_score} />
              <Gauge100 label="Performance" score={health.perf_score} />
              <Gauge100 label="Accessibility" score={health.a11y_score} />
              <Gauge100 label="Best Practices" score={health.bp_score} />
              {health.perf_score == null && (
                <p className="max-w-[26ch] text-xs text-muted-foreground">
                  Lighthouse returned nothing on this audit, so speed and accessibility are
                  unknown — not zero. Re-check to fetch them.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── What was actually CHECKED ────────────────────────────────────────
          52 booleans have always been stored on every audit and none of them
          were ever shown. The panel listed failures only, so a clean audit
          rendered as an empty box — visually identical to an audit that never
          ran, and it never told anyone what had been verified. */}
      {health?.status === 'ok' && (() => {
        const inv = buildCheckInventory(health.onpage?.checks);
        if (inv.verdicts.length === 0) return null;
        return (
          <Card className="dashboard-card">
            <CardHeader>
              <CardTitle>What we checked</CardTitle>
              <CardDescription>
                {inv.passed} passed · {inv.failed} need attention. Failures are listed first in each
                group, with what the problem costs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <CheckInventoryList checks={health.onpage?.checks} />
              {inv.failed > 0 && (
                <Link className="text-xs text-primary hover:underline"
                  to={`/agent-hub?agent=kai&prompt=${encodeURIComponent(`On website ${website.url} (website_id ${website.id}), the homepage fails these on-page checks: ${inv.verdicts.filter((v) => !v.passed).map((v) => v.check.key).join(', ')}. Explain what to change and draft the exact fixes.`)}`}>
                  Ask JARVIS to fix the {inv.failed} failing check{inv.failed === 1 ? '' : 's'}
                </Link>
              )}
            </CardContent>
          </Card>
        );
      })()}

    </div>
  );
};

export default WebsiteHealthPanel;
