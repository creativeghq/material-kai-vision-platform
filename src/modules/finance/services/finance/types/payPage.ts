export interface PublicBankTransfer {
  beneficiary: string | null;
  accounts: Array<{ bank_name: string | null; iban: string; bic: string | null }>;
  revtag?: string | null;
}

export interface PublicPayLine {
  description: string;
  sku: string | null;
  unit: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  /** Discount AMOUNT on the line, as stored on invoice_items.discounted_price. */
  discount: number | null;
}

export interface PublicPayOtherTotals {
  withheld: number;
  fees: number;
  stamp_duty: number;
  other_taxes: number;
  deductions: number;
}

/** What the customer sees of a receipt: a state, never the checks. */
export interface PublicPaymentProof {
  id: string;
  created_at: string;
  file_name: string | null;
  state: 'checking' | 'checked' | 'received' | 'confirmed' | 'rejected';
}

export type PaymentProofCheckKey = 'amount' | 'currency' | 'beneficiary_iban' | 'beneficiary_name' | 'reference' | 'date' | 'status' | 'tamper';

export interface PaymentProofExtraction {
  is_bank_transfer_receipt: boolean;
  transfer_status: string;
  amount: number | null;
  currency: string | null;
  transfer_date: string | null;
  beneficiary_name: string | null;
  beneficiary_iban: string | null;
  payer_name: string | null;
  payer_iban: string | null;
  reference: string | null;
  bank_name: string | null;
  transaction_id: string | null;
  legibility: string;
  tamper_signals: string[];
}

export interface InvoicePaymentProof {
  id: string;
  invoice_id: string;
  created_at: string;
  file_name: string | null;
  storage_bucket: string;
  storage_object_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  note: string | null;
  status: 'submitted' | 'accepted' | 'rejected';
  reviewed_at: string | null;
  ai_status: 'pending' | 'checked' | 'failed' | 'skipped';
  ai_verdict: 'matches' | 'review' | 'not_a_receipt' | 'unreadable' | null;
  ai_extracted: PaymentProofExtraction | null;
  ai_checks: {
    checks: Array<{ key: PaymentProofCheckKey; result: 'ok' | 'warn' | 'fail' | 'missing'; detail: string }>;
    amount_kind: 'full' | 'deposit' | 'partial' | 'over' | null;
    bank_account_id: string | null;
  } | null;
  ai_error: string | null;
  /** Set once the order completed: the file is deleted, the record stays. */
  file_deleted_at: string | null;
  /** Derived: the payment booked from this receipt, if any. */
  payment_id: string | null;
  /** Derived: a bank-feed line settled money on this document. */
  bank_confirmed: boolean;
}

export interface PublicFiscalRecord {
  number: string | null;
  mark: string;
  uid: string | null;
  authentication_code: string | null;
  issued_at: string | null;
  provider_url: string | null;
  aade_url: string | null;
  provider_name: string | null;
  provider_website: string | null;
}
