import React, { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Link as LinkIcon, Mail, Star } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import type { ServiceItem } from '@/components/core/Profile/ProfileTab';
import { formatMoney } from '@/utils/decimal';
import { httpUrlOrNull } from '@/utils/safeUrl';

export interface ReviewStats {
  overall: number;
  count: number;
  dimensions: Record<string, number>;
  summary: string | null;
}

export interface PublicMoodboard {
  id: string;
  title: string;
  description?: string;
  updated_at: string;
  preview_url?: string;
}

export const DIMENSIONS: { key: string; label: string }[] = [
  { key: 'communication', label: 'Communication' },
  { key: 'expertise', label: 'Expertise' },
  { key: 'timeliness', label: 'Timeliness' },
  { key: 'value', label: 'Value' },
];

export function StarRow({ rating }: { rating: number }) {
  return (
    <span className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={`h-3 w-3 ${i <= Math.round(rating) ? 'fill-primary text-primary' : 'text-muted-foreground/30'}`}
        />
      ))}
    </span>
  );
}

export const servicePrice = (s: ServiceItem) => (s.list_price != null
  ? `${formatMoney(s.list_price, s.currency)}${s.unit ? ` / ${s.unit}` : ''} + VAT`
  : 'On request');

export function ServiceRow({
  service,
  onHire,
  isLast,
}: {
  service: ServiceItem;
  onHire: (serviceId: string) => void;
  isLast: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = service.description || (service.previous_work?.length ?? 0) > 0;

  return (
    <div className={`py-4 ${!isLast ? 'border-b border-hairline' : ''}`}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-base font-medium">{service.name}</span>
            <span className="text-sm tabular-nums text-muted-foreground">{servicePrice(service)}</span>
          </div>
          {service.description && !expanded && (
            <p className="text-sm text-muted-foreground mt-0.5 line-clamp-1">{service.description}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {hasDetails && (
            <button aria-label="Show or hide details"
              className="text-xs text-muted-foreground hover:text-primary transition-colors"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}
          <Button size="sm" variant="outline" className="shrink-0"
            onClick={() => onHire(service.id)}>
            <Mail />Hire
          </Button>
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="mt-3 space-y-2 text-sm text-muted-foreground leading-relaxed">
          {service.description && <p>{service.description}</p>}
          {(service.previous_work?.length ?? 0) > 0 && (
            <div className="space-y-1 pt-1">
              <p className="text-xs font-medium flex items-center gap-1 text-foreground/60">
                <LinkIcon className="h-3 w-3" /> Previous Work
              </p>
              {service.previous_work!.map((w, i) => (
                <div key={i} className="text-xs">
                  {httpUrlOrNull(w.url) ? (
                    <a href={httpUrlOrNull(w.url)!} target="_blank" rel="noopener noreferrer"
                      className="text-primary hover:underline flex items-center gap-1">
                      {w.title}<ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ) : (
                    <span>{w.title}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
