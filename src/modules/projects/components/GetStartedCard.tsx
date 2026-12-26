/** The first steps of a new project, each ticked off by the data itself and linking to where it is done. */
import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Circle, Loader2, Rocket, X } from 'lucide-react';

import { HubListRow, HubSection } from '@/components/core/hub';
import { Button } from '@/components/core/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/core/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useUserRole } from '@/hooks/useUserRole';
import { projectsService, type ProjectSetup, type ProjectWithClient } from '../services/projectsService';
import { ClientPicker, type ClientPickerValue } from './ClientPicker';
import type { ProjectTab } from '../projectSections';
import { isProjectKind, projectParts, type ProjectKind } from '../projectKinds';

interface Step {
  id: string;
  label: string;
  done: boolean;
  action: string;
  run: () => void;
}

const DESIGN_STEP: Record<ProjectKind, { tab: ProjectTab; label: string } | null> = {
  general: null,
  design_supply: { tab: 'moodboards', label: 'Start a moodboard' },
  fit_out: { tab: 'plan', label: 'Build the estimate' },
  construction: { tab: 'plan', label: 'Build the estimate' },
};

export const GetStartedCard: React.FC<{
  project: ProjectWithClient;
  setup: ProjectSetup;
  onOpenSection: (tab: ProjectTab) => void;
  onInvite: () => void;
  onClientSet: (patch: Partial<ProjectWithClient>) => void;
}> = ({ project, setup, onOpenSection, onInvite, onClientSet }) => {
  const kind: ProjectKind = isProjectKind(project.kind) ? project.kind : 'fit_out';
  const parts = projectParts(project);
  const [pickingClient, setPickingClient] = useState(false);

  const designStep = DESIGN_STEP[kind];
  const design = designStep && parts.has(designStep.tab) ? designStep : null;
  const steps: Step[] = [
    { id: 'client', label: 'Add the client', done: setup.has_client, action: 'Add client', run: () => setPickingClient(true) },
    ...(parts.has('rooms') ? [{ id: 'rooms', label: 'Add the rooms', done: setup.rooms > 0, action: 'Open Rooms', run: () => onOpenSection('rooms') }] : []),
    ...(design ? [{
      id: 'design',
      label: design.label,
      done: design.tab === 'plan' ? setup.plans > 0 || setup.takeoff_drawings > 0 : setup.moodboards > 0,
      action: 'Open',
      run: () => onOpenSection(design.tab),
    }] : []),
    ...(parts.has('quotes') ? [{ id: 'quote', label: 'Send the client a quote', done: setup.quotes > 0, action: 'Open Quotes', run: () => onOpenSection('quotes') }] : []),
    ...(parts.has('tasks') ? [{ id: 'tasks', label: 'Plan the work', done: setup.tasks > 0, action: 'Open Tasks', run: () => onOpenSection('tasks') }] : []),
    { id: 'invite', label: 'Invite the client to follow along', done: setup.collaborators > 0, action: 'Invite', run: onInvite },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;

  return (
    <HubSection icon={Rocket} title="Get Started" note={`${done} of ${steps.length} done`}>
      {steps.filter((s) => !s.done).map((s) => (
        <HubListRow
          key={s.id}
          icon={Circle}
          attention
          title={s.label}
          end={<Button size="sm" variant="outline" onClick={s.run}><ArrowRight className="h-4 w-4" />{s.action}</Button>}
        />
      ))}
      {done > 0 && (
        <p className="flex gap-2 pt-3 text-sm text-muted-foreground">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Done: {steps.filter((s) => s.done).map((s) => s.label).join(', ')}
        </p>
      )}
      <SetClientDialog
        open={pickingClient}
        onOpenChange={setPickingClient}
        projectId={project.id}
        onSaved={onClientSet}
      />
    </HubSection>
  );
};

const SetClientDialog: React.FC<{
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  onSaved: (patch: Partial<ProjectWithClient>) => void;
}> = ({ open, onOpenChange, projectId, onSaved }) => {
  const { toast } = useToast();
  const { isAdmin } = useUserRole();
  const [value, setValue] = useState<ClientPickerValue>({ client_company_id: null, client_contact_id: null });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await projectsService.updateProject(projectId, {
        client_company_id: value.client_company_id,
        client_contact_id: value.client_contact_id,
      });
      const fresh = await projectsService.getProject(projectId);
      if (fresh) onSaved({
        client_company_id: fresh.client_company_id,
        client_contact_id: fresh.client_contact_id,
        client_company: fresh.client_company,
        client_contact: fresh.client_contact,
      });
      toast({ title: 'Client added' });
      onOpenChange(false);
    } catch (e) {
      toast({ title: 'Could not set the client', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add the Client</DialogTitle>
          <DialogDescription>Who this project is for. Quotes, invoices and the client invite use it.</DialogDescription>
        </DialogHeader>
        <ClientPicker value={value} onChange={setValue} disabled={saving} mode={isAdmin ? 'admin' : 'simple'} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}><X />Cancel</Button>
          <Button onClick={save} disabled={saving || (!value.client_company_id && !value.client_contact_id)}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
