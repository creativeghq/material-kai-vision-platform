import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { LabKey } from '@/lib/labs/labSpec';
import { fetchLabPath } from '@/services/productLabService';

/** Renders nothing while no public article carries the lab. */
export const LabArticleLink: React.FC<{ lab: LabKey; query?: URLSearchParams; children: React.ReactNode }> = ({ lab, query, children }) => {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchLabPath(lab).then((p) => { if (live) setPath(p); }).catch((err) => console.error('[LabArticleLink]', err));
    return () => { live = false; };
  }, [lab]);
  if (!path) return null;
  return (
    <Link to={query ? `${path}?${query}` : path} className="inline-flex items-center gap-1.5 text-sm font-medium text-[hsl(var(--accent-text))] hover:underline">
      <BookOpen className="h-4 w-4" />{children}
    </Link>
  );
};
