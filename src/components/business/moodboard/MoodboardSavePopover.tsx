import React, { useState, useEffect } from 'react';
import { BookmarkPlus, Loader2, Plus, Check } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/core/ui/popover';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { useToast } from '@/hooks/use-toast';
import { moodboardAPI } from '@/services/moodboardAPI';
import type { MoodBoard } from '@/types/materials';
import { getErrorMessage } from '@/utils/errorText';

interface MoodboardSavePopoverProps {
  mediaUrl: string;
  mediaType: 'image' | 'video';
  mediaTitle?: string;
  /**
   * The `generation_3d` row this media came from, when it came from one (#378 N7).
   *
   * Without it, saving a generated design to a moodboard left the generation unmarked and
   * `job-cleanup-cron` deleted it 15 days later — the image stayed on the board and the
   * generation behind it was reaped. Optional because most media saved here is not a generation.
   */
  generationId?: string | null;
  /** Custom trigger element. Defaults to a rose pill button. */
  children?: React.ReactNode;
  className?: string;
}

export const MoodboardSavePopover: React.FC<MoodboardSavePopoverProps> = ({
  mediaUrl,
  mediaType,
  mediaTitle,
  generationId,
  children,
  className,
}) => {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null); // moodboard id being saved
  const [moodboards, setMoodboards] = useState<MoodBoard[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) loadMoodboards();
  }, [open]);

  const loadMoodboards = async () => {
    try {
      setLoading(true);
      const data = await moodboardAPI.getUserMoodBoards();
      setMoodboards(data || []);
    } catch (error) {
      toast({ title: 'Could not load moodboards', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Stamp the generation this media came from, so the cleanup cron stops reaping it (#378 N7).
   *
   * Best-effort: the media is already ON the board by this point, and failing the whole save
   * because a retention stamp did not land would be the worse outcome. Logged rather than
   * swallowed — an empty catch here is how the flag went unwritten for a fortnight unnoticed.
   */
  const markSavedGeneration = async (moodboardId: string) => {
    if (!generationId) return;
    try {
      await moodboardAPI.markGenerationSaved(generationId, moodboardId);
    } catch (err) {
      console.error('[moodboard] saved the media but could not mark the generation as kept', err);
    }
  };

  const handleSave = async (moodboard: MoodBoard) => {
    try {
      setSaving(moodboard.id);
      await moodboardAPI.addMediaFromChat({
        moodboard_id: moodboard.id,
        source_url: mediaUrl,
        media_type: mediaType,
        media_title: mediaTitle,
      });
      await markSavedGeneration(moodboard.id);
      toast({ title: 'Saved!', description: `Added to "${moodboard.title}"` });
      setOpen(false);
    } catch (error) {
      toast({ title: 'Could not save to moodboard', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setSaving(null);
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) return;
    try {
      setCreating(true);
      const newMoodboard = await moodboardAPI.createMoodBoard({ title: newTitle.trim() });
      await moodboardAPI.addMediaFromChat({
        moodboard_id: newMoodboard.id,
        source_url: mediaUrl,
        media_type: mediaType,
        media_title: mediaTitle,
      });
      await markSavedGeneration(newMoodboard.id);
      toast({ title: 'Saved!', description: `Created "${newTitle.trim()}" and saved` });
      setOpen(false);
      setNewTitle('');
      setShowCreate(false);
    } catch (error) {
      toast({ title: 'Could not create moodboard', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {children ?? (
          <button
            className={`flex items-center gap-1.5 px-3 py-1.5 bg-destructive/10 hover:bg-destructive/20 border border-destructive/40 text-xs font-medium text-[hsl(var(--text-failed))] transition-colors ${className ?? ''}`}
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save to Moodboard
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2" align="end">
        <p className="text-xs font-semibold text-muted-foreground px-2 py-1 mb-1">Save to moodboard</p>

        {loading ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-0.5 max-h-48 overflow-y-auto">
            {moodboards.length === 0 && !showCreate && (
              <p className="text-xs text-muted-foreground text-center py-3"><NoneYet>No moodboards yet</NoneYet></p>
            )}
            {moodboards.map((mb) => (
              <button
                key={mb.id}
                onClick={() => handleSave(mb)}
                disabled={saving === mb.id}
                className="group w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md hover:bg-accent text-sm transition-colors disabled:opacity-60"
              >
                <span className="truncate text-left">{mb.title}</span>
                {saving === mb.id
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin flex-shrink-0" />
                  : <Check className="h-3.5 w-3.5 flex-shrink-0 opacity-0 group-hover:opacity-100" />
                }
              </button>
            ))}
          </div>
        )}

        <div className="border-t border-border mt-2 pt-2">
          {showCreate ? (
            <div className="flex gap-1.5">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                placeholder="New moodboard name..."
                className="h-7 text-xs"
                autoFocus
              />
              <Button
                size="sm"
                onClick={handleCreate}
                disabled={creating || !newTitle.trim()}
                className="h-7 px-2 text-xs"
              >
                {creating ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Add'}
              </Button>
            </div>
          ) : (
            <button
              onClick={() => setShowCreate(true)}
              className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-accent text-xs text-muted-foreground transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              New Moodboard
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
