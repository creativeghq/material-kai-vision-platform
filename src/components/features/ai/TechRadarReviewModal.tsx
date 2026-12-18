/**
 * TechRadarReviewModal — inline modal triggered by Pepper's `tech_radar_form_open`
 * chunk. Lets the user describe a solution to review (and optionally start a
 * background monitor) without learning the tool schema. On submit it posts a
 * structured follow-up message that re-invokes `review_solution` / `track_tech_radar`.
 *
 * Mirrors JobSitesFormModal: the modal trades one chunk-emit for a proper form,
 * then collapses back into the chat-tool flow on submit.
 */

import { useId, useEffect, useState } from 'react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/core/ui/select';

export type TechRadarFormState = {
  prefill?: {
    title?: string;
    component?: string;
    repo?: string;
    current_approach?: string;
    constraints?: string;
    /** Opened from `track_tech_radar` it is a monitor, so the cadence arrives with it. */
    review_interval_hours?: number;
  };
} | null;

interface Props {
  state: TechRadarFormState;
  onClose: () => void;
  /** Sent as a follow-up user message; the agent parses it and calls the radar tools. */
  onSubmit: (followupMessage: string) => void;
}

const CADENCE_OPTIONS = [
  { value: 'once', label: 'Just Review Once (No Monitor)' },
  { value: '24',   label: 'Watch Daily' },
  { value: '168',  label: 'Watch Weekly' },
  { value: '720',  label: 'Watch Monthly' },
] as const;

const cadenceFor = (hours?: number): string =>
  !hours ? 'once' : hours <= 24 ? '24' : hours <= 168 ? '168' : '720';

export function TechRadarReviewModal({ state, onClose, onSubmit }: Props) {
  const uid = useId();
  const open = !!state;
  const [title, setTitle] = useState(state?.prefill?.title || '');
  const [component, setComponent] = useState(state?.prefill?.component || '');
  const [repo, setRepo] = useState(state?.prefill?.repo || '');
  const [currentApproach, setCurrentApproach] = useState(state?.prefill?.current_approach || '');
  const [constraints, setConstraints] = useState(state?.prefill?.constraints || '');
  const [cadence, setCadence] = useState<string>(cadenceFor(state?.prefill?.review_interval_hours));

  useEffect(() => {
    if (state) {
      setTitle(state.prefill?.title || '');
      setComponent(state.prefill?.component || '');
      setRepo(state.prefill?.repo || '');
      setCurrentApproach(state.prefill?.current_approach || '');
      setConstraints(state.prefill?.constraints || '');
      setCadence(cadenceFor(state.prefill?.review_interval_hours));
    }
  }, [state]);

  const handleSubmit = () => {
    if (!title.trim() || !currentApproach.trim()) return;
    const parts: string[] = [];
    if (cadence === 'once') {
      parts.push('Run a Tech Radar review using review_solution (save=true).');
    } else {
      parts.push('Set up a Tech Radar monitor using track_tech_radar (action: "create").');
      parts.push(`- review_interval_hours: ${cadence}`);
    }
    parts.push(`- title: ${title.trim()}`);
    if (component.trim()) parts.push(`- component: ${component.trim()}`);
    if (repo.trim()) parts.push(`- repo: ${repo.trim()}`);
    parts.push(`- current_approach: ${currentApproach.trim()}`);
    if (constraints.trim()) parts.push(`- constraints: ${constraints.trim()}`);
    parts.push('Show me the findings grouped by ring when done.');
    onSubmit(parts.join('\n'));
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Tech Radar — review a solution</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor={`${uid}-title`} className="text-xs">What are we reviewing?</Label>
            <Input id={`${uid}-title`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="PDF OCR pipeline" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`${uid}-component`} className="text-xs">Component / Area (optional)</Label>
              <Input id={`${uid}-component`} value={component} onChange={(e) => setComponent(e.target.value)} placeholder="ocr" />
            </div>
            <div>
              <Label htmlFor={`${uid}-repo`} className="text-xs">Repo (optional)</Label>
              <Input id={`${uid}-repo`} value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repo" />
            </div>
          </div>
          <div>
            <Label htmlFor={`${uid}-current-approach`} className="text-xs">How does it work today?</Label>
            <Textarea id={`${uid}-current-approach`}
              value={currentApproach}
              onChange={(e) => setCurrentApproach(e.target.value)}
              placeholder="PaddleOCR-VL structural pass on Modal (PP-DocLayoutV2 detector + 0.9B VLM); layout regions + OCR text + figure boxes per page; bbox normalized 0..1; metrics in paddleocr_metrics."
              rows={4}
            />
          </div>
          <div>
            <Label htmlFor={`${uid}-constraints`} className="text-xs">Constraints to Respect (optional)</Label>
            <Textarea id={`${uid}-constraints`}
              value={constraints}
              onChange={(e) => setConstraints(e.target.value)}
              placeholder="Must run on our HF endpoints, &lt; $0.02/page, no new SaaS vendor."
              rows={2}
            />
          </div>
          <div>
            <Label htmlFor={`${uid}-cadence`} className="text-xs">Cadence</Label>
            <Select value={cadence} onValueChange={setCadence}>
              <SelectTrigger id={`${uid}-cadence`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {CADENCE_OPTIONS.map(o => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={!title.trim() || !currentApproach.trim()}>
            Send to Pepper
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
