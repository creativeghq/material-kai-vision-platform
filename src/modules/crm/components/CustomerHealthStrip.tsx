/** Where this customer stands, as derived by `get_customer_health`. Formats only, never re-decides. */
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clock, FolderOpen, HelpCircle, Loader2, ShoppingCart, Wallet, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/core/ui/button';
import { HubFigures, HubNotice, type HubFigure } from '@/components/core/hub';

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

/** An unrecognised severity stays muted: never "good". */
const TONE: Record<string, HubFigure['tone']> = { good: 'default', watch: 'attention', attention: 'bad', none: 'muted' };

const SEVERITY_LABEL: Record<string, string> = { attention: 'Needs Attention', watch: 'Watch', good: 'Fine' };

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
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />Reading how this customer stands…
      </p>
    );
  }

  // A read that failed is UNKNOWN, not a healthy customer.
  if (error) {
    return (
      <p role="alert" className="flex items-start gap-2 text-sm text-muted-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        Could not read how this customer stands: {error}
      </p>
    );
  }

  if (rows.length === 0) return null;

  const noticed = rows[0].severity === 'attention' && rows[0].detail ? rows[0] : null;
  const rest = noticed ? rows.slice(1) : rows;

  return (
    <div className="space-y-6">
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
      <HubFigures
        aria-label="How this customer stands"
        figures={rest.map((s) => ({
          label: s.label,
          icon: ICON[s.signal] ?? HelpCircle,
          value: s.severity === 'none' ? '—' : SEVERITY_LABEL[s.severity] ?? 'Unknown',
          tone: TONE[s.severity] ?? 'muted',
          note: s.detail ?? undefined,
        }))}
      />
    </div>
  );
};

export default CustomerHealthStrip;
