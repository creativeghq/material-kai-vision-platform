import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Layers, Plus, Trash2, X, Link2 } from 'lucide-react';

import { HubEmptyState } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';

const RELATIONSHIPS = ['supplementary', 'specification', 'primary', 'related', 'certification'] as const;
type Relationship = (typeof RELATIONSHIPS)[number];

interface LinkRow {
  id: string;
  document_id: string;
  material_category_id: string;
  relationship_type: string;
}

interface Option { id: string; label: string }

export const CategoryDocLinks: React.FC = () => {
  const { activeWorkspaceId } = useWorkspace();
  const { toast } = useToast();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [docs, setDocs] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [productCounts, setProductCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<{ documentId?: string; categoryId?: string; relationship: Relationship }>({
    relationship: 'supplementary',
  });

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    const [linkRes, docRes, catRes, prodRes] = await Promise.all([
      supabase.from('kb_doc_category_links')
        .select('id, document_id, material_category_id, relationship_type')
        .eq('workspace_id', activeWorkspaceId)
        .order('created_at', { ascending: false }),
      supabase.from('kb_docs').select('id, title').eq('workspace_id', activeWorkspaceId).order('title'),
      supabase.from('material_categories').select('id, name').eq('is_active', true).order('name'),
      supabase.from('products').select('category_id').eq('workspace_id', activeWorkspaceId).not('category_id', 'is', null),
    ]);
    setLoading(false);
    const failed = [linkRes, docRes, catRes, prodRes].find((r) => r.error);
    if (failed?.error) {
      toast({ title: 'Category links not loaded', description: failed.error.message, variant: 'destructive' });
      return;
    }
    setLinks(linkRes.data ?? []);
    setDocs((docRes.data ?? []).map((d) => ({ id: d.id, label: d.title })));
    setCategories((catRes.data ?? []).map((c) => ({ id: c.id, label: c.name })));
    const counts: Record<string, number> = {};
    for (const p of prodRes.data ?? []) if (p.category_id) counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
    setProductCounts(counts);
  }, [activeWorkspaceId, toast]);

  useEffect(() => { void load(); }, [load]);

  const docTitle = useMemo(() => new Map(docs.map((d) => [d.id, d.label])), [docs]);
  const categoryName = useMemo(() => new Map(categories.map((c) => [c.id, c.label])), [categories]);

  const openCreate = () => {
    setDraft({ relationship: 'supplementary' });
    setOpen(true);
  };

  const save = async () => {
    if (!activeWorkspaceId || !draft.documentId || !draft.categoryId) return;
    setSaving(true);
    const { error } = await supabase.from('kb_doc_category_links').insert({
      workspace_id: activeWorkspaceId,
      document_id: draft.documentId,
      material_category_id: draft.categoryId,
      relationship_type: draft.relationship,
    });
    setSaving(false);
    if (error) {
      const description = error.code === '23505' ? 'This document is already linked to that category.' : error.message;
      toast({ title: 'Link not saved', description, variant: 'destructive' });
      return;
    }
    toast({ title: 'Linked', description: `Shown on every ${categoryName.get(draft.categoryId) ?? ''} product.` });
    setOpen(false);
    void load();
  };

  const remove = async (link: LinkRow) => {
    const label = `"${docTitle.get(link.document_id) ?? 'this document'}" from ${categoryName.get(link.material_category_id) ?? 'this category'}`;
    if (!window.confirm(`Unlink ${label}? Products keep any document attached to them directly.`)) return;
    const { error } = await supabase.from('kb_doc_category_links').delete().eq('id', link.id);
    if (error) {
      toast({ title: 'Link not removed', description: error.message, variant: 'destructive' });
      return;
    }
    setLinks((prev) => prev.filter((l) => l.id !== link.id));
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle>Category Links</CardTitle>
              <CardDescription>
                General guides that apply to every product of a category, including products imported later.
              </CardDescription>
            </div>
            <Button variant="secondary" onClick={openCreate} disabled={!activeWorkspaceId}>
              <Plus className="h-4 w-4 mr-2" />
              Link document to category
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="text-center py-8 text-sm text-muted-foreground">Loading category links…</div>
          ) : links.length === 0 ? (
            <HubEmptyState
              icon={Layers}
              title="No category links yet"
              description="Link a cleaning, delivery or installation guide to a category and it appears on every product in it, beside that product's own documents."
              action={<Button size="sm" onClick={openCreate}><Plus className="h-4 w-4 mr-2" />Link document to category</Button>}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Products</TableHead>
                  <TableHead>Relationship</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {links.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="max-w-[360px] font-medium truncate">
                      {docTitle.get(link.document_id) ?? '—'}
                    </TableCell>
                    <TableCell>{categoryName.get(link.material_category_id) ?? '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {productCounts[link.material_category_id] ?? 0}
                    </TableCell>
                    <TableCell><Badge variant="neutral" className="capitalize">{link.relationship_type}</Badge></TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => void remove(link)} aria-label="Unlink">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link Document to Category</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <FormField label="Document">
              <Select value={draft.documentId} onValueChange={(v) => setDraft((d) => ({ ...d, documentId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select document" /></SelectTrigger>
                <SelectContent>
                  {docs.map((d) => <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField
              label="Category"
              hint={draft.categoryId ? `${productCounts[draft.categoryId] ?? 0} products in this workspace today.` : undefined}
            >
              <Select value={draft.categoryId} onValueChange={(v) => setDraft((d) => ({ ...d, categoryId: v }))}>
                <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Relationship Type">
              <Select
                value={draft.relationship}
                onValueChange={(v) => setDraft((d) => ({ ...d, relationship: v as Relationship }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RELATIONSHIPS.map((r) => (
                    <SelectItem key={r} value={r} className="capitalize">{r.charAt(0).toUpperCase() + r.slice(1)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}><X />Cancel</Button>
            <Button onClick={() => void save()} disabled={saving || !draft.documentId || !draft.categoryId}>
              <Link2 />Create link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
