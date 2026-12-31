import React, { useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Globe, Link as LinkIcon, Mail, MapPin } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import type { ServiceItem } from '@/components/core/Profile/ProfileTab';
import { formatMoney } from '@/utils/decimal';
import { httpUrlOrNull } from '@/utils/safeUrl';
import { BookingWidget } from './BookingWidget';
import { StarRow } from './StarRow';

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

const DIMENSIONS: { key: string; label: string }[] = [
  { key: 'communication', label: 'Communication' },
  { key: 'expertise', label: 'Expertise' },
  { key: 'timeliness', label: 'Timeliness' },
  { key: 'value', label: 'Value' },
];

/** The average per review question. Nothing when no review answered any. */
export function ReviewDimensions({ stats }: { stats: ReviewStats }) {
  const rated = DIMENSIONS.filter((d) => stats.dimensions[d.key] != null);
  if (!rated.length) return null;
  return (
    <div className="border-t border-hairline pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
      {rated.map((d) => (
        <div key={d.key} className="flex flex-col items-center gap-1 text-center">
          <StarRow rating={stats.dimensions[d.key]} />
          <p className="text-xs text-muted-foreground">{d.label}</p>
          <p className="text-xs font-medium tabular-nums">{stats.dimensions[d.key].toFixed(2)}</p>
        </div>
      ))}
    </div>
  );
}

export function ContactLines({ location, websiteUrl }: { location: string | null; websiteUrl: string | null }) {
  const href = httpUrlOrNull(websiteUrl);
  return (
    <>
      {location && (
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary shrink-0" />{location}
        </p>
      )}
      {href && (
        <a href={href} target="_blank" rel="noopener noreferrer" className="text-sm text-primary hover:underline flex items-center gap-2">
          <Globe className="h-4 w-4 shrink-0" />{websiteUrl}<ExternalLink className="h-3.5 w-3.5" />
        </a>
      )}
    </>
  );
}

export function SkillTags({ tags }: { tags: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {tags.map((tag) => <li key={tag} className="rounded-xs bg-tile px-3.5 py-2 text-base">{tag}</li>)}
    </ul>
  );
}

/** The services a visitor can hire, and booking a time for one. */
export function ServiceList({ services, onHire, profileUserId, profileName }: {
  services: ServiceItem[];
  onHire: (serviceId: string) => void;
  profileUserId: string;
  profileName: string;
}) {
  return (
    <>
      <div className="dashboard-card px-6 py-2">
        {services.map((svc, i) => (
          <ServiceRow key={svc.id} service={svc} onHire={onHire} isLast={i === services.length - 1} />
        ))}
      </div>
      <div id="booking" className="dashboard-card p-6">
        <BookingWidget profileUserId={profileUserId} profileName={profileName} services={services.map((s) => ({ id: s.id, name: s.name }))} />
      </div>
    </>
  );
}

export const servicePrice = (s: ServiceItem) => (s.list_price != null
  ? `${formatMoney(s.list_price, s.currency)}${s.unit ? ` / ${s.unit}` : ''} + VAT`
  : 'On request');

function ServiceRow({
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
