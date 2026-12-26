/** Where this customer stands, as derived by `get_customer_health`. Formats only, never re-decides. */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, FolderOpen, HelpCircle, Loader2, ShoppingCart, Wallet, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubIconTile, HubNotice, HubPanel } from '@/components/core/hub';

interface Signal {
  signal: string;
  label: string;
  status: string;
  value: number | string | null;
  previous: number | string | null;
  detail: string | null;
  severity: string;
}

/** Worst first. A strip that opens with what is fine buries the reason someone came to it. */
const ORDER: Record<string, number> = { attention: 0, watch: 1, good: 2, none: 3 };

/**
 * An unrecognised severity falls through to neutral — never to "good", which would read a shape
 * we do not understand as a clean bill of health.
 */
const TONE: Record<string, 'success' | 'warning' | 'error' | 'neutral'> = {
  good: 'success', watch: 'warning', attention: 'error', none: 'neutral',
};

const SEVERITY_LABEL: Record<string, string> = {
  attention: 'Needs Attention', watch: 'Watch', good: 'Fine', none: 'Nothing recorded',
};

const ICON: Record<string, LucideIcon> = {
  value: ShoppingCart, responsiveness: Clock, billing: Wallet, commitments: FolderOpen,
};

export const CustomerHealthStrip: React.FC<{ companyId: string; onOpenAccount: () => void }> = ({ companyId, onOpenAccount }) => {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Signal[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const { data, error: err } = await supabase.rpc('get_customer_health', { p_company_id: companyId });
    if (err) { setError(err.message); setRows([]); return; }
    const list = ((data ?? []) as Signal[]).slice()
      .sort((a, b) => (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9));
    setRows(list);
  }, [companyId]);

  useEffect(() => { void load(); }, [load]);

  if (rows === null) {
    return (
      <HubPanel title="How It Stands">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading this customer&apos;s signals…
        </p>
      </HubPanel>
    );
  }

  // A read that failed is UNKNOWN, not a healthy customer.
  if (error) {
    return (
      <HubPanel title="How It Stands">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Could not read this customer&apos;s signals: {error}
        </p>
      </HubPanel>
    );
  }

  if (rows.length === 0) return null;

  const noticed = rows[0].severity === 'attention' && rows[0].detail ? rows[0] : null;
  const rest = noticed ? rows.slice(1) : rows;

  return (
    <>
      {noticed && (
        <HubNotice
          label="JARVIS noticed"
          title={noticed.detail}
          action={noticed.signal === 'billing'
            ? <Button onClick={onOpenAccount}><Wallet className="h-4 w-4" />Open the account</Button>
            : noticed.signal === 'responsiveness'
              ? <Button onClick={() => navigate('/inbox')}><Clock className="h-4 w-4" />Open the inbox</Button>
              : undefined}
        />
      )}
      {rest.length > 0 && (
        <HubPanel title="How It Stands">
          <div className="-my-3">
            {rest.map((s) => (
              <div key={s.signal} className="flex items-start gap-3.5 border-b border-hairline py-3 last:border-b-0">
                <HubIconTile icon={ICON[s.signal] ?? HelpCircle} tone={s.severity === 'attention' ? 'attention' : 'neutral'} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium">{s.label}</span>
                    {s.severity !== 'none' && <Badge variant={TONE[s.severity] ?? 'neutral'}>{SEVERITY_LABEL[s.severity] ?? 'Unknown'}</Badge>}
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">{s.detail ?? '—'}</p>
                </div>
              </div>
            ))}
          </div>
        </HubPanel>
      )}
    </>
  );
};

export default CustomerHealthStrip;
