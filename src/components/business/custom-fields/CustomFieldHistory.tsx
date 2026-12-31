import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, History } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { useCustomFieldDefinitions } from '@/hooks/useCustomFieldDefinitions';
import { customFieldsService, type CustomFieldChange, type CustomFieldDefinition } from '@/services/customFieldsService';
import { formatDate } from '@/utils/datetime';
import { formatCustomValue, isEmptyCustomValue } from './customFieldDisplay';
import { resolveReferences } from './referenceLookup';
import { useCustomFieldsSavedTick } from './CustomFieldsGateNotice';
import { NoneYet } from '@/components/core/hub/NoneYet';

const SOURCE_LABEL: Record<CustomFieldChange['source'], string> = {
  user: 'Someone', customer: 'The customer', system: 'Automatic',
};

/** Who changed which custom value and when. Loaded on first open; RLS hides restricted fields the viewer cannot read. */
export const CustomFieldHistory: React.FC<{ recordType: CustomFieldRecordType; recordId: string }> = ({ recordType, recordId }) => {
  const { workspaceId, definitions } = useCustomFieldDefinitions();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CustomFieldChange[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const tick = useCustomFieldsSavedTick(recordType, recordId);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    customFieldsService.history(recordType, recordId)
      .then((r) => { if (alive) { setRows(r); setFailed(false); } })
      .catch((err) => { console.error('[CustomFieldHistory] load failed', err); if (alive) { setRows([]); setFailed(true); } });
    return () => { alive = false; };
  }, [open, recordType, recordId, tick]);

  const byId = useMemo(() => new Map(definitions.map((d) => [d.id, d])), [definitions]);

  useEffect(() => {
    if (!workspaceId || !rows?.length) return;
    const want: Record<string, Set<string>> = { user: new Set() };
    for (const r of rows) {
      if (r.changed_by) want.user.add(r.changed_by);
      const d = byId.get(r.field_id);
      if (d?.storage_kind !== 'reference' || !d.config.reference_target) continue;
      const set = (want[d.config.reference_target] ??= new Set());
      for (const v of [r.old_value, r.new_value]) for (const id of Array.isArray(v) ? v : v ? [v] : []) set.add(String(id));
    }
    let alive = true;
    Promise.all(Object.entries(want).filter(([, s]) => s.size).map(([t, s]) => resolveReferences(workspaceId, t as never, [...s]).catch(() => ({}))))
      .then((maps) => { if (alive) setLabels(Object.assign({}, ...maps)); });
    return () => { alive = false; };
  }, [rows, byId, workspaceId]);

  const show = (d: CustomFieldDefinition | undefined, v: unknown) =>
    isEmptyCustomValue(v) ? 'empty' : d ? formatCustomValue(d, v, { referenceLabels: labels }) : String(v);

  return (
    <section className="rounded-md border border-hairline bg-card">
      <button type="button" onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 bg-surface-sunken px-4 py-2 text-left">
        <span className="inline-flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-muted-foreground" />Change History</span>
        <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="border-t border-hairline px-4 py-3">
          {rows === null ? <p className="text-xs text-muted-foreground">Loading…</p>
            : failed ? <p className="text-xs text-destructive">Could not load the change history.</p>
              : rows.length === 0 ? <p className="text-xs text-muted-foreground"><NoneYet>No custom field has been changed on this record yet.</NoneYet></p>
                : (
                  <ol className="space-y-2">
                    {rows.map((r) => {
                      const d = byId.get(r.field_id);
                      const who = r.changed_by ? (labels[r.changed_by] ?? SOURCE_LABEL.user) : SOURCE_LABEL[r.source];
                      return (
                        <li key={r.id} className="text-sm">
                          <span className="font-medium">{d?.label ?? r.field_key}</span>
                          <span className="text-muted-foreground"> · {show(d, r.old_value)} → </span>
                          <span>{show(d, r.new_value)}</span>
                          <div className="text-xs text-muted-foreground">{who} · {formatDate(r.changed_at, { withTime: true })}</div>
                        </li>
                      );
                    })}
                  </ol>
                )}
        </div>
      )}
    </section>
  );
};
