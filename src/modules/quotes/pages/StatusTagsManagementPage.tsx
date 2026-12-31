import React, { useCallback, useState, useEffect } from 'react';
import { Tags, Plus, Edit2, Trash2, Tag, Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { quotesService, StatusTag } from '../services/QuotesService';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { HubEmptyState } from '@/components/core/hub';
import { getErrorMessage } from '@/utils/errorText';
import { useWorkspace } from '@/contexts/WorkspaceContext';

export const StatusTagsManagement: React.FC = () => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [statusTags, setStatusTags] = useState<StatusTag[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingTag, setEditingTag] = useState<StatusTag | null>(null);

  // Form state
  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState('#3B82F6');
  const [tagDescription, setTagDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const loadStatusTags = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const tags = await quotesService.getStatusTags(activeWorkspaceId);
      setStatusTags(tags);
    } catch (error) {
      console.error('Error loading status tags:', error);
      toast({
        title: 'Could not load status tags',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, toast]);

  useEffect(() => { void loadStatusTags(); }, [loadStatusTags]);

  const handleSaveTag = async () => {
    if (!activeWorkspaceId) return;
    if (!tagName.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Tag name is required',
        variant: 'destructive',
      });
      return;
    }

    try {
      setSaving(true);
      const values = { name: tagName.trim(), color: tagColor, description: tagDescription.trim() || null };
      if (editingTag) await quotesService.updateStatusTag(editingTag.id, values);
      else await quotesService.createStatusTag({ workspace_id: activeWorkspaceId, ...values });

      toast({ title: editingTag ? 'Status tag updated' : 'Status tag created' });

      setShowCreateModal(false);
      resetForm();
      await loadStatusTags();
    } catch (error) {
      console.error('Error saving status tag:', error);
      const taken = (error as { code?: string })?.code === '23505';
      toast({
        title: 'Could not save the status tag',
        description: taken ? 'You already have a tag with this name.' : getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setTagName('');
    setTagColor('#3B82F6');
    setTagDescription('');
    setEditingTag(null);
  };

  const handleOpenEdit = (tag: StatusTag) => {
    setEditingTag(tag);
    setTagName(tag.name);
    setTagColor(tag.color);
    setTagDescription(tag.description ?? '');
    setShowCreateModal(true);
  };

  const handleDeleteTag = async (tag: StatusTag) => {
    if (!window.confirm(`Delete "${tag.name}"? Quotes that carry it go back to no tag.`)) return;
    try {
      await quotesService.deleteStatusTag(tag.id);
      await loadStatusTags();
    } catch (error) {
      toast({ title: 'Could not delete the status tag', description: getErrorMessage(error), variant: 'destructive' });
    }
  };

  const handleOpenCreate = () => {
    resetForm();
    setShowCreateModal(true);
  };

  const handleCloseModal = () => {
    setShowCreateModal(false);
    resetForm();
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={Tags} title="Status Tags Management" />
        <div className="flex items-center justify-center h-96">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <GlobalAdminHeader icon={Tags}
        title="Status Tags Management"
        description="Manage custom status tags for quote requests"
      />

      <div className="p-4 sm:p-6 space-y-6">
        <SectionHeader
          title="Status Tags"
          subtitle="Create and manage custom status tags for organizing quotes"
          actions={
            <Button onClick={handleOpenCreate} size="sm">
              <Plus /> Create Status Tag
            </Button>
          }
        />

        <div className="bg-card rounded-md border border-hairline">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tag Name</TableHead>
                <TableHead>Color</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {statusTags.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={5} className="p-0">
                    <HubEmptyState
                      icon={Tag}
                      title="No status tags yet"
                      description="A status tag is your own label on a quote request — “waiting on survey”, “priced”, “chasing”. They are how a busy pipeline stays sortable."
                      action={<Button size="sm" onClick={handleOpenCreate}><Plus /> Create Status Tag</Button>}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                statusTags.map((tag) => (
                  <TableRow key={tag.id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        <Tag className="h-4 w-4 text-muted-foreground" />
                        {tag.name}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-6 h-6 rounded border border-hairline"
                          style={{ backgroundColor: tag.color }}
                        />
                        <span className="text-sm text-muted-foreground">{tag.color}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-foreground">
                      {tag.description || <span className="text-muted-foreground">No description</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant={tag.is_system ? 'secondary' : 'outline'}>
                        {tag.is_system ? 'System' : 'Custom'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={tag.is_system}
                          aria-label="Edit tag"
                          title={tag.is_system ? 'System tags cannot be edited' : 'Edit tag'}
                          onClick={() => handleOpenEdit(tag)}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={tag.is_system}
                          aria-label="Delete tag"
                          title={tag.is_system ? 'System tags cannot be deleted' : 'Delete tag'}
                          onClick={() => void handleDeleteTag(tag)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Create/Edit Modal */}
      <Dialog open={showCreateModal} onOpenChange={handleCloseModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingTag ? 'Edit Status Tag' : 'Create Status Tag'}</DialogTitle>
            <DialogDescription>
              {editingTag ? 'Update the status tag details' : 'Create a new custom status tag for organizing quotes'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label htmlFor="statustagsmanagementpage-tag-name" className="text-sm font-medium text-foreground">Tag Name *</label>
              <Input id="statustagsmanagementpage-tag-name"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="e.g., Awaiting Approval"
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="statustagsmanagementpage-color" className="text-sm font-medium text-foreground">Color *</label>
              <div className="flex items-center gap-3 mt-1">
                <input id="statustagsmanagementpage-color"
                  type="color"
                  value={tagColor}
                  onChange={(e) => setTagColor(e.target.value)}
                  className="h-10 w-20 rounded border border-hairline cursor-pointer"
                />
                <Input
                  value={tagColor}
                  onChange={(e) => setTagColor(e.target.value)}
                  placeholder="#3B82F6"
                  className="flex-1"
                />
              </div>
            </div>
            <div>
              <label htmlFor="statustagsmanagementpage-description-optional" className="text-sm font-medium text-foreground">Description (Optional)</label>
              <Textarea id="statustagsmanagementpage-description-optional"
                value={tagDescription}
                onChange={(e) => setTagDescription(e.target.value)}
                placeholder="Describe when to use this tag..."
                className="mt-1"
                rows={3}
              />
            </div>
            <div className="flex justify-end gap-2 pt-4">
              <Button variant="outline" onClick={handleCloseModal}>
                <X />Cancel
              </Button>
              <Button
                onClick={handleSaveTag}
                disabled={saving || !tagName.trim()}
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    {editingTag ? 'Update Tag' : 'Create Tag'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
