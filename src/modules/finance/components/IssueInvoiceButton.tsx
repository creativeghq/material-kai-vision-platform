// Issue-invoice button for the quote admin page. Renders when the quote is in
// 'accepted' status AND the built-in Payments provider is active (no ERP
// an ERP module winning the invoice-provider lookup — see
// useInvoiceProvider). When an ERP wins, this button hides for new quotes,
// since the ERP module's own button takes over.
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Receipt, ExternalLink } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { financeService } from '@/modules/finance/services/financeService';
import { useInvoiceProvider } from '@/modules/payments/services/invoiceProviderService';

interface Props {
  quoteId: string;
  quoteStatus: string;
}

export const IssueInvoiceButton: React.FC<Props> = ({ quoteId, quoteStatus }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const provider = useInvoiceProvider();
  const [existingInvoiceId, setExistingInvoiceId] = useState<string | null>(null);
  const [existingNumber, setExistingNumber] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void check();
  }, [quoteId]);

  const check = async () => {
    const { data } = await supabase
      .from('invoices')
      .select('id, display_number, internal_number')
      .eq('quote_id', quoteId)
      .not('status', 'eq', 'void')
      .limit(1)
      .maybeSingle();
    setExistingInvoiceId(data?.id ?? null);
    setExistingNumber(data?.display_number || data?.internal_number || null);
  };

  if (quoteStatus !== 'accepted' && !existingInvoiceId) return null;

  // An existing internal invoice (created before an ERP was enabled, or in a
  // workspace where the built-in provider was active when issued) always gets
  // an "Open invoice" link — we don't hide history.
  if (existingInvoiceId) {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => navigate(`/finance/invoices/${existingInvoiceId}`)}
      >
        <Receipt className="h-4 w-4 mr-1" /> {existingNumber ? `Invoice ${existingNumber}` : 'Open Invoice'} <ExternalLink className="ml-1 h-3 w-3" />
      </Button>
    );
  }

  // Provider gate: when an ERP module wins, hide the issue button for new
  // quotes. The ERP module's own button is the active
  // surface for creating an invoice. provider===null = still loading; we
  // render nothing until we know, to avoid flicker.
  if (!provider || provider.isErp) return null;

  const handleIssue = async () => {
    try {
      setBusy(true);
      const result = await financeService.issueInvoiceFromQuote(quoteId, { issueNow: true });
      toast({ title: 'Invoice issued', description: invoiceDisplayNumber(result.invoice) });
      navigate(`/finance/invoices/${result.invoice_id}`);
    } catch (err: any) {
      toast({ title: 'Issue failed', description: err?.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size="sm" onClick={handleIssue} disabled={busy}>
      {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Receipt className="h-4 w-4 mr-1" />}
      Issue Invoice
    </Button>
  );
};
