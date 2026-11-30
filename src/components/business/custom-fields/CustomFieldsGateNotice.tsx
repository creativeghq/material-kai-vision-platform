import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

import { cn } from '@/lib/utils';
import { CUSTOM_FIELD_GATE_LABELS, type CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { customFieldsService, type CustomFieldGateShortfall } from '@/services/customFieldsService';

export function customFieldGateLabel(gate: string, stageLabel?: string | null): string {
  if (gate.startsWith('before_stage:')) return `Before ${stageLabel ?? gate.slice('before_stage:'.length)}`;
  return CUSTOM_FIELD_GATE_LABELS[gate] ?? gate;
}

const SAVED_EVENT = 'custom-fields:saved';

export function announceCustomFieldsSaved(recordType: CustomFieldRecordType, recordId: string) {
  window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: { recordType, recordId } }));
}

/** A counter that moves each time this record's custom fields are saved anywhere on the page. */
export function useCustomFieldsSavedTick(recordType: CustomFieldRecordType, recordId: string): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const onSaved = (e: Event) => {
      const d = (e as CustomEvent<{ recordType: string; recordId: string }>).detail;
      if (d?.recordType === recordType && d.recordId === recordId) setTick((t) => t + 1);
    };
    window.addEventListener(SAVED_EVENT, onSaved);
    return () => window.removeEventListener(SAVED_EVENT, onSaved);
  }, [recordType, recordId]);
  return tick;
}

interface Props {
  recordType: CustomFieldRecordType;
  recordId: string;
  /** Anything that can move the record past a gate or fill a field; the notice re-reads when it changes. */
  watch?: unknown;
  className?: string;
}

/** "Missing required" for a record that passed a gate without the field — automatic paths are never refused. */
export const CustomFieldsGateNotice: React.FC<Props> = ({ recordType, recordId, watch, className }) => {
  const [rows, setRows] = useState<CustomFieldGateShortfall[]>([]);
  const tick = useCustomFieldsSavedTick(recordType, recordId);
  const watchKey = JSON.stringify(watch ?? null);

  useEffect(() => {
    let alive = true;
    customFieldsService.gateStatus(recordType, recordId)
      .then((r) => { if (alive) setRows(r); })
      .catch((err) => console.error('[CustomFieldsGateNotice] load failed', err));
    return () => { alive = false; };
  }, [recordType, recordId, watchKey, tick]);


  if (rows.length === 0) return null;
  return (
    <div role="status" className={cn('flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm', className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
      <div className="space-y-0.5">
        <p className="font-medium">Missing required fields</p>
        {rows.map((r) => (
          <p key={r.gate} className="text-xs text-muted-foreground">
            {customFieldGateLabel(r.gate, r.stage_label)}: {r.missing.join(', ')}
          </p>
        ))}
      </div>
    </div>
  );
};
