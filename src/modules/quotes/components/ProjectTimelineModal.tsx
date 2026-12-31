import React, { useState, useEffect, useRef } from 'react';
import { X, GitBranch, Pencil, Save, Loader2, CheckCircle2, Circle, Clock, XCircle } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { HubEmptyState } from '@/components/core/hub';
import { humanizeLabel } from '@/utils/humanize';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { quotesService, QuoteTimeline, TimelineStep } from '../services/QuotesService';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

interface ProjectTimelineModalProps {
  quoteId: string;
  quoteName: string;
  onClose: () => void;
  isAdmin?: boolean;
}

export const ProjectTimelineModal: React.FC<ProjectTimelineModalProps> = ({
  quoteId,
  quoteName,
  onClose,
  isAdmin = false,
}) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [timelineSteps, setTimelineSteps] = useState<TimelineStep[]>([]);
  const [quoteTimeline, setQuoteTimeline] = useState<QuoteTimeline[]>([]);
  const [editingStep, setEditingStep] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<string>('');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Hand-rolled overlay, not a Radix Dialog: Escape, the Tab trap and focus restore all have
  // to be wired explicitly. Without them focus stayed on the trigger BEHIND this, and Tab
  // walked the page underneath.
  useEscapeKey(true, onClose);
  useFocusTrap(overlayRef, true);

  useEffect(() => {
    loadTimeline();
  }, [quoteId]);

  const loadTimeline = async () => {
    try {
      setLoading(true);
      const [steps, timeline] = await Promise.all([
        quotesService.getTimelineSteps(),
        quotesService.getQuoteTimeline(quoteId),
      ]);
      setTimelineSteps(steps);
      setQuoteTimeline(timeline);
    } catch (error) {
      console.error('Error loading timeline:', error);
      toast({
        title: 'Could not load timeline',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleEditStep = (timelineEntry: QuoteTimeline) => {
    setEditingStep(timelineEntry.id);
    setEditStatus(timelineEntry.status);
    setEditNotes(timelineEntry.notes || '');
  };

  const handleSaveStep = async () => {
    if (!editingStep) return;

    try {
      setSaving(true);
      await quotesService.updateTimelineStep(editingStep, {
        status: editStatus as 'pending' | 'in_progress' | 'completed' | 'skipped',
        notes: editNotes.trim() || null,
      });
      toast({
        title: 'Success',
        description: 'Timeline step updated successfully',
      });
      setEditingStep(null);
      await loadTimeline();
    } catch (error) {
      console.error('Error updating timeline step:', error);
      toast({
        title: 'Could not update timeline step',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setEditingStep(null);
    setEditStatus('');
    setEditNotes('');
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'completed':
        return <CheckCircle2 className="h-5 w-5 text-[hsl(var(--success))]" />;
      case 'in_progress':
        return <Clock className="h-5 w-5 text-primary" />;
      case 'skipped':
        return <XCircle className="h-5 w-5 text-muted-foreground" />;
      default:
        return <Circle className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const getStatusBadge = (status: string) => {
    return (
      <Badge variant={status === 'completed' ? 'success' : status === 'in_progress' ? 'warning' : 'neutral'}>{humanizeLabel(status)}</Badge>
    );
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-end">
      <div
        ref={overlayRef}
        role="dialog"
        aria-modal="true"
        aria-label="Project timeline"
        className="bg-card h-full w-full max-w-2xl shadow-2xl flex flex-col animate-in slide-in-from-right"
      >
        <div className="flex items-center justify-between border-b border-hairline p-6">
          <div>
            <h2 className="text-2xl font-medium tracking-tight">Project Timeline</h2>
            <p className="text-muted-foreground mt-1">{quoteName}</p>
          </div>
          <Button aria-label="Close"
            onClick={onClose}
            variant="ghost"
            size="icon"
          >
            <X className="h-6 w-6" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
          ) : quoteTimeline.length === 0 ? (
            <HubEmptyState icon={GitBranch} title="No timeline initialized for this quote" />
          ) : (
            <div className="space-y-4">
              {quoteTimeline
                .sort((a, b) => {
                  const stepA = timelineSteps.find(s => s.id === a.timeline_step_id);
                  const stepB = timelineSteps.find(s => s.id === b.timeline_step_id);
                  return (stepA?.display_order || 0) - (stepB?.display_order || 0);
                })
                .map((timelineEntry, index) => {
                  const step = timelineSteps.find(s => s.id === timelineEntry.timeline_step_id);
                  if (!step) return null;

                  const isEditing = editingStep === timelineEntry.id;
                  const isLast = index === quoteTimeline.length - 1;

                  return (
                    <div key={timelineEntry.id} className="relative">
                      {!isLast && (
                        <div className="absolute left-[10px] top-[40px] bottom-[-16px] w-0.5 bg-border" />
                      )}

                      <div className="bg-surface-sunken border border-hairline rounded-lg p-4 relative">
                        <div className="flex items-start gap-4">
                          <div className="flex-shrink-0 mt-1">
                            {getStatusIcon(timelineEntry.status)}
                          </div>

                          <div className="flex-1">
                            <div className="flex items-start justify-between mb-2">
                              <div>
                                <h3 className="font-semibold text-foreground">{step.name}</h3>
                                {step.description && (
                                  <p className="text-sm text-muted-foreground mt-1">{step.description}</p>
                                )}
                              </div>
                              {getStatusBadge(timelineEntry.status)}
                            </div>

                            {isEditing && isAdmin ? (
                              <div className="space-y-3 mt-4 bg-card p-4 rounded border border-hairline">
                                <div>
                                  <label htmlFor="projecttimelinemodal-status" className="text-sm font-medium text-foreground">Status</label>
                                  <Select value={editStatus} onValueChange={setEditStatus}>
                                    <SelectTrigger id="projecttimelinemodal-status" className="mt-1">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="pending">Pending</SelectItem>
                                      <SelectItem value="in_progress">In Progress</SelectItem>
                                      <SelectItem value="completed">Completed</SelectItem>
                                      <SelectItem value="skipped">Skipped</SelectItem>
                                    </SelectContent>
                                  </Select>
                                </div>
                                <div>
                                  <label htmlFor="projecttimelinemodal-notes" className="text-sm font-medium text-foreground">Notes</label>
                                  <Textarea id="projecttimelinemodal-notes"
                                    value={editNotes}
                                    onChange={(e) => setEditNotes(e.target.value)}
                                    placeholder="Add notes about this step..."
                                    className="mt-1"
                                    rows={3}
                                  />
                                </div>
                                <div className="flex gap-2">
                                  <Button
                                    onClick={handleSaveStep}
                                    disabled={saving}
                                    size="sm"
                                  >
                                    {saving ? (
                                      <>
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                        Saving...
                                      </>
                                    ) : (
                                      <><Save className="h-4 w-4" />Save</>
                                    )}
                                  </Button>
                                  <Button
                                    onClick={handleCancelEdit}
                                    disabled={saving}
                                    size="sm"
                                    variant="outline"
                                  >
                                    <X className="h-4 w-4" />
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                {timelineEntry.notes && (
                                  <div className="mt-3 bg-card p-3 rounded border border-hairline">
                                    <p className="text-sm text-foreground">{timelineEntry.notes}</p>
                                  </div>
                                )}
                                {timelineEntry.completed_at && (
                                  <p className="text-xs text-muted-foreground mt-2">
                                    Completed: {formatDate(timelineEntry.completed_at)}
                                  </p>
                                )}
                                {isAdmin && (
                                  <Button
                                    onClick={() => handleEditStep(timelineEntry)}
                                    size="sm"
                                    variant="outline"
                                    className="mt-3"
                                  >
                                    <Pencil className="h-4 w-4" />
                                    Edit Step
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
