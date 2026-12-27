import React from 'react';

import type { SceneObject } from '@/services/sceneStudioService';
import { cn } from '@/lib/utils';

const LICENCES: Record<string, { name: string; url: string }> = {
  'CC-BY-4.0': { name: 'CC BY 4.0, modified', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'CC-BY-NC-4.0': { name: 'CC BY-NC 4.0, used with permission, modified', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  'Apache-2.0': { name: 'Apache 2.0, modified', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
  'Used-With-Permission': { name: 'used with permission, modified', url: 'https://www.ikea.com' },
  'CC0-1.0': { name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
};

/** Who made the free 3D models standing in the room: their licence asks for it wherever the room is shown. */
export const ModelCredits: React.FC<{ objects: Array<Pick<SceneObject, 'library_model' | 'removed_at'>>; className?: string }> = ({ objects, className }) => {
  const models = [...new Map(objects.flatMap((o) => (o.library_model && !o.removed_at ? [[o.library_model.source_url, o.library_model] as const] : []))).values()];
  if (!models.length) return null;
  return (
    <details className={cn('text-xs text-muted-foreground', className)}>
      <summary className="cursor-pointer">3D model credits</summary>
      <ul className="mt-1 space-y-0.5">
        {models.map((m) => {
          const licence = LICENCES[m.license];
          return (
            <li key={m.source_url}>
              <a href={m.source_url} target="_blank" rel="noreferrer" className="underline">{m.label}</a>, {m.authors.join(', ')},{' '}
              {licence ? <a href={licence.url} target="_blank" rel="noreferrer" className="underline">{licence.name}</a> : m.license}
            </li>
          );
        })}
      </ul>
    </details>
  );
};
