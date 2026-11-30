import React, { useEffect, useMemo, useState } from 'react';

import { cn } from '@/lib/utils';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { roleHasCapability, type Capability } from '@/auth/roleCapabilities';
import { useCustomFieldDefinitions } from '@/hooks/useCustomFieldDefinitions';
import { customFieldsService, type CustomFieldDefinition } from '@/services/customFieldsService';
import { CustomFieldFactList } from './CustomFieldFacts';
import { formatCustomValue, isEmptyCustomValue } from './customFieldDisplay';
import { resolveReferences } from './referenceLookup';

interface Props { companyId?: string | null; contactId?: string | null; className?: string }

/**
 * The customer's fields marked "On Related Contact", shown on a deal, quote, order or invoice for
 * that party. Values come from custom_fields_for_records, so only what the viewer may read appears.
 */
export const RelatedPartyFields: React.FC<Props> = ({ companyId, contactId, className }) => {
  const { workspaceRole, isPlatformOperator } = useWorkspace();
  const { workspaceId, definitions } = useCustomFieldDefinitions();
  const [rows, setRows] = useState<Array<{ key: string; label: string; value: string }>>([]);

  const wanted = useMemo(() => {
    const can = (cap: string | null) => !cap || isPlatformOperator || roleHasCapability(workspaceRole, cap as Capability);
    const pick = (rt: 'company' | 'contact') => definitions
      .filter((d) => d.is_active && d.applies_to.includes(rt) && d.surfaces.includes('related_contact')
        && (d.access === 'everyone' || can(d.read_capability)))
      .sort((a, b) => a.sort_order - b.sort_order);
    return { company: companyId ? pick('company') : [], contact: contactId ? pick('contact') : [] };
  }, [definitions, companyId, contactId, workspaceRole, isPlatformOperator]);

  useEffect(() => {
    if (!workspaceId || (!wanted.company.length && !wanted.contact.length)) { setRows([]); return; }
    let alive = true;
    (async () => {
      const [co, ct] = await Promise.all([
        wanted.company.length && companyId ? customFieldsService.valuesForRecords('company', [companyId]) : Promise.resolve({}),
        wanted.contact.length && contactId ? customFieldsService.valuesForRecords('contact', [contactId]) : Promise.resolve({}),
      ]);
      const pairs: Array<[CustomFieldDefinition, unknown]> = [
        ...wanted.company.map((d) => [d, (co as Record<string, Record<string, unknown>>)[companyId!]?.[d.field_key]] as [CustomFieldDefinition, unknown]),
        ...wanted.contact.map((d) => [d, (ct as Record<string, Record<string, unknown>>)[contactId!]?.[d.field_key]] as [CustomFieldDefinition, unknown]),
      ].filter(([, v]) => !isEmptyCustomValue(v));
      const refs: Record<string, Set<string>> = {};
      for (const [d, v] of pairs) {
        if (d.storage_kind !== 'reference' || !d.config.reference_target) continue;
        const set = (refs[d.config.reference_target] ??= new Set());
        for (const id of Array.isArray(v) ? v : [v]) set.add(String(id));
      }
      const labels: Record<string, string> = Object.assign({}, ...(await Promise.all(Object.entries(refs)
        .map(([t, s]) => resolveReferences(workspaceId, t as never, [...s]).catch(() => ({}))))));
      if (alive) setRows(pairs.map(([d, v]) => ({ key: d.id, label: d.label, value: formatCustomValue(d, v, { referenceLabels: labels }) })));
    })().catch((err) => console.error('[RelatedPartyFields] load failed', err));
    return () => { alive = false; };
  }, [workspaceId, wanted, companyId, contactId]);

  if (rows.length === 0) return null;
  return (
    <section className={cn('rounded-md border border-hairline bg-card', className)}>
      <div className="border-b border-hairline bg-surface-sunken px-4 py-2 text-sm font-semibold">Customer Details</div>
      <div className="p-4"><CustomFieldFactList fields={rows} /></div>
    </section>
  );
};
