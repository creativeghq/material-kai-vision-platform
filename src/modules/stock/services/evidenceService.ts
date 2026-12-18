/**
 * Proof of delivery, goods-receipt inspection and the claim it produces (#424, #440).
 *
 * Deliberately NOT wired to invoicing: stamping an invoice on delivery or pick completion puts the
 * myDATA filing downstream of a driver's phone on a flaky network, which is anti-regression rule
 * 4's create-then-stamp pair with a mobile signal in the middle.
 */
import { supabase } from '@/integrations/supabase/client';

import type {
  DeliveryProof, ReceiptInspection, DeliveryOutcome, Disposition, ClaimResolution,
} from '@/modules/stock/evidenceRules';

export type {
  DeliveryOutcome, Disposition, ClaimResolution, DeliveryProof, ReceiptInspection,
} from '@/modules/stock/evidenceRules';
export {
  DELIVERY_OUTCOME_LABEL, DISPOSITION_LABEL, CLAIM_RESOLUTION_LABEL,
  deliveryFellShort, outcomeNeedsPhoto, inspectionStartsClaim, quantitiesAgree,
} from '@/modules/stock/evidenceRules';

export interface EvidencePhoto {
  id: string;
  subject: 'delivery_proof' | 'receipt_inspection' | 'inbound_document';
  subject_id: string;
  storage_bucket: string;
  storage_object_path: string;
  caption: string | null;
  taken_at: string;
}

const EVIDENCE_BUCKET = 'pdf-documents';

export interface SupplierClaim {
  id: string;
  workspace_id: string;
  supplier_company_id: string | null;
  order_id: string | null;
  inspection_id: string | null;
  status: 'draft' | 'submitted' | 'accepted' | 'rejected' | 'written_off';
  resolution: ClaimResolution | null;
  claimed_amount: number | null;
  settled_amount: number | null;
  reference: string | null;
}

