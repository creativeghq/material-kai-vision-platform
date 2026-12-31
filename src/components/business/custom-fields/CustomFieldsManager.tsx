import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, FolderPlus, GripVertical, Loader2, Lock, Pencil, Plus, SlidersHorizontal, RefreshCw } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { ModuleTabGate } from '@/components/core/ModuleTabGate';
import { NoneYet } from '@/components/core/hub/NoneYet';
import {
  CUSTOM_FIELD_CONTROLS,
  CUSTOM_FIELD_MODULE_LABELS,
  CUSTOM_FIELD_RECORD_LABELS,
  type CustomFieldModule,
} from '@/config/customFieldVocabulary';
import { useModuleCustomFields } from '@/hooks/useCustomFieldDefinitions';
import {
  customFieldsService,
  type CustomFieldDefinition,
  type CustomFieldGroup,
  type CustomFieldsCapabilities,
} from '@/services/customFieldsService';
import { FieldEditorDialog } from './FieldEditorDialog';
import { GroupEditorDialog, PLACEMENT_LABELS } from './GroupEditorDialog';
import { getErrorMessage } from '@/utils/errorText';

interface Props {
  module: CustomFieldModule;
}

const OTHER = '__other__';

/** A module's custom fields, mounted in that module's own settings. Owners and admins edit; everyone else reads. */
export const CustomFieldsManager: React.FC<Props> = ({ module }) => (
  <ModuleTabGate moduleSlug="custom-fields" moduleName="Custom Fields"
    blurb={`Add your own fields to ${CUSTOM_FIELD_MODULE_LABELS[module]} records, grouped and shown where you choose.`}>
    <ManagerBody module={module} />
  </ModuleTabGate>
);

