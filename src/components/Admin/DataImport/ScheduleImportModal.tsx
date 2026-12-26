/** Schedule Import Modal — the next run is computed and validated by the server, never here. */

import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import { Alert, AlertDescription } from '@/components/core/ui/alert';
import { Calendar, Loader2, AlertTriangle, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { edgeErrorMessage } from '@/utils/edgeError';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';

interface ImportJob {
  id: string;
  source_name: string;
  is_scheduled: boolean;
  cron_schedule: string | null;
  source_url: string | null;
  next_run_at: string | null;
  metadata?: { schedule_last_attempt?: { at?: string; status?: string; error?: string } } | null;
}

interface ScheduleImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: ImportJob;
  onScheduled: () => void;
}

const CRON_PRESETS = [
  { label: 'Every Hour', value: '0 * * * *', description: 'Runs at the start of every hour' },
  { label: 'Every 6 Hours', value: '0 */6 * * *', description: 'Runs every 6 hours' },
  { label: 'Every 12 Hours', value: '0 */12 * * *', description: 'Runs every 12 hours' },
  { label: 'Daily at Midnight', value: '0 0 * * *', description: 'Runs once per day at 00:00' },
  { label: 'Weekly (Sunday)', value: '0 0 * * 0', description: 'Runs every Sunday at midnight' },
  { label: 'Monthly (1st)', value: '0 0 1 * *', description: 'Runs on the 1st of each month' },
  { label: 'Custom', value: 'custom', description: 'Enter your own cron expression' },
];

const ScheduleImportModal: React.FC<ScheduleImportModalProps> = ({
  isOpen,
  onClose,
  job,
  onScheduled,
}) => {
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();
  const [selectedPreset, setSelectedPreset] = useState<string>(
    job.cron_schedule || '0 */6 * * *',
  );
  const [customCron, setCustomCron] = useState('');
  const [sourceUrl, setSourceUrl] = useState(job.source_url || '');
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastAttempt = job.metadata?.schedule_last_attempt;

  const handleSave = async () => {
    if (!sourceUrl) {
      setError('Source URL is required for scheduled imports');
      return;
    }

    const cronSchedule = selectedPreset === 'custom' ? customCron : selectedPreset;

    if (!cronSchedule) {
      setError('Please select a schedule or enter a custom cron expression');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const data = await saveSchedule(cronSchedule);
      toast({
        title: 'Schedule Saved',
        description: `Import will run ${getScheduleDescription(cronSchedule)} — next run ${formatDate(data.next_run_at, { withTime: true })}`,
      });

      onScheduled();
      onClose();
    } catch (err: any) {
      console.error('Schedule save error:', err);
      setError(err.message || 'Failed to save schedule');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    setError(null);

    try {
      await saveSchedule(null);

      toast({
        title: 'Schedule Removed',
        description: 'This import will no longer run automatically',
      });

      onScheduled();
      onClose();
    } catch (err: any) {
      console.error('Schedule delete error:', err);
      setError(err.message || 'Failed to remove schedule');
    } finally {
      setIsDeleting(false);
    }
  };

  const saveSchedule = async (cronSchedule: string | null): Promise<{ next_run_at: string }> => {
    if (!activeWorkspaceId) throw new Error('No active workspace');
    const { data, error: fnError } = await supabase.functions.invoke('xml-import-orchestrator', {
      body: {
        action: 'schedule',
        workspace_id: activeWorkspaceId,
        job_id: job.id,
        cron_schedule: cronSchedule,
        source_url: sourceUrl,
      },
    });
    if (fnError) throw new Error(await edgeErrorMessage(fnError, 'Failed to save schedule'));
    if (!data?.success) throw new Error(data?.error || 'Failed to save schedule');
    return data;
  };

  const getScheduleDescription = (cronSchedule: string): string => {
    const preset = CRON_PRESETS.find((p) => p.value === cronSchedule);
    return preset ? preset.description.toLowerCase() : 'on custom schedule';
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl bg-card text-card-foreground border-border">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calendar className="h-6 w-6 text-muted-foreground" />
            Schedule Recurring Import
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Configure automatic imports for: <strong>{job.source_name}</strong>
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="space-y-4">
          {/* Source URL */}
          <div className="space-y-2">
            <Label htmlFor="source-url" className="text-foreground">
              Source URL <span className="text-[hsl(var(--text-failed))]">*</span>
            </Label>
            <Input
              id="source-url"
              placeholder="https://example.com/catalog.xml"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              className="bg-background border-input text-foreground"
            />
            <p className="text-xs text-muted-foreground">
              URL to fetch the XML file from on each scheduled run
            </p>
          </div>

          {/* Schedule Preset */}
          <div className="space-y-2">
            <Label htmlFor="schedule" className="text-foreground">
              Schedule <span className="text-[hsl(var(--text-failed))]">*</span>
            </Label>
            <Select value={selectedPreset} onValueChange={setSelectedPreset}>
              <SelectTrigger id="schedule" className="bg-background border-input text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-background border-input">
                {CRON_PRESETS.map((preset) => (
                  <SelectItem key={preset.value} value={preset.value}>
                    <div>
                      <div className="font-medium">{preset.label}</div>
                      <div className="text-xs text-muted-foreground">{preset.description}</div>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Custom Cron Expression */}
          {selectedPreset === 'custom' && (
            <div className="space-y-2">
              <Label htmlFor="custom-cron" className="text-foreground">
                Custom Cron Expression
              </Label>
              <Input
                id="custom-cron"
                placeholder="0 */6 * * *"
                value={customCron}
                onChange={(e) => setCustomCron(e.target.value)}
                className="bg-background border-input text-foreground font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Format: minute hour day month dayOfWeek (e.g., "0 */6 * * *" for every 6 hours)
              </p>
            </div>
          )}

          {/* Current Schedule Info */}
          {job.is_scheduled && job.next_run_at && (
            <div className="p-3 bg-muted border border-hairline rounded text-sm">
              <strong>Current Schedule:</strong> {job.cron_schedule}
              <br />
              <strong>Next Run:</strong> {formatDate(job.next_run_at, { withTime: true })} (UTC schedule)
            </div>
          )}
          {lastAttempt && (
            <div className={`p-3 rounded text-sm border ${lastAttempt.status === 'dispatched' ? 'border-border' : 'border-destructive/40 bg-destructive/5'}`}>
              <strong>Last scheduled run:</strong> {lastAttempt.status}
              {lastAttempt.at && <> · {formatDate(lastAttempt.at, { withTime: true })}</>}
              {lastAttempt.error && <p className="text-xs text-muted-foreground mt-1 break-words">{lastAttempt.error}</p>}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex justify-between pt-4 border-t border-border">
          <div>
            {job.is_scheduled && (
              <Button
                variant="outline"
                onClick={handleDelete}
                disabled={isDeleting || isSaving}
                className="bg-destructive/10 border-destructive/40 text-[hsl(var(--text-failed))] hover:bg-destructive/10"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Removing...
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4 mr-2" />
                    Remove Schedule
                  </>
                )}
              </Button>
            )}
          </div>

          <div className="flex gap-3">
            <Button variant="outline" onClick={onClose} disabled={isSaving || isDeleting}>
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={isSaving || isDeleting}
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Calendar className="h-4 w-4 mr-2" />
                  {job.is_scheduled ? 'Update Schedule' : 'Save Schedule'}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ScheduleImportModal;

