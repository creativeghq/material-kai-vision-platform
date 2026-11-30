/** Receiving a supplier's movement under ΨΔΑ Β1 (#621): what the warehouse may do next. Import-free. */

export type InboundReceiptState = 'awaiting' | 'recorded' | 'filing' | 'unclear' | 'confirmed' | 'rejected';

export interface InboundReceipt {
  state: InboundReceiptState;
  event_id?: string;
  event_type?: 'ConfirmOutcome' | 'Rejection';
  mark?: string | null;
  event_timestamp?: string;
  transmitted_at?: string | null;
  transmission_error?: string | null;
  rejection_reason?: string | null;
  issued_offline?: boolean;
}

export interface InboundMovementLine {
  line_number: number | null;
  item_code: string | null;
  item_description: string | null;
  quantity: number | null;
  measurement_unit: number | null;
}

export interface InboundMovement {
  id: string;
  issuer_name: string | null;
  issuer_vat: string | null;
  doc_type: string | null;
  series: string | null;
  aa: string | null;
  mark: string | null;
  issue_date: string | null;
  dispatch_date: string | null;
  vehicle_number: string | null;
  move_purpose: string | null;
  has_qr: boolean;
  cancelled: boolean;
  required: boolean;
  lines: InboundMovementLine[];
  receipt: InboundReceipt;
}

export const RECEIPT_STATE_LABEL: Record<InboundReceiptState, string> = {
  awaiting: 'Awaiting Receipt',
  recorded: 'Recorded, Not Filed',
  filing: 'Filing',
  unclear: 'AADE Answer Unclear',
  confirmed: 'Receipt Confirmed',
  rejected: 'Rejected',
};

export const RECEIPT_STATE_TONE: Record<InboundReceiptState, 'neutral' | 'warning' | 'info' | 'error' | 'success'> = {
  awaiting: 'neutral',
  recorded: 'warning',
  filing: 'info',
  unclear: 'error',
  confirmed: 'success',
  rejected: 'error',
};

export type ReceiptAction = 'confirm' | 'reject' | 'file' | 'discard' | 'check';

/** An unclear filing is checked with AADE, never resent: AADE may already hold it. */
export function receiptActions(m: Pick<InboundMovement, 'cancelled' | 'has_qr' | 'mark' | 'receipt'>): ReceiptAction[] {
  if (m.cancelled) return [];
  switch (m.receipt.state) {
    case 'awaiting': return m.has_qr || m.mark ? ['confirm', 'reject'] : [];
    case 'recorded': return ['file', 'discard'];
    case 'unclear': return ['check'];
    default: return [];
  }
}

export const REJECTION_REASON_MAX = 150;

export function documentLabel(m: Pick<InboundMovement, 'series' | 'aa' | 'mark'>): string {
  const no = [m.series, m.aa].filter(Boolean).join('-');
  return no || (m.mark ? `MARK ${m.mark}` : '—');
}