const ManagerBody: React.FC<Props> = ({ module }) => {
  const { toast } = useToast();
  const { workspaceId, definitions, groups, loading, failed, refresh } = useModuleCustomFields(module);
  const [caps, setCaps] = useState<CustomFieldsCapabilities | null>(null);
  const [capsFailed, setCapsFailed] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [editingField, setEditingField] = useState<CustomFieldDefinition | null>(null);
  const [fieldOpen, setFieldOpen] = useState(false);
  const [newFieldGroup, setNewFieldGroup] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<CustomFieldGroup | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const loadCaps = useCallback(async () => {
    if (!workspaceId) return;
    try { setCaps(await customFieldsService.capabilities(workspaceId)); setCapsFailed(false); } catch { setCaps(null); setCapsFailed(true); }
  }, [workspaceId]);
  useEffect(() => { void loadCaps(); }, [loadCaps]);
  const canManage = !!caps?.can_manage;

  const activeGroups = useMemo(() => groups.filter((g) => g.is_active).sort((a, b) => a.sort_order - b.sort_order), [groups]);
  const visible = useMemo(
    () => definitions.filter((d) => showArchived || d.is_active).sort((a, b) => a.sort_order - b.sort_order),
    [definitions, showArchived],
  );
  const activeCount = definitions.filter((d) => d.is_active).length;
  const archivedCount = definitions.length - activeCount;
  const sections = useMemo(() => {
    const ids = new Set(activeGroups.map((g) => g.id));
    const list = activeGroups.map((g) => ({ id: g.id, group: g as CustomFieldGroup | null, fields: visible.filter((d) => d.group_id === g.id) }));
    list.push({ id: OTHER, group: null, fields: visible.filter((d) => !d.group_id || !ids.has(d.group_id)) });
    return list;
  }, [activeGroups, visible]);

  const openNewField = (groupId: string | null) => { setEditingField(null); setNewFieldGroup(groupId); setFieldOpen(true); };
  const openField = (d: CustomFieldDefinition) => { setEditingField(d); setFieldOpen(true); };
  const openGroup = (g: CustomFieldGroup | null) => { setEditingGroup(g); setGroupOpen(true); };

  const run = async (fn: () => Promise<unknown>, failTitle: string) => {
    try { await fn(); await refresh(); }
    catch (e) { toast({ title: failTitle, description: getErrorMessage(e), variant: 'destructive' }); }
  };

  const drop = (targetGroupId: string, beforeId: string | null) => {
    const moving = definitions.find((d) => d.id === dragId);
    setDragId(null); setDropTarget(null);
    if (!moving) return;
    const group = targetGroupId === OTHER ? null : activeGroups.find((g) => g.id === targetGroupId) ?? null;
    if (group && !moving.applies_to.every((rt) => group.applies_to.includes(rt))) {
      toast({ title: `${group.name} does not cover every record "${moving.label}" appears on.`, variant: 'destructive' });
      return;
    }
    const groupIds = new Set(activeGroups.map((g) => g.id));
    const target = definitions
      .filter((d) => d.id !== moving.id && (d.group_id && groupIds.has(d.group_id) ? d.group_id : OTHER) === targetGroupId)
      .sort((a, b) => a.sort_order - b.sort_order);
    const at = beforeId ? target.findIndex((d) => d.id === beforeId) : -1;
    const ordered = at >= 0 ? [...target.slice(0, at), moving, ...target.slice(at)] : [...target, moving];
    void run(() => customFieldsService.reorder(ordered.map((d, i) => ({
      id: d.id, sort_order: i + 1, ...(d.id === moving.id ? { group_id: group?.id ?? null } : {}),
    }))), 'Could not move the field');
  };

  const moveGroup = (g: CustomFieldGroup, dir: -1 | 1) => {
    const i = activeGroups.findIndex((x) => x.id === g.id);
    const j = i + dir;
    if (j < 0 || j >= activeGroups.length) return;
    const next = [...activeGroups];
    [next[i], next[j]] = [next[j], next[i]];
    void run(() => customFieldsService.reorder(next.map((x, k) => ({ id: x.id, sort_order: k + 1, group_only: true as const }))), 'Could not reorder the groups');
  };

  if (!workspaceId) return null;

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Custom Fields</CardTitle>
            <CardDescription>
              {activeCount} active field{activeCount === 1 ? '' : 's'} · {activeGroups.length} group{activeGroups.length === 1 ? '' : 's'}
              {!canManage && caps && ' · only owners and admins can change them'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {archivedCount > 0 && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(!!c)} /> Show archived ({archivedCount})
              </label>
            )}
            {canManage && (
              <>
                <Button variant="outline" size="sm" onClick={() => openGroup(null)}><FolderPlus className="mr-1 h-4 w-4" /> New group</Button>
                <Button size="sm" onClick={() => openNewField(null)}><Plus className="mr-1 h-4 w-4" /> New field</Button>
              </>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {(failed || capsFailed) && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hairline px-4 py-3 text-sm">
              <span>{failed ? 'The custom fields could not be read just now.' : 'Your permission to change fields could not be checked just now.'}</span>
              <Button size="sm" variant="outline" onClick={() => { void refresh(); void loadCaps(); }}><RefreshCw />Try again</Button>
            </div>
          )}
          {failed ? null : loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : definitions.length === 0 && activeGroups.length === 0 ? (
            <HubEmptyState icon={SlidersHorizontal} title="No custom fields yet"
              description={`Add the facts your team tracks that ${CUSTOM_FIELD_MODULE_LABELS[module]} does not have a field for.`}
              action={canManage ? <Button size="sm" onClick={() => openNewField(null)}><Plus className="mr-1 h-4 w-4" /> New field</Button> : undefined} />
          ) : sections.map((s) => {
            if (!s.group && s.fields.length === 0 && activeGroups.length > 0 && !dragId) return null;
            return (
              <section key={s.id} role="group" aria-label={s.group?.name ?? 'Other'}
                className={cn('rounded-md border border-hairline', dropTarget === `${s.id}:end` && 'ring-2 ring-primary/40')}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); setDropTarget(`${s.id}:end`); } }}
                onDrop={(e) => { e.preventDefault(); drop(s.id, null); }}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface-sunken px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{s.group?.name ?? 'Other'}</span>
                    {s.group && <Badge variant="neutral">{PLACEMENT_LABELS[s.group.placement]}</Badge>}
                    {s.group && <span className="text-xs text-muted-foreground">{s.group.applies_to.map((r) => CUSTOM_FIELD_RECORD_LABELS[r]).join(', ')}</span>}
                    {!s.group && activeGroups.length > 0 && <span className="text-xs text-muted-foreground">Fields with no group, shown last</span>}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openNewField(s.group?.id ?? null)}><Plus className="mr-1 h-4 w-4" /> Field</Button>
                      {s.group && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => moveGroup(s.group!, -1)} disabled={activeGroups[0]?.id === s.id} aria-label="Move group up">↑</Button>
                          <Button variant="ghost" size="sm" onClick={() => moveGroup(s.group!, 1)} disabled={activeGroups[activeGroups.length - 1]?.id === s.id} aria-label="Move group down">↓</Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openGroup(s.group!)} aria-label="Edit group"><Pencil className="h-4 w-4" /></Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Archive group" title="Archive group — its fields move to Other"
                            onClick={() => void run(() => customFieldsService.archiveGroup(s.group!.id), 'Could not archive the group')}>
                            <Archive className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                {s.fields.length === 0 ? (
                  <p className="px-3 py-4 text-xs text-muted-foreground">{canManage ? 'Drag fields here or add one.' : <NoneYet>No fields in this group.</NoneYet>}</p>
                ) : (
                  <ul className="divide-y divide-hairline">
                    {s.fields.map((d) => (
                      <li key={d.id} draggable={canManage && d.is_active}
                        onDragStart={(e) => { setDragId(d.id); e.dataTransfer.effectAllowed = 'move'; }}
                        onDragEnd={() => { setDragId(null); setDropTarget(null); }}
                        onDragOver={(e) => { if (dragId && dragId !== d.id) { e.preventDefault(); e.stopPropagation(); setDropTarget(d.id); } }}
                        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); drop(s.id, d.id); }}
                        className={cn('flex flex-wrap items-center gap-3 px-3 py-2 text-sm', dropTarget === d.id && 'border-t-2 border-t-primary', !d.is_active && 'opacity-60')}>
                        {canManage && <GripVertical className={cn('h-4 w-4 shrink-0 text-muted-foreground', d.is_active && 'cursor-grab')} />}
                        <div className="min-w-[12rem] flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{d.label}</span>
                            <span className="font-mono text-xs text-muted-foreground">{d.field_key}</span>
                            {d.access === 'restricted' && <Badge variant="warning" className="gap-1"><Lock className="h-3 w-3" /> Restricted</Badge>}
                            {d.required_at.length > 0 && <Badge variant="info">Required</Badge>}
                            {!d.is_active && <Badge variant="neutral">Archived</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {CUSTOM_FIELD_CONTROLS[d.control].label} · {d.applies_to.map((r) => CUSTOM_FIELD_RECORD_LABELS[r]).join(', ')}
                            {d.surfaces.length > 0 && ` · ${d.surfaces.length} more place${d.surfaces.length === 1 ? '' : 's'}`}
                          </div>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openField(d)} aria-label={`Edit ${d.label}`}><Pencil className="h-4 w-4" /></Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8"
                              aria-label={d.is_active ? `Archive ${d.label}` : `Restore ${d.label}`}
                              title={d.is_active ? 'Archive — records keep their values' : 'Restore'}
                              onClick={() => void run(() => customFieldsService.setActive(d.id, !d.is_active), 'Could not change the field')}>
                              {d.is_active ? <Archive className="h-4 w-4" /> : <ArchiveRestore className="h-4 w-4" />}
                            </Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </CardContent>
      </Card>

      <FieldEditorDialog open={fieldOpen} onOpenChange={setFieldOpen} workspaceId={workspaceId} module={module}
        field={editingField} groups={groups} allFields={definitions} defaultGroupId={newFieldGroup} onSaved={() => void refresh()} />
      <GroupEditorDialog open={groupOpen} onOpenChange={setGroupOpen} workspaceId={workspaceId} module={module}
        group={editingGroup} fields={definitions} nextSortOrder={groups.reduce((m, g) => Math.max(m, g.sort_order), 0) + 1} onSaved={() => void refresh()} />
    </>
  );
};
