import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { WarrantyProgramDialog } from '@/modules/finance/components/WarrantyProgramDialog';
import { warrantyProgramsService, type WarrantyProgram } from '@/services/warrantyProgramsService';
import { getErrorMessage } from '@/utils/errorText';

const message = (e: unknown) => (getErrorMessage(e));

function coverLabel(months: number): string {
  if (months % 12 !== 0) return `${months} months`;
  return months === 12 ? '1 year' : `${months / 12} years`;
}

interface Props {
  workspaceId: string;
  /** On a company profile: only what that company makes or guarantees, and a new program starts from it. */
  company?: { id: string; brand: string; coverMonths: number | null };
}

export const WarrantyProgramsCard: React.FC<Props> = ({ workspaceId, company }) => {
  const { toast } = useToast();
  const { can } = usePermissions();
  const editable = can('workspace.manage');
  const companyId = company?.id;
  const [programs, setPrograms] = useState<WarrantyProgram[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [editing, setEditing] = useState<WarrantyProgram | 'new' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await warrantyProgramsService.list(workspaceId);
      setPrograms(companyId ? all.filter((p) => p.brand_company_id === companyId || p.guarantor_company_id === companyId) : all);
      setFailed(null);
    } catch (e) {
      setFailed(message(e));
    }
  }, [workspaceId, companyId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (key: string, title: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast({ title, description: message(e), variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  const openTerms = (p: WarrantyProgram) => run(`terms-${p.id}`, 'Could not make the document', async () => {
    window.open(await warrantyProgramsService.termsUrl(workspaceId, p.id), '_blank', 'noopener,noreferrer');
  });

  const remove = (p: WarrantyProgram) => {
    if (!window.confirm(`Delete "${p.name}"? Certificates already issued stay as they are.`)) return;
    void run(`rm-${p.id}`, 'Could not delete the program', async () => {
      await warrantyProgramsService.remove(workspaceId, p.id);
      await load();
    });
  };

  const create = editable
    ? <Button size="sm" onClick={() => setEditing('new')}><Plus className="mr-1 h-3.5 w-3.5" /> Add program</Button>
    : undefined;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="max-w-2xl space-y-1">
          <CardTitle>Warranty Programs</CardTitle>
          <CardDescription>
            The warranty document we print for a brand. Choose a text from the knowledge base; the logo, the guarantor and the years are filled in.
            An active program joins every quote that has a matching product, and makes the certificate when it is sold.
          </CardDescription>
        </div>
        {programs && programs.length > 0 && create}
      </CardHeader>
      <CardContent className="p-0">
        {failed ? (
          <HubEmptyState
            variant="error"
            title="The warranty programs could not be read"
            description={failed}
            action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}
          />
        ) : !programs ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : programs.length === 0 ? (
          <HubEmptyState
            icon={ShieldCheck}
            title="No warranty programs yet"
            description="Add one for a brand whose products you sell with a warranty of your own."
            action={create}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Program</TableHead>
                <TableHead>Products</TableHead>
                <TableHead>Cover</TableHead>
                <TableHead>On Quotes</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {programs.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">
                    {p.name}
                    {p.problem && <div className="text-xs font-normal text-primary">{p.problem}</div>}
                  </TableCell>
                  <TableCell>
                    {p.brand}
                    <div className="text-xs text-muted-foreground">{p.model_terms.join(', ') || 'Every model'}</div>
                  </TableCell>
                  <TableCell>{coverLabel(p.cover_months)}</TableCell>
                  <TableCell>{p.attach_to_quotes ? 'Yes' : 'No'}</TableCell>
                  <TableCell><Badge variant={p.is_active ? 'success' : 'neutral'}>{p.is_active ? 'Active' : 'Off'}</Badge></TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button size="sm" variant="ghost" title="Open the terms as a PDF" aria-label="Open the terms as a PDF" disabled={!!busy || !!p.problem} onClick={() => void openTerms(p)}>
                      {busy === `terms-${p.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                    </Button>
                    {editable && (
                      <>
                        <Button size="sm" variant="ghost" title="Edit" aria-label="Edit" disabled={!!busy} onClick={() => setEditing(p)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="ghost" title="Delete" aria-label="Delete" disabled={!!busy} onClick={() => remove(p)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {editing && (
        <WarrantyProgramDialog workspaceId={workspaceId} program={editing === 'new' ? null : editing} company={company} onClose={() => setEditing(null)} onSaved={load} />
      )}
    </Card>
  );
};
