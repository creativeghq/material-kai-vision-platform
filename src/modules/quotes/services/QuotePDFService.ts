import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';

export interface PDFGenerationResult {
  success: boolean;
  quote_number?: string;
  pdf_url?: string;
  pdf_storage_path?: string;
  error?: string;
}

export interface PDFStatus {
  pdf_generation_status: string | null;
  pdf_storage_path: string | null;
  pdf_generated_at: string | null;
  quote_number: string | null;
}

class QuotePDFService {
  /**
   * Trigger PDF generation for a quote via the edge function
   */
  async generatePDF(quoteId: string, regenerate = false): Promise<PDFGenerationResult> {
    const { data, error } = await supabase.functions.invoke('generate-quote-pdf', {
      body: { quote_id: quoteId, regenerate },
    });

    if (error) {
      return { success: false, error: await edgeErrorMessage(error) };
    }

    return data as PDFGenerationResult;
  }

  /** Signed URL of the quote's current server PDF; the renderer re-renders only when the quote changed. */
  async refreshPDFUrl(quoteId: string): Promise<string | null> {
    const result = await this.generatePDF(quoteId);
    return result.success ? result.pdf_url ?? null : null;
  }

  /** Save the quote's server PDF to the user's device. */
  async savePDF(quoteId: string, quoteNumber?: string | null): Promise<PDFGenerationResult & { filename?: string }> {
    const result = await this.generatePDF(quoteId);
    if (!result.success || !result.pdf_url) {
      return { success: false, error: result.error || 'The quote PDF could not be generated.' };
    }
    const response = await fetch(result.pdf_url);
    if (!response.ok) return { success: false, error: `PDF download failed (${response.status}).` };
    const blobUrl = URL.createObjectURL(await response.blob());
    const filename = `quote-${result.quote_number || quoteNumber || quoteId.slice(0, 8)}.pdf`;
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    return { ...result, filename };
  }

  /**
   * Check PDF generation status
   */
  async getGenerationStatus(quoteId: string): Promise<PDFStatus | null> {
    const { data } = await supabase
      .from('quotes')
      .select('pdf_generation_status, pdf_storage_path, pdf_generated_at, quote_number')
      .eq('id', quoteId)
      .single();

    return data as PDFStatus | null;
  }

  /**
   * Download PDF by opening a signed URL in a new tab
   */
  async downloadPDF(quoteId: string): Promise<boolean> {
    const url = await this.refreshPDFUrl(quoteId);
    if (url) {
      window.open(url, '_blank');
      return true;
    }
    return false;
  }

  /**
   * Save item prices and recalculate quote totals
   */
  async saveItemPrices(
    quoteId: string,
    items: { id: string; unit_price: number; discounted_price?: number | null; gross_unit_price?: number | null }[],
    vatRate: number,
  ): Promise<{ success: boolean; error?: string }> {
    // ONE statement, ONE transaction, and the totals come back DERIVED.
    // This used to update quote_items in a loop and then compute subtotal / cash discount /
    // VAT / grand total in TypeScript. Two things were wrong with that:
    //  - finding 19: the first failing item `return`ed mid-loop, leaving earlier lines
    //    repriced, later lines stale, and the quotes totals row untouched. No transaction,
    //    no rollback, and the operator could not tell how far it got.
    const { data, error } = await supabase.rpc('reprice_quote_items', {
      p_quote_id: quoteId,
      p_items: items.map((i) => ({
        id: i.id,
        unit_price: i.unit_price,
        discounted_price: i.discounted_price ?? null,
        gross_unit_price: i.gross_unit_price ?? null,
      })),
      p_vat_rate: vatRate,
    });

    if (error) {
      return { success: false, error: `Failed to save quote pricing: ${error.message}` };
    }
    if (!data || (Array.isArray(data) && data.length === 0)) {
      return { success: false, error: 'Quote pricing saved nothing — the quote may have been deleted.' };
    }

    return { success: true };
  }
}

export const quotePDFService = new QuotePDFService();
