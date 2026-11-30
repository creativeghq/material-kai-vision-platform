import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import {
  customFieldsService,
  type CustomFieldDefinition,
  type CustomFieldGroup,
} from '@/services/customFieldsService';
import type { CustomFieldModule, CustomFieldRecordType } from '@/config/customFieldVocabulary';

interface State {
  definitions: CustomFieldDefinition[];
  groups: CustomFieldGroup[];
  loading: boolean;
  failed: boolean;
  fetchedAt: number;
}

const STALE_MS = 60_000;
const EMPTY: State = { definitions: [], groups: [], loading: true, failed: false, fetchedAt: 0 };
const cache = new Map<string, State>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

const notify = () => { for (const l of listeners) l(); };

async function load(workspaceId: string, force = false): Promise<void> {
  const cur = cache.get(workspaceId);
  if (!force && cur && cur.fetchedAt > 0 && Date.now() - cur.fetchedAt < STALE_MS) return;
  const running = inflight.get(workspaceId);
  if (running) return running;
  const p = (async () => {
    try {
      const { definitions, groups } = await customFieldsService.listAll(workspaceId);
      cache.set(workspaceId, { definitions, groups, loading: false, failed: false, fetchedAt: Date.now() });
    } catch (err) {
      console.error('[useCustomFieldDefinitions] load failed:', err);
      const prev = cache.get(workspaceId);
      cache.set(workspaceId, { ...(prev ?? EMPTY), loading: false, failed: !prev?.fetchedAt, fetchedAt: Date.now() });
    } finally {
      inflight.delete(workspaceId);
      notify();
    }
  })();
  inflight.set(workspaceId, p);
  return p;
}

export function refreshCustomFieldDefinitions(workspaceId: string): Promise<void> {
  return load(workspaceId, true);
}

export function useCustomFieldDefinitions(workspaceIdOverride?: string | null) {
  const { activeWorkspaceId } = useWorkspace();
  const workspaceId = workspaceIdOverride ?? activeWorkspaceId;
  const [, setTick] = useState(0);

  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  useEffect(() => {
    if (workspaceId) void load(workspaceId);
  }, [workspaceId]);

  const state = (workspaceId && cache.get(workspaceId)) || EMPTY;
  return {
    workspaceId,
    definitions: state.definitions,
    groups: state.groups,
    loading: !workspaceId ? false : state.loading,
    failed: state.failed,
    refresh: () => (workspaceId ? refreshCustomFieldDefinitions(workspaceId) : Promise.resolve()),
  };
}

export function useRecordCustomFields(recordType: CustomFieldRecordType, workspaceIdOverride?: string | null) {
  const base = useCustomFieldDefinitions(workspaceIdOverride);
  const definitions = useMemo(
    () => base.definitions.filter((d) => d.is_active && d.applies_to.includes(recordType)),
    [base.definitions, recordType],
  );
  const groups = useMemo(
    () => base.groups.filter((g) => g.is_active && g.applies_to.includes(recordType)),
    [base.groups, recordType],
  );
  return { ...base, definitions, groups };
}

export function useModuleCustomFields(module: CustomFieldModule, workspaceIdOverride?: string | null) {
  const base = useCustomFieldDefinitions(workspaceIdOverride);
  const definitions = useMemo(() => base.definitions.filter((d) => d.module === module), [base.definitions, module]);
  const groups = useMemo(() => base.groups.filter((g) => g.module === module), [base.groups, module]);
  return { ...base, definitions, groups };
}
