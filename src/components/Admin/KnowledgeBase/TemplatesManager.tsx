import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, FileText, Pencil, Plus, RefreshCw, TextCursorInput, Trash2, X } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/core/ui/alert-dialog';
import { HubDataTable, type HubColumn } from '@/components/core/hub/HubDataTable';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { HubToolbar } from '@/components/core/hub/HubToolbar';
import { TemplateDialog } from '@/components/shared/messageTemplates/TemplateDialog';
import { filterTemplates, messageTemplates, type MessageTemplate, type MessageTemplateInput } from '@/services/messageTemplates';
import { formatDate } from '@/utils/datetime';

/** Message templates: workspace-private texts, kept apart from the documents the public KB can show. */
export const TemplatesManager: React.FC = () => {
  const { toast } = useToast();
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const [rows, setRows] = useState<MessageTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Partial<MessageTemplateInput> | null>(null);
  const [removing, setRemoving] = useState<MessageTemplate | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setError(null);
    try { setRows(await messageTemplates.list(activeWorkspaceId)); } catch (e) { setError((e as Error).message); }
  }, [activeWorkspaceId]);
  useEffect(() => { setRows(null); void load(); }, [load]);

  const copy = async (t: MessageTemplate) => {
    try {
      await navigator.clipboard.writeText(t.body);
      toast({ title: 'Copied' });
    } catch { toast({ title: 'Could not copy', variant: 'destructive' }); }
  };

  const remove = async (t: MessageTemplate) => {
    try {
      await messageTemplates.remove(t.id);
      toast({ title: 'Template deleted' });
      await load();
    } catch (e) { toast({ title: 'Could not delete the template', description: (e as Error).message, variant: 'destructive' }); }
  };

  const columns: HubColumn<MessageTemplate>[] = [
    {
      id: 'name', header: 'Template',
      cell: (t) => (
        <div className="min-w-0 max-w-xl">
          <div className="text-sm">{t.name}</div>
          <div className="line-clamp-2 text-xs text-muted-foreground whitespace-normal">{t.body}</div>
        </div>
      ),
    },
    { id: 'shared', header: 'Visible To', cell: (t) => <Badge variant={t.shared ? 'info' : 'neutral'}>{t.shared ? 'Team' : 'Only You'}</Badge> },
    { id: 'uses', header: 'Times Used', align: 'right', hideBelow: 'md', cell: (t) => t.use_count },
    { id: 'updated', header: 'Updated', hideBelow: 'lg', cell: (t) => formatDate(t.updated_at) },
    {
      id: 'actions', header: '', align: 'right',
      cell: (t) => (
        <div className="flex justify-end gap-0.5">
          <Button variant="ghost" size="sm" className="h-8 w-8 p-0" title="Copy the text" onClick={() => { void copy(t); }}><Copy className="w-3.5 h-3.5" /></Button>
          {t.created_by === user?.id && (
            <>
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" title="Edit" onClick={() => setEditing(t)}><Pencil className="w-3.5 h-3.5" /></Button>
              <Button variant="ghost" size="sm" className="h-8 w-8 p-0" title="Delete" onClick={() => setRemoving(t)}><Trash2 className="w-3.5 h-3.5" /></Button>
            </>
          )}
        </div>
      ),
    },
  ];

  const shown = filterTemplates(rows ?? [], search);
  const create = <Button size="sm" className="gap-1.5" onClick={() => setEditing({})}><Plus className="w-4 h-4" />New template</Button>;

  return (
    <Card className="overflow-hidden">
      <HubToolbar search={search} onSearchChange={setSearch} searchPlaceholder="Search templates" actions={(
        <>
          <Button asChild variant="outline" size="sm" className="gap-1.5"><Link to="/profile?tab=keys&section=quick-fill"><TextCursorInput className="w-4 h-4" />Use on any website</Link></Button>
          {create}
        </>
      )} />
      {error ? (
        <HubEmptyState variant="error" title="Templates could not be loaded" description={error}
          action={<Button variant="outline" size="sm" className="gap-1.5" onClick={() => { void load(); }}><RefreshCw className="w-4 h-4" />Retry</Button>} />
      ) : (
        <HubDataTable rows={shown} columns={columns} rowId={(t) => t.id} loading={rows === null}
          empty={rows?.length
            ? <HubEmptyState variant="filtered" title="No template matches that" action={<Button variant="outline" size="sm" onClick={() => setSearch('')}><X />Clear search</Button>} />
            : <HubEmptyState icon={FileText} title="No templates yet" description="Save the texts you write often. Insert them into any Inbox message or, with Quick Fill, any web page. They never appear on the public Knowledge Base." action={create} />} />
      )}
      {editing && activeWorkspaceId && <TemplateDialog workspaceId={activeWorkspaceId} initial={editing} onClose={() => setEditing(null)} onSaved={() => { void load(); }} />}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete This Template?</AlertDialogTitle>
            <AlertDialogDescription>{`"${removing?.name ?? ''}" is removed for everyone who can see it. Messages already written with it stay as they are.`}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (removing) void remove(removing); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
