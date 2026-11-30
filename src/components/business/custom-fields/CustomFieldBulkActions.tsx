import React, { useMemo, useState } from 'react';
import { Download, PencilLine } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { roleHasCapability, type Capability } from '@/auth/roleCapabilities';
import type { CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { useRecordCustomFields } from '@/hooks/useCustomFieldDefinitions';
import { customFieldsService, type CustomFieldBulkResult, type CustomFieldDefinition } from '@/services/customFieldsService';
import { toCsv } from '@/utils/csv';
import { todayLocalISO } from '@/utils/datetime';
import { CustomFieldInput } from './CustomFieldInput';
import { formatCustomValue, isEmptyCustomValue } from './customFieldDisplay';
import { resolveReferences } from './referenceLookup';

function downloadCsv(filename: string, rows: readonly (readonly unknown[])[]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export interface ExportColumn<T> { label: string; value: (row: T) => unknown }

interface Props<T extends { id: string }> {
  recordType: CustomFieldRecordType;
  /** The selected rows, already loaded on the page. */
  rows: T[];
  nameOf: (row: T) => string;
  /** The list's own columns, written before the custom ones. */
  exportColumns: ExportColumn<T>[];
  exportName: string;
  onDone: () => void;
}

/** "Set field" and "Export" for a list selection. Both go through the server, so access rules hold. */
export function CustomFieldBulkActions<T extends { id: string }>({ recordType, rows, nameOf, exportColumns, exportName, onDone }: Props<T>) {
  const { toast } = useToast();
  const { workspaceRole, isPlatformOperator } = useWorkspace();
  const { workspaceId, definitions } = useRecordCustomFields(recordType);
  const can = (cap: string | null) => !cap || isPlatformOperator || roleHasCapability(workspaceRole, cap as Capability);

  const writable = useMemo(
    () => definitions.filter((d) => d.access === 'everyone' || can(d.write_capability)).sort((a, b) => a.sort_order - b.sort_order),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [definitions, workspaceRole, isPlatformOperator],
  );
  const readable = useMemo(
    () => definitions.filter((d) => d.access === 'everyone' || can(d.read_capability)).sort((a, b) => a.sort_order - b.sort_order),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [definitions, workspaceRole, isPlatformOperator],
  );

  const [open, setOpen] = useState(false);
  const [fieldId, setFieldId] = useState('');
  const [value, setValue] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CustomFieldBulkResult | null>(null);
  const field = writable.find((d) => d.id === fieldId);
  const names = useMemo(() => new Map(rows.map((r) => [r.id, nameOf(r)])), [rows, nameOf]);

  const openDialog = () => { setFieldId(''); setValue(null); setResult(null); setOpen(true); };

  const apply = async () => {
    if (!field) return;
    setBusy(true);
    try {
      const res = await customFieldsService.bulkSet(recordType, rows.map((r) => r.id), field.field_key, isEmptyCustomValue(value) ? null : value);
      setResult(res);
      if (res.updated > 0) onDone();
      if (res.refused.length === 0) {
        toast({ title: `${isEmptyCustomValue(value) ? 'Cleared' : 'Set'} ${field.label} on ${res.updated} record${res.updated === 1 ? '' : 's'}` });
        setOpen(false);
      }
    } catch (err) {
      toast({ title: `Could not set ${field.label}`, description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const exportRows = async () => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      const values = await customFieldsService.valuesForRecords(recordType, rows.map((r) => r.id));
      const refs: Record<string, Set<string>> = {};
      for (const d of readable) {
        if (d.storage_kind !== 'reference' || !d.config.reference_target) continue;
        const set = (refs[d.config.reference_target] ??= new Set());
        for (const r of rows) {
          const v = values[r.id]?.[d.field_key];
          for (const id of Array.isArray(v) ? v : v ? [v] : []) set.add(String(id));
        }
      }
      const labels: Record<string, string> = Object.assign({}, ...(await Promise.all(
        Object.entries(refs).filter(([, s]) => s.size).map(([t, s]) => resolveReferences(workspaceId, t as never, [...s]).catch(() => ({}))),
      )));
      const cell = (d: CustomFieldDefinition, v: unknown) => (isEmptyCustomValue(v) ? '' : formatCustomValue(d, v, { referenceLabels: labels }));
      downloadCsv(`${exportName}-${todayLocalISO()}.csv`, [
        [...exportColumns.map((c) => c.label), ...readable.map((d) => d.label)],
        ...rows.map((r) => [
          ...exportColumns.map((c) => c.value(r) ?? ''),
          ...readable.map((d) => cell(d, values[r.id]?.[d.field_key])),
        ]),
      ]);
    } catch (err) {
      toast({ title: 'Export failed', description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {writable.length > 0 && (
        <Button variant="outline" size="sm" disabled={busy} onClick={openDialog}><PencilLine className="mr-1 h-4 w-4" />Set field</Button>
      )}
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void exportRows()}><Download className="mr-1 h-4 w-4" />Export</Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Set a field on {rows.length} record{rows.length === 1 ? '' : 's'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <FormField label="Field">
              <Select value={fieldId} onValueChange={(v) => { setFieldId(v); setValue(null); setResult(null); }}>
                <SelectTrigger><SelectValue placeholder="Choose a field" /></SelectTrigger>
                <SelectContent>{writable.map((d) => <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            {field && workspaceId && (
              <FormField label="Value" hint="Leave it empty to clear the field on every selected record.">
                <CustomFieldInput def={field} value={value} workspaceId={workspaceId} onChange={(next) => setValue(next)} />
              </FormField>
            )}
            {result && result.refused.length > 0 && (
              <div className="rounded-md border border-hairline bg-surface-sunken p-3 text-sm">
                <p className="font-medium">Set on {result.updated}; {result.refused.length} refused:</p>
                <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-xs text-muted-foreground">
                  {result.refused.map((r) => <li key={r.id}><span className="text-foreground">{names.get(r.id) ?? r.id}</span> · {r.message}</li>)}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>{result ? 'Close' : 'Cancel'}</Button>
            <Button disabled={!field || busy} onClick={() => void apply()}>Apply to {rows.length}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
