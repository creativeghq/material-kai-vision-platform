import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Trash2, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { mivaaApi } from '@/services/mivaaApiClient';
import { useToast } from '@/hooks/use-toast';

interface TempFileCleanupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface CleanupStats {
  pdf_files_deleted: number;
  pdf_files_size_mb: number;
  pdf_processor_folders_deleted: number;
  pdf_processor_size_mb: number;
  output_files_deleted: number;
  output_size_mb: number;
  pycache_folders_deleted: number;
  pycache_size_mb: number;
  temp_processing_files_deleted: number;
  temp_processing_size_mb: number;
  total_size_freed_mb: number;
  errors: string[];
}

export function TempFileCleanupModal({ open, onOpenChange }: TempFileCleanupModalProps) {
  const { toast } = useToast();
  const [maxAgeHours, setMaxAgeHours] = useState(24);
  const [isLoading, setIsLoading] = useState(false);
  const [previewStats, setPreviewStats] = useState<CleanupStats | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const handlePreview = async () => {
    setIsLoading(true);
    try {
      const response = await mivaaApi.request<{ stats: CleanupStats }>(
        `/api/system/cleanup-temp-files?max_age_hours=${maxAgeHours}&dry_run=true`,
        { method: 'POST' },
      );
      if (!response.success || !response.data) throw new Error(response.error || 'Failed to preview cleanup');
      const data = response.data;
      setPreviewStats(data.stats);
      setShowPreview(true);
    } catch (error: any) {
      toast({
        title: 'Preview Failed',
        description: error.message || 'Failed to preview temp file cleanup',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleCleanup = async () => {
    setIsLoading(true);
    try {
      const response = await mivaaApi.request<{ stats: CleanupStats }>(
        `/api/system/cleanup-temp-files?max_age_hours=${maxAgeHours}&dry_run=false`,
        { method: 'POST' },
      );
      if (!response.success || !response.data) throw new Error(response.error || 'Failed to cleanup temp files');
      const data = response.data;

      toast({
        title: 'Cleanup Complete',
        description: `Freed ${data.stats.total_size_freed_mb.toFixed(2)} MB of disk space`,
      });

      setPreviewStats(data.stats);
      setShowPreview(true);
    } catch (error: any) {
      toast({
        title: 'Cleanup Failed',
        description: error.message || 'Failed to cleanup temp files',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-[hsl(var(--accent-text))]" />
            System Temp File Cleanup
          </DialogTitle>
          <DialogDescription>
            Clean up temporary files to free disk space. This includes PDF files, processor folders, output files, and __pycache__ directories.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Configuration */}
          <div>
            <label htmlFor="maxAgeHours" className="block text-sm font-medium mb-2">
              Delete files older than (hours)
            </label>
            <input
              id="maxAgeHours"
              type="number"
              min="1"
              max="720"
              value={maxAgeHours}
              onChange={(e) => setMaxAgeHours(parseInt(e.target.value) || 24)}
              className="w-full px-3 py-2 border border-hairline rounded-md focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <p className="text-xs text-muted-foreground mt-1">
              Default: 24 hours. Recommended: 24-168 hours (1-7 days)
            </p>
          </div>

          {/* Preview Stats */}
          {showPreview && previewStats && (
            <div className="bg-surface-sunken border border-hairline rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-foreground" />
                Cleanup Statistics
              </h3>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-muted-foreground">PDF Files:</span>
                  <span className="ml-2 font-medium">{previewStats.pdf_files_deleted} files ({previewStats.pdf_files_size_mb.toFixed(2)} MB)</span>
                </div>
                <div>
                  <span className="text-muted-foreground">PDF Processor Folders:</span>
                  <span className="ml-2 font-medium">{previewStats.pdf_processor_folders_deleted} folders ({previewStats.pdf_processor_size_mb.toFixed(2)} MB)</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Output Files:</span>
                  <span className="ml-2 font-medium">{previewStats.output_files_deleted} files ({previewStats.output_size_mb.toFixed(2)} MB)</span>
                </div>
                <div>
                  <span className="text-muted-foreground">__pycache__ Folders:</span>
                  <span className="ml-2 font-medium">{previewStats.pycache_folders_deleted} folders ({previewStats.pycache_size_mb.toFixed(2)} MB)</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Temp Processing Files:</span>
                  <span className="ml-2 font-medium">{previewStats.temp_processing_files_deleted} items ({previewStats.temp_processing_size_mb.toFixed(2)} MB)</span>
                </div>
                <div className="col-span-2 pt-2 border-t border-hairline">
                  <span className="text-foreground font-semibold">Total Space Freed:</span>
                  <span className="ml-2 font-bold text-foreground">{previewStats.total_size_freed_mb.toFixed(2)} MB</span>
                </div>
              </div>

              {previewStats.errors && previewStats.errors.length > 0 && (
                <div className="mt-3 p-2 bg-destructive/10 border border-destructive/40 rounded">
                  <p className="text-xs font-semibold text-[hsl(var(--text-failed))] mb-1">Errors:</p>
                  <ul className="text-xs text-[hsl(var(--text-failed))] list-disc list-inside">
                    {previewStats.errors.map((error, idx) => (
                      <li key={idx}>{error}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Warning */}
          <div className="bg-[hsl(var(--accent-soft))] border border-hairline rounded-md p-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-5 w-5 text-[hsl(var(--accent-text))] flex-shrink-0 mt-0.5" />
              <div className="text-sm text-[hsl(var(--accent-text))]">
                <p className="font-semibold mb-1">⚠️ Warning</p>
                <p className="text-xs">
                  This will permanently delete temporary files older than {maxAgeHours} hours.
                  Preview the cleanup first to see what will be deleted.
                </p>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-4 border-t">
            <Button
              onClick={() => onOpenChange(false)}
              variant="outline"
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handlePreview}
              variant="outline"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Loading...
                </>
              ) : (
                'Preview Cleanup'
              )}
            </Button>
            <Button
              onClick={handleCleanup}
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Cleaning...
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4 mr-2" />
                  Run Cleanup
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