export const evidenceService = {
  async proofsForOrder(orderId: string): Promise<DeliveryProof[]> {
    const { data, error } = await supabase
      .from('delivery_proofs')
      .select('*')
      .eq('order_id', orderId)
      .order('delivered_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as DeliveryProof[];
  },

  async proofsForNote(noteId: string): Promise<DeliveryProof[]> {
    const { data, error } = await supabase
      .from('delivery_proofs')
      .select('*')
      .eq('delivery_note_id', noteId)
      .order('delivered_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as DeliveryProof[];
  },

  /** Uploads first, so the record never points at a picture that did not arrive. */
  async upload(workspaceId: string, file: Blob): Promise<string> {
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `delivery-evidence/${workspaceId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from(EVIDENCE_BUCKET)
      .upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (error) throw error;
    return path;
  },

  async recordNoteProof(p: {
    noteId: string; outcome: DeliveryOutcome; recipientName: string | null; notes: string | null;
    signaturePath: string | null; photoPaths: string[]; clientToken: string;
  }): Promise<void> {
    const { error } = await supabase.rpc('record_delivery_proof', {
      p_note: p.noteId, p_outcome: p.outcome, p_recipient_name: p.recipientName, p_notes: p.notes,
      p_signature_path: p.signaturePath, p_photo_paths: p.photoPaths, p_client_token: p.clientToken,
    });
    if (error) throw error;
  },

  async attachPhotos(p: { workspaceId: string; subject: EvidencePhoto['subject']; subjectId: string; paths: string[] }): Promise<void> {
    if (p.subject === 'inbound_document') {
      const { error } = await supabase.rpc('attach_inbound_photos', { p_doc: p.subjectId, p_photo_paths: p.paths });
      if (error) throw error;
      return;
    }
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('evidence_photos').insert(p.paths.map((path) => ({
      workspace_id: p.workspaceId, subject: p.subject, subject_id: p.subjectId,
      storage_bucket: EVIDENCE_BUCKET, storage_object_path: path, taken_by: auth?.user?.id ?? null,
    })));
    if (error) throw error;
  },

  async signedUrl(path: string): Promise<string> {
    const { data, error } = await supabase.storage.from(EVIDENCE_BUCKET).createSignedUrl(path, 3600);
    if (error) throw error;
    return data.signedUrl;
  },

  async recordProof(p: {
    workspaceId: string;
    orderId?: string | null;
    deliveryNoteId?: string | null;
    outcome: DeliveryOutcome;
    recipientName?: string | null;
    notes?: string | null;
  }) {
    const { data: auth } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('delivery_proofs').insert({
      workspace_id: p.workspaceId,
      order_id: p.orderId ?? null,
      delivery_note_id: p.deliveryNoteId ?? null,
      outcome: p.outcome,
      recipient_name: p.recipientName ?? null,
      notes: p.notes ?? null,
      driver_user_id: auth?.user?.id ?? null,
    }).select('*').single();
    if (error) throw error;
    return data as DeliveryProof;
  },

  async photosFor(subject: EvidencePhoto['subject'], subjectId: string): Promise<EvidencePhoto[]> {
    const { data, error } = await supabase
      .from('evidence_photos')
      .select('*')
      .eq('subject', subject)
      .eq('subject_id', subjectId)
      .order('taken_at');
    if (error) throw error;
    return (data ?? []) as EvidencePhoto[];
  },

  async inspectionsForOrder(orderId: string): Promise<ReceiptInspection[]> {
    const { data, error } = await supabase
      .from('receipt_inspections')
      .select('*')
      .eq('order_id', orderId)
      .order('inspected_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as ReceiptInspection[];
  },

  async recordInspection(i: {
    workspaceId: string;
    orderId: string;
    orderItemId?: string | null;
    received: number | null;
    accepted: number | null;
    rejected: number | null;
    disposition?: Disposition | null;
    notes?: string | null;
  }) {
    const { data: auth } = await supabase.auth.getUser();
    const { data, error } = await supabase.from('receipt_inspections').insert({
      workspace_id: i.workspaceId,
      order_id: i.orderId,
      order_item_id: i.orderItemId ?? null,
      received_quantity: i.received,
      accepted_quantity: i.accepted,
      rejected_quantity: i.rejected,
      disposition: i.disposition ?? null,
      notes: i.notes ?? null,
      inspected_by: auth?.user?.id ?? null,
    }).select('*').single();
    if (error) throw error;
    return data as ReceiptInspection;
  },

  async claimsForOrder(orderId: string): Promise<SupplierClaim[]> {
    const { data, error } = await supabase
      .from('supplier_claims')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as SupplierClaim[];
  },

  /**
   * Raise the claim the inspection exists to produce.
   *
   * `write_off` is a real resolution and a distinct one: it records US absorbing it, which is what
   * stops a silent absorption looking like a settled claim.
   */
  async raiseClaim(c: {
    workspaceId: string;
    orderId: string;
    inspectionId: string;
    supplierCompanyId?: string | null;
    claimedAmount?: number | null;
    resolution?: ClaimResolution | null;
  }) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('supplier_claims').insert({
      workspace_id: c.workspaceId,
      order_id: c.orderId,
      inspection_id: c.inspectionId,
      supplier_company_id: c.supplierCompanyId ?? null,
      claimed_amount: c.claimedAmount ?? null,
      resolution: c.resolution ?? null,
      status: 'draft',
      created_by: auth?.user?.id ?? null,
    });
    if (error) throw error;
  },

  /** What this delivery weighs, so a lorry is not loaded to an unknown. */
  async deliveryWeight(orderId: string) {
    const { data, error } = await supabase.rpc('delivery_weight' as never, {
      p_order: orderId,
    } as never);
    if (error) throw error;
    return data as unknown as {
      status: 'complete' | 'partial' | 'no_lines' | 'not_found';
      weight_kg?: number; lines?: number; unweighed_lines?: number; reason: string;
    };
  },
};
