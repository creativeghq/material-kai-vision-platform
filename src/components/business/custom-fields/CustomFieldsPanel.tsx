import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Lock, RefreshCw } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { roleHasCapability, type Capability } from '@/auth/roleCapabilities';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { TabsContent, TabsTrigger } from '@/components/core/ui/tabs';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { type CustomFieldRecordType } from '@/config/customFieldVocabulary';
import { evaluateCustomFieldConditions } from '@/config/customFieldConditions';
import { useRecordCustomFields, refreshCustomFieldDefinitions } from '@/hooks/useCustomFieldDefinitions';
import { customFieldsService, type CustomFieldDefinition, type CustomFieldGroup } from '@/services/customFieldsService';
import { CustomFieldInput } from './CustomFieldInput';
import { CustomFieldHistory } from './CustomFieldHistory';
import { isEmptyCustomValue } from './customFieldDisplay';
import { customFieldGateLabel, announceCustomFieldsSaved, useCustomFieldsSavedTick } from './CustomFieldsGateNotice';

type Placement = 'custom_tab' | 'details' | 'all' | { groupId: string };

interface Section { key: string; group: CustomFieldGroup | null; fields: CustomFieldDefinition[] }

/** "+ Add 'xyz'" on a field that allows it, for a caller who may manage fields. */
function useInlineOptionAdder(workspaceId: string | null) {
  const { workspaceRole, isPlatformOperator } = useWorkspace();
  const canManage = isPlatformOperator || roleHasCapability(workspaceRole, 'workspace.manage');
  return (def: CustomFieldDefinition, editable = true) =>
    workspaceId && editable && canManage && def.config.allow_inline_options
      ? async (label: string) => {
          const o = await customFieldsService.addOptionInline(def.id, label);
          await refreshCustomFieldDefinitions(workspaceId);
          return o;
        }
      : undefined;
}

/** Sections of a record in display order; ungrouped fields form "Other" at the bottom. */
function buildSections(defs: CustomFieldDefinition[], groups: CustomFieldGroup[]): Section[] {
  const byGroup = new Map<string | null, CustomFieldDefinition[]>();
  const groupIds = new Set(groups.map((g) => g.id));
  for (const d of [...defs].sort((a, b) => a.sort_order - b.sort_order)) {
    const k = d.group_id && groupIds.has(d.group_id) ? d.group_id : null;
    byGroup.set(k, [...(byGroup.get(k) ?? []), d]);
  }
  const out: Section[] = [...groups]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((g) => ({ key: g.id, group: g, fields: byGroup.get(g.id) ?? [] }))
    .filter((s) => s.fields.length > 0);
  const other = byGroup.get(null);
  if (other?.length) out.push({ key: 'other', group: null, fields: other });
  return out;
}

/** The record's own-tab groups, so a host page can add one tab per group. */
export function useCustomFieldTabs(recordType: CustomFieldRecordType) {
  const { definitions, groups, loading } = useRecordCustomFields(recordType);
  return useMemo(() => {
    const sections = buildSections(definitions, groups);
    return {
      loading,
      hasCustomTab: sections.some((s) => !s.group || s.group.placement === 'custom_tab'),
      hasDetails: sections.some((s) => s.group?.placement === 'details'),
      ownTabs: sections.filter((s) => s.group?.placement === 'own_tab').map((s) => ({ id: s.group!.id, name: s.group!.name })),
    };
  }, [definitions, groups, loading]);
}

export const CUSTOM_FIELDS_TAB = 'custom-fields';
const groupTab = (id: string) => `cf-group-${id}`;

/** The record's "Custom Fields" tab plus one tab per own-tab group; renders nothing when none applies. */
export const CustomFieldTabTriggers: React.FC<{ recordType: CustomFieldRecordType; className?: string; icon?: React.ReactNode }> = ({ recordType, className, icon }) => {
  const tabs = useCustomFieldTabs(recordType);
  if (tabs.loading) return null;
  return (
    <>
      {tabs.hasCustomTab && <TabsTrigger value={CUSTOM_FIELDS_TAB} className={className}>{icon}Custom Fields</TabsTrigger>}
      {tabs.ownTabs.map((t) => <TabsTrigger key={t.id} value={groupTab(t.id)} className={className}>{icon}{t.name}</TabsTrigger>)}
    </>
  );
};

