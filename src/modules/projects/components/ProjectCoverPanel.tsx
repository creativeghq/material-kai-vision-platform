/** The project's own picture across the page, with where the project stands under it. */
import React, { useMemo, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

import { HubStageBar } from '@/components/core/hub';
import type { ProjectCoverCandidate, ProjectWithClient } from '../services/projectsService';
import { describeCoverSource, resolveProjectCover } from '../utils/projectCover';
import { projectCoverInput } from '../utils/projectPresentation';
import { projectCoverSrc } from './ProjectCard';
import { ProjectCoverDialog } from './ProjectCoverDialog';

interface ProjectCoverPanelProps {
  project: ProjectWithClient;
  isOwner: boolean;
  /** Top moodboard candidate, fetched once by the page so the header thumbnail agrees with this. */
  candidate: ProjectCoverCandidate | null | undefined;
  onProjectPatched?: (patch: Partial<ProjectWithClient>) => void;
  /** Shown on the picture. */
  label?: React.ReactNode;
  stages?: { names: readonly string[]; done: number } | null;
}

export const ProjectCoverPanel: React.FC<ProjectCoverPanelProps> = ({
  project, isOwner, candidate, onProjectPatched, label, stages,
}) => {
  const [open, setOpen] = useState(false);
  const cover = useMemo(() => resolveProjectCover(projectCoverInput(project), candidate), [project, candidate]);

  return (
    <>
      <section aria-label="Cover">
        <div className="on-photo relative h-[220px] overflow-hidden rounded-xs sm:h-[300px]">
          <img src={projectCoverSrc(cover, 'display')} alt="" decoding="async" className="h-full w-full object-cover" />
          {label && (
            <div className="absolute bottom-3.5 left-3.5 max-w-[calc(100%-1.75rem)] rounded-[3px] bg-[hsl(var(--photo-label))] px-4 py-3 text-white">
              {label}
            </div>
          )}
          {isOwner && (
            <button
              type="button"
              title={describeCoverSource(cover)}
              onClick={() => setOpen(true)}
              className="absolute right-3.5 top-3.5 inline-flex h-[34px] items-center gap-[7px] rounded-sm bg-[hsl(var(--photo-label))] px-3 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ImageIcon className="h-4 w-4" aria-hidden="true" />
              Change Cover
            </button>
          )}
        </div>
        {stages && <HubStageBar className="mt-3" stages={stages.names} done={stages.done} />}
      </section>
      {isOwner && open && (
        <ProjectCoverDialog
          project={project}
          open={open}
          onOpenChange={setOpen}
          currentCover={cover}
          onSaved={(url) => onProjectPatched?.({ cover_image_url: url })}
        />
      )}
    </>
  );
};
