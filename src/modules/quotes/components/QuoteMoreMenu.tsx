/** QuoteMoreMenu — Preview and Download both show the server-rendered quote PDF; children are further menu items. */

import React, { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { quotePDFService } from '../services/QuotePDFService';
import { trackQuoteDownload } from '@/services/quoteAnalyticsService';
import { getErrorMessage } from '@/utils/errorText';

interface QuoteMoreMenuProps {
  quoteId: string;
  quoteNumber?: string | null;
  /** Called when the user clicks "Preview" — defaults to opening the preview page. */
  onPreview?: () => void;
  /** Who is downloading — used for analytics attribution. */
  viewContext?: 'customer' | 'admin';
  hasPdf: boolean;
  children?: React.ReactNode;
}

export const QuoteMoreMenu: React.FC<QuoteMoreMenuProps> = ({
  quoteId,
  quoteNumber,
  onPreview,
  viewContext = 'customer',
  hasPdf,
  children,
}) => {
  const { toast } = useToast();
  const [generating, setGenerating] = useState(false);

  const handlePreview = () => {
    if (onPreview) {
      onPreview();
    } else {
      window.open(`/quotes/${quoteId}/preview`, '_blank');
    }
  };

  const handleDownloadPDF = async () => {
    setGenerating(true);
    try {
      const result = await quotePDFService.savePDF(quoteId, quoteNumber);
      if (!result.success) {
        toast({ title: 'PDF download failed', description: result.error, variant: 'destructive' });
        return;
      }
      trackQuoteDownload(quoteId, 'server_pdf', viewContext);
      toast({ title: 'PDF downloaded', description: result.filename });
    } catch (err) {
      toast({
        title: 'PDF download failed',
        description: getErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <HubMoreMenu busy={generating}>
      {hasPdf && <DropdownMenuItem onSelect={handlePreview}><Eye />Preview</DropdownMenuItem>}
      {hasPdf && (
        <DropdownMenuItem onSelect={() => void handleDownloadPDF()} disabled={generating}>
          <Download />{generating ? 'Preparing…' : 'Download PDF'}
        </DropdownMenuItem>
      )}
      {children}
    </HubMoreMenu>
  );
};