export const CustomFieldTabContents: React.FC<Omit<CustomFieldsPanelProps, 'placement'> & { contentClassName?: string }> = ({ contentClassName, ...panel }) => {
  const tabs = useCustomFieldTabs(panel.recordType);
  return (
    <>
      {tabs.hasCustomTab && (
        <TabsContent value={CUSTOM_FIELDS_TAB} className={contentClassName}><CustomFieldsPanel {...panel} placement="custom_tab" /></TabsContent>
      )}
      {tabs.ownTabs.map((t) => (
        <TabsContent key={t.id} value={groupTab(t.id)} className={contentClassName}><CustomFieldsPanel {...panel} placement={{ groupId: t.id }} /></TabsContent>
      ))}
    </>
  );
};

export interface CustomFieldsPanelProps {
  recordType: CustomFieldRecordType;
  recordId: string;
  /** The record's own columns, for `builtin:` conditions. */
  record?: Record<string, unknown> | null;
  /** Which part of the record this mounts in. */
  placement?: Placement;
  /** False when the caller may not edit the record at all. */
  canEdit?: boolean;
  className?: string;
  /** Wrap in a titled Card — for record pages with no tab rail. */
  asCard?: boolean;
  onSaved?: (values: Record<string, unknown>) => void;
}

/** A record's custom fields, saved field by field. Renders nothing when no field applies. */
export const CustomFieldsPanel: React.FC<CustomFieldsPanelProps> = ({
  recordType, recordId, record, placement = 'custom_tab', canEdit = true, className, asCard, onSaved,
}) => {
  const { toast } = useToast();
  const { workspaceRole, isPlatformOperator } = useWorkspace();
  const { workspaceId, definitions, groups, loading, failed } = useRecordCustomFields(recordType);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [privateValues, setPrivateValues] = useState<Record<string, unknown>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const savedTick = useCustomFieldsSavedTick(recordType, recordId);
  const drafts = useRef(new Set<string>());
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const saved = useRef<Record<string, unknown>>({});
  const savedPrivate = useRef<Record<string, unknown>>({});

  const can = useCallback(
    (cap: string | null) => !cap || isPlatformOperator || roleHasCapability(workspaceRole, cap as Capability),
    [isPlatformOperator, workspaceRole],
  );
  const inlineAdder = useInlineOptionAdder(workspaceId);

  const visibleDefs = useMemo(
    () => definitions.filter((d) => d.access === 'everyone' || can(d.read_capability)),
    [definitions, can],
  );

  const hasRestricted = definitions.some((d) => d.access === 'restricted');
  useEffect(() => {
    drafts.current.clear();
    setLoaded(false);
    setLoadFailed(false);
  }, [recordType, recordId]);

  // Re-read whenever this record's fields are saved anywhere on the page, keeping what is being typed.
  useEffect(() => {
    let alive = true;
    const keepDrafts = (fresh: Record<string, unknown>) => (cur: Record<string, unknown>) => ({
      ...fresh, ...Object.fromEntries(Object.entries(cur).filter(([k]) => drafts.current.has(k))),
    });
    (async () => {
      try {
        const [v, p] = await Promise.all([
          customFieldsService.loadValues(recordType, recordId),
          hasRestricted ? customFieldsService.loadPrivateValues(recordType, recordId) : Promise.resolve({}),
        ]);
        if (!alive) return;
        saved.current = v;
        savedPrivate.current = p;
        setValues(keepDrafts(v));
        setPrivateValues(keepDrafts(p));
        setLoadFailed(false);
        setLoaded(true);
      } catch (err) {
        console.error('[CustomFieldsPanel] load failed', err);
        if (alive) setLoadFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [recordType, recordId, hasRestricted, savedTick, attempt]);

  const allValues = useMemo(() => {
    const out = { ...values };
    for (const d of visibleDefs) if (d.access === 'restricted' && d.id in privateValues) out[d.field_key] = privateValues[d.id];
    return out;
  }, [values, privateValues, visibleDefs]);

  const sections = useMemo(() => {
    const all = buildSections(visibleDefs, groups);
    return all.filter((s) => {
      if (typeof placement === 'object') return s.group?.id === placement.groupId;
      if (placement === 'all') return true;
      if (placement === 'details') return s.group?.placement === 'details';
      return !s.group || s.group.placement === 'custom_tab';
    });
  }, [visibleDefs, groups, placement]);

  const commit = async (def: CustomFieldDefinition, next: unknown) => {
    if (failed || !loaded) return;
    const clean = isEmptyCustomValue(next) ? null : next;
    if (def.access === 'restricted') {
      drafts.current.delete(def.id);
      const prev = savedPrivate.current[def.id];
      if (JSON.stringify(prev ?? null) === JSON.stringify(clean)) return;
      setPrivateValues((p) => ({ ...p, [def.id]: next }));
      try {
        const stored = await customFieldsService.savePrivateValues(recordType, recordId, { [def.field_key]: clean });
        const value = stored[def.field_key] ?? null;
        savedPrivate.current = { ...savedPrivate.current, [def.id]: value };
        if (!drafts.current.has(def.id)) setPrivateValues((p) => ({ ...p, [def.id]: value }));
        announceCustomFieldsSaved(recordType, recordId);
      } catch (err) {
        setPrivateValues((p) => ({ ...p, [def.id]: prev }));
        toast({ title: `Could not save ${def.label}`, description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
      }
      return;
    }
    const key = def.field_key;
    drafts.current.delete(key);
    const prev = saved.current[key];
    if (JSON.stringify(prev ?? null) === JSON.stringify(clean)) return;
    try {
      const stored = await customFieldsService.saveValues(recordType, recordId, { [key]: clean });
      saved.current = stored;
      if (!drafts.current.has(key)) setValues((cur) => ({ ...cur, [key]: stored[key] }));
      onSaved?.(stored);
      announceCustomFieldsSaved(recordType, recordId);
    } catch (err) {
      setValues((cur) => ({ ...cur, [key]: prev }));
      toast({ title: `Could not save ${def.label}`, description: err instanceof Error ? err.message : String(err), variant: 'destructive' });
    }
  };

  if (loading || sections.length === 0 || !workspaceId) return null;
  if (!loaded && !loadFailed) return null;

  const body = !loaded ? (
    <div role="alert" className={cn('flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline bg-card px-4 py-3 text-sm', !asCard && className)}>
      <span>The custom fields of this record could not be read just now.</span>
      <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}><RefreshCw />Try again</Button>
    </div>
  ) : (
    <div className={cn('space-y-4', !asCard && className)}>
      {sections.map((s) => {
        if (s.group && !evaluateCustomFieldConditions(s.group.conditions, record, allValues)) return null;
        const fields = s.fields.filter((d) => evaluateCustomFieldConditions(d.conditions, record, allValues));
        if (fields.length === 0) return null;
        const isCollapsed = collapsed[s.key] ?? !!s.group?.collapsed_by_default;
        const showHeading = sections.length > 1 || !!s.group;
        return (
          <section key={s.key} className="rounded-md border border-hairline bg-card">
            {showHeading && (
              <button type="button" onClick={() => setCollapsed((c) => ({ ...c, [s.key]: !isCollapsed }))}
                className="flex w-full items-center justify-between gap-2 border-b border-hairline bg-surface-sunken px-4 py-2 text-left">
                <span>
                  <span className="text-sm font-semibold">{s.group?.name ?? 'Other'}</span>
                  {s.group?.description && <span className="ml-2 text-xs text-muted-foreground">{s.group.description}</span>}
                </span>
                <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', isCollapsed && '-rotate-90')} />
              </button>
            )}
            {!isCollapsed && (
              <div className="p-4">
                <FormGrid cols={2}>
                  {fields.map((d) => {
                    const editable = canEdit && !failed && (d.access === 'everyone' || can(d.write_capability));
                    const v = allValues[d.field_key];
                    const gates = d.required_at.filter((g) => g !== 'on_create');
                    const wide = d.control === 'long_text' || d.control === 'checkbox_list' || d.control === 'radio';
                    return (
                      <FormField key={d.id} className={cn(wide && 'sm:col-span-2')}
                        label={
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            {d.label}
                            {d.access === 'restricted' && <Lock className="h-3 w-3 text-muted-foreground" aria-label="Restricted" />}
                            {d.required_at.includes('on_create') && isEmptyCustomValue(v) && <Badge variant="warning">Required</Badge>}
                            {gates.map((g) => (
                              <Badge key={g} variant="neutral">{customFieldGateLabel(g)}</Badge>
                            ))}
                          </span>
                        }
                        hint={d.description ?? undefined}>
                        <CustomFieldInput def={d} value={v} workspaceId={workspaceId} disabled={!editable}
                          onAddOption={inlineAdder(d, editable)}
                          onChange={(next, done) => {
                            if (!done) drafts.current.add(d.access === 'restricted' ? d.id : d.field_key);
                            if (d.access === 'restricted') { if (done) void commit(d, next); else setPrivateValues((p) => ({ ...p, [d.id]: next })); return; }
                            setValues((cur) => ({ ...cur, [d.field_key]: next }));
                            if (done) void commit(d, next);
                          }} />
                      </FormField>
                    );
                  })}
                </FormGrid>
              </div>
            )}
          </section>
        );
      })}
      {(placement === 'custom_tab' || placement === 'all') && <CustomFieldHistory recordType={recordType} recordId={recordId} />}
    </div>
  );
  if (!asCard) return body;
  return (
    <Card className={className}>
      <CardHeader><CardTitle>Custom Fields</CardTitle></CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
};

export interface CustomFieldsFormSectionProps {
  recordType: CustomFieldRecordType;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  record?: Record<string, unknown> | null;
}

/** The create-form twin: same groups and controls, held by the caller and sent with the insert. Restricted fields are set after creation. */
export const CustomFieldsFormSection: React.FC<CustomFieldsFormSectionProps> = ({ recordType, value, onChange, record }) => {
  const { workspaceId, definitions, groups, loading } = useRecordCustomFields(recordType);
  const inlineAdder = useInlineOptionAdder(workspaceId);
  const defs = useMemo(() => definitions.filter((d) => d.access === 'everyone'), [definitions]);
  const sections = useMemo(() => buildSections(defs, groups), [defs, groups]);
  if (loading || !workspaceId || sections.length === 0) return null;
  return (
    <div className="space-y-4">
      {sections.map((s) => {
        if (s.group && !evaluateCustomFieldConditions(s.group.conditions, record, value)) return null;
        const fields = s.fields.filter((d) => evaluateCustomFieldConditions(d.conditions, record, value));
        if (fields.length === 0) return null;
        return (
          <div key={s.key} className="space-y-2">
            <h4 className="text-sm font-semibold">{s.group?.name ?? (sections.length > 1 ? 'Other' : 'Custom Fields')}</h4>
            <FormGrid cols={2}>
              {fields.map((d) => (
                <FormField key={d.id} label={<>{d.label}{d.required_at.includes('on_create') && <span className="ml-1 text-[hsl(var(--warning))]">*</span>}</>}
                  hint={d.description ?? undefined}
                  className={cn((d.control === 'long_text' || d.control === 'checkbox_list' || d.control === 'radio') && 'sm:col-span-2')}>
                  <CustomFieldInput def={d} value={value[d.field_key]} workspaceId={workspaceId}
                    onAddOption={inlineAdder(d)}
                    onChange={(next) => {
                      const out = { ...value, [d.field_key]: next };
                      if (isEmptyCustomValue(next)) delete out[d.field_key];
                      onChange(out);
                    }} />
                </FormField>
              ))}
            </FormGrid>
          </div>
        );
      })}
    </div>
  );
};

/** Keys required on create that are still empty — for a create form's submit check. */
export function missingOnCreate(definitions: CustomFieldDefinition[], groups: CustomFieldGroup[], recordType: CustomFieldRecordType, value: Record<string, unknown>, record?: Record<string, unknown> | null): string[] {
  return definitions
    .filter((d) => d.is_active && d.access === 'everyone' && d.applies_to.includes(recordType) && d.required_at.includes('on_create'))
    .filter((d) => evaluateCustomFieldConditions(d.conditions, record, value)
      && evaluateCustomFieldConditions(groups.find((g) => g.id === d.group_id)?.conditions, record, value))
    .filter((d) => isEmptyCustomValue(value[d.field_key]) && isEmptyCustomValue(d.default_value))
    .map((d) => d.label);
}

/** Everything a create form needs: the section to render, the value to send with the insert, and the on-create check. */
export function useCreateFormCustomFields(recordType: CustomFieldRecordType, record?: Record<string, unknown> | null) {
  const { definitions, groups } = useRecordCustomFields(recordType);
  const [value, setValue] = useState<Record<string, unknown>>({});
  const section = <CustomFieldsFormSection recordType={recordType} value={value} onChange={setValue} record={record} />;
  return {
    value,
    section,
    missing: () => missingOnCreate(definitions, groups, recordType, value, record),
    reset: () => setValue({}),
    prefill: (v: Record<string, unknown> | null | undefined) => setValue({ ...(v ?? {}) }),
  };
}
