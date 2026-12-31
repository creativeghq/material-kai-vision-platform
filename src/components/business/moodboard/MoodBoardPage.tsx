import { useState, useEffect, useCallback } from 'react';
import { Plus, Palette, FileText, Trash2, Loader2, Layers, X, Globe, Image, MoreHorizontal } from 'lucide-react';

import { HubEmptyState, HubLead, HubMaterialImage } from '@/components/core/hub';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import {
  moodboardAPI,
  type CreateMoodBoardData,
} from '@/services/moodboardAPI';
import type { MoodBoard } from '@/types/materials';
import { createProposalFromMoodboard } from '@/components/business/moodboard/createProposalFromMoodboard';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import { TemplatePickerDialog } from '@/components/features/templates/TemplatePickerDialog';
import { formatDate } from '@/utils/datetime';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/utils/errorText';

/** Where each picture lies in a board's 3 x 3 cover, by how many there are. */
const SLABS: Record<number, string[]> = {
  1: ['col-span-3 row-span-3'],
  2: ['col-span-2 row-span-3', 'row-span-3'],
  3: ['col-span-2 row-span-3', 'row-span-2', ''],
  4: ['col-span-2 row-span-3', '', '', ''],
};

export const MoodBoardPage = () => {
  const [moodboards, setMoodboards] = useState<MoodBoard[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [creatingProposal, setCreatingProposal] = useState<string | null>(null);
  const { toast } = useToast();
  const navigate = useNavigate();

  const [newMoodBoard, setNewMoodBoard] = useState<CreateMoodBoardData>({
    title: '',
    description: '',
    is_public: false,
    view_preference: 'grid',
  });

  const loadMoodBoards = useCallback(async () => {
    try {
      const boards = await moodboardAPI.getUserMoodBoards();
      setMoodboards(boards);
    } catch (error) {
      console.error('Error loading moodboards:', error);
      toast({
        title: 'Could not load your moodboards',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadMoodBoards();
  }, [loadMoodBoards]);

  const handleCreateMoodBoard = async () => {
    if (!newMoodBoard.title.trim()) {
      toast({
        title: 'Error',
        description: 'Please enter a title for your moodboard',
        variant: 'destructive',
      });
      return;
    }

    setCreating(true);
    try {
      const board = await moodboardAPI.createMoodBoard(newMoodBoard);
      setMoodboards((prev) => [board, ...prev]);
      setShowCreateDialog(false);
      setNewMoodBoard({
        title: '',
        description: '',
        is_public: false,
        view_preference: 'grid',
      });
      toast({
        title: 'Success',
        description: `MoodBoard "${board.title}" created successfully`,
      });
    } catch (error) {
      console.error('Error creating moodboard:', error);
      toast({
        title: 'Could not create moodboard',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleCreateProposal = async (moodboardId: string, moodboardTitle: string) => {
    setCreatingProposal(moodboardId);
    try {
      // Shared path with the detail page: carries project + client + moodboard_id FK and adds
      // every item (catalog + non-catalog). Was a divergent copy that dropped all three.
      const { quoteId, itemCount } = await createProposalFromMoodboard(moodboardId, moodboardTitle);
      toast({ title: 'Proposal Created', description: `Quote created with ${itemCount} items from "${moodboardTitle}"` });
      navigate(`/quotes?quote=${quoteId}`);
    } catch (error: any) {
      console.error('Error creating proposal:', error);
      toast({ title: 'Error', description: error?.message ?? 'Failed to create proposal from moodboard', variant: 'destructive' });
    } finally {
      setCreatingProposal(null);
    }
  };

  const handleDeleteMoodBoard = async (id: string, title: string) => {
    if (!confirm(`Are you sure you want to delete "${title}"?`)) return;

    try {
      await moodboardAPI.deleteMoodBoard(id);
      setMoodboards((prev) => prev.filter((board) => board.id !== id));
      toast({
        title: 'Success',
        description: `MoodBoard "${title}" deleted successfully`,
      });
    } catch (error) {
      console.error('Error deleting moodboard:', error);
      toast({
        title: 'Could not delete moodboard',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  const allItems = moodboards.flatMap((b) => b.items || []);
  const collected = allItems.filter((i) => i.material_id).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
          <p className="mt-2 text-muted-foreground">
            Loading your moodboards...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        icon={Palette}
        title="MoodBoards"
        subtitle="Organize and curate your favorite materials"
        actions={
          <>
            {/* Board shells you always start from (#322). */}
            <Button onClick={() => setTemplatePickerOpen(true)} variant="outline" size="sm">
              <Layers className="h-4 w-4 mr-2" />
              From Template
            </Button>
            <Button
              onClick={() => setShowCreateDialog(true)}
              size="sm"
            >
              <Plus className="h-4 w-4 mr-2" />
              New MoodBoard
            </Button>
          </>
        }
      />

      <TemplatePickerDialog
        entityType="moodboard"
        open={templatePickerOpen}
        onOpenChange={setTemplatePickerOpen}
      />

      {/* Main Content */}
      <div className="page-container py-6">
        {moodboards.length === 0 ? (
        <HubEmptyState
          icon={Palette}
          title="No MoodBoards Yet"
          description="Create your first moodboard to start organizing materials."
          action={<Button onClick={() => setShowCreateDialog(true)}><Plus className="h-4 w-4" />Create Your First Moodboard</Button>}
        />
      ) : (
        <>
        <HubLead
          lead={{ label: 'Materials Collected', icon: Layers, value: String(collected) }}
          figures={[
            { label: 'Boards', icon: Palette, value: moodboards.length },
            { label: 'Shared', icon: Globe, value: moodboards.filter((b) => b.isPublic).length },
            { label: 'Media', icon: Image, value: allItems.length - collected },
          ]}
        />
        <ul className="mt-6 grid grid-cols-1 gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
          {moodboards.map((board) => {
            const items = board.items || [];
            const materials = items.filter((i) => i.material_id).length;
            const media = items.length - materials;
            const pictures = items
              .map((i) => i.material?.thumbnail_url ?? (i.media_type === 'image' ? i.media_url : undefined))
              .filter((u): u is string => !!u).slice(0, 4);
            return (
              <li key={board.id} className="min-w-0">
                <Link to={`/moodboard/${board.id}`} aria-label={`Open ${board.title}`}
                  className="grid h-56 grid-cols-3 grid-rows-3 gap-[5px] overflow-hidden rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                  {(pictures.length ? pictures : [null]).map((src, i, all) => (
                    <HubMaterialImage key={i} src={src} iconClassName="h-8 w-8" className={cn('h-full w-full', SLABS[all.length][i])} />
                  ))}
                </Link>
                <div className="mt-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-lg font-medium leading-tight tracking-tight">
                      <Link to={`/moodboard/${board.id}`} className="min-w-0 break-words hover:underline">{board.title}</Link>
                      <Badge variant={board.isPublic ? 'success' : 'neutral'}>{board.isPublic ? 'Public' : 'Private'}</Badge>
                    </h2>
                    {board.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{board.description}</p>}
                    <p className="mt-1 text-sm text-muted-foreground">
                      {`${materials} material${materials === 1 ? '' : 's'}${media > 0 ? ` · ${media} picture${media === 1 ? '' : 's'}` : ''} · ${formatDate(board.createdAt)}`}
                    </p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="shrink-0" aria-label={`Actions for ${board.title}`}>
                        {creatingProposal === board.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem disabled={items.length === 0 || creatingProposal === board.id} onSelect={() => void handleCreateProposal(board.id, board.title)}>
                        <FileText className="mr-2 h-4 w-4" />Create Proposal
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void handleDeleteMoodBoard(board.id, board.title)}>
                        <Trash2 className="mr-2 h-4 w-4" />Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}
      </div>

      {/* Create MoodBoard Dialog */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create New MoodBoard</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <Label htmlFor="title">Title</Label>
              <Input
                id="title"
                value={newMoodBoard.title}
                onChange={(e) =>
                  setNewMoodBoard((prev) => ({
                    ...prev,
                    title: e.target.value,
                  }))
                }
                placeholder="Enter moodboard title..."
              />
            </div>

            <div>
              <Label htmlFor="description">Description (optional)</Label>
              <Textarea
                id="description"
                value={newMoodBoard.description}
                onChange={(e) =>
                  setNewMoodBoard((prev) => ({
                    ...prev,
                    description: e.target.value,
                  }))
                }
                placeholder="Describe your moodboard..."
                rows={3}
              />
            </div>

            <div className="flex items-center space-x-2">
              <Switch
                id="public"
                checked={newMoodBoard.is_public}
                onCheckedChange={(checked: boolean) =>
                  setNewMoodBoard((prev) => ({
                    ...prev,
                    is_public: checked,
                  }))
                }
              />
              <Label htmlFor="public">Make this moodboard public</Label>
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                variant="outline"
                onClick={() => setShowCreateDialog(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setShowCreateDialog(false);
                  }
                }}
                className="flex-1"
              >
                <X />Cancel
              </Button>
              <Button
                onClick={handleCreateMoodBoard}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleCreateMoodBoard();
                  }
                }}
                disabled={creating}
                className="flex-1"
              >
                {creating ? <Loader2 className="animate-spin" /> : <Plus />}{creating ? 'Creating...' : 'Create MoodBoard'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
