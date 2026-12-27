import React, { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle, RefreshCw, XCircle } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { formatTime } from '@/utils/datetime';

interface Check { name: string; ok: boolean; detail: string }

const REFRESH_MS = 30_000;

/** Only what a browser can really test: that the database and the sign-in service answer. */
async function runChecks(): Promise<Check[]> {
  const started = performance.now();
  const [db, auth] = await Promise.all([
    supabase.from('workspaces').select('id').limit(1),
    supabase.auth.getUser(),
  ]);
  const ms = Math.round(performance.now() - started);
  return [
    { name: 'Database', ok: !db.error, detail: db.error ? db.error.message : `Answered in ${ms} ms` },
    { name: 'Sign-In', ok: !auth.error, detail: auth.error ? auth.error.message : 'Your session is valid' },
  ];
}

const HealthPage: React.FC = () => {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setChecks(await runChecks());
    } catch (e) {
      setChecks([{ name: 'Connection', ok: false, detail: e instanceof Error ? e.message : 'No answer' }]);
    } finally {
      setLastChecked(new Date());
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <PageHeader
        icon={Activity}
        title="System Health Status"
        subtitle={lastChecked ? `Last checked ${formatTime(lastChecked)}` : 'Checking now'}
        actions={<Button variant="outline" onClick={() => void refresh()} disabled={loading}><RefreshCw className="h-4 w-4" />Refresh</Button>}
      />
      <ul className="divide-y divide-hairline border-y border-hairline" aria-live="polite">
        {(checks ?? []).map((c) => (
          <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
            {c.ok ? <CheckCircle aria-hidden="true" className="h-5 w-5" /> : <XCircle aria-hidden="true" className="h-5 w-5 text-[hsl(var(--text-failed))]" />}
            <span className="font-medium">{c.name}</span>
            <span className="min-w-0 flex-1 break-words text-sm text-muted-foreground">{c.detail}</span>
            <Badge variant={c.ok ? 'success' : 'error'}>{c.ok ? 'Working' : 'Not Working'}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default HealthPage;
