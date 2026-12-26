import React from 'react';

import { HubMaterialImage } from '@/components/core/hub';

/** Marketing-safe product teaser card used on KB article pages, brand hubs and
 *  the brand index. Shows an anon-loadable thumbnail when available, else a
 *  placeholder. Click is owned by the parent (register funnel vs. product link). */
export const ProductTeaser: React.FC<{
  name: string;
  imageUrl?: string | null;
  cta: string;
  onClick: () => void;
}> = ({ name, imageUrl, cta, onClick }) => (
  <button type="button" onClick={onClick} className="group min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <HubMaterialImage src={imageUrl} className="aspect-square w-full rounded-xs" />
    <span className="mt-2.5 line-clamp-2 text-sm font-medium leading-snug group-hover:underline">{name}</span>
    <span className="mt-0.5 block text-sm text-muted-foreground">{cta}</span>
  </button>
);
