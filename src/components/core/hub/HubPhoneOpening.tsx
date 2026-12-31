import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { ProfileMonogram } from '@/components/core/Profile/ProfileMonogram';
import { cn } from '@/lib/utils';
import { HubMaterialImage } from './HubMaterial';

/** A party's small square on a phone: the logo on white, a photo, or initials laid in tiles. */
export const HubPortrait: React.FC<{
  name: string;
  initials: string;
  photoUrl?: string | null;
  logoUrl?: string | null;
  /** Drawn over the portrait: the change-photo control on your own profile. */
  children?: React.ReactNode;
}> = ({ name, initials, photoUrl, logoUrl, children }) => (
  <div className={cn('relative grid h-[4.5rem] w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-sm', logoUrl ? 'border border-hairline bg-white p-2' : 'bg-[hsl(var(--photo-label))]')}>
    {logoUrl || photoUrl
      ? <img src={logoUrl || photoUrl || undefined} alt={name} className={logoUrl ? 'max-h-full max-w-full object-contain' : 'h-full w-full object-cover'} />
      : <ProfileMonogram initials={initials} className="!w-12 text-2xl" />}
    {children}
  </div>
);

/** The square a page without a picture opens with: its own icon. Phones only. */
export const HubOpeningIcon: React.FC<{ icon: LucideIcon | React.ComponentType<{ className?: string }>; className?: string }> = ({ icon: Icon, className }) => (
  <span aria-hidden="true" className={cn('grid h-12 w-12 shrink-0 place-items-center rounded-md border border-hairline bg-card text-primary sm:hidden', className)}>
    <Icon className="h-[22px] w-[22px]" />
  </span>
);

interface HubPhoneOpeningProps {
  title: string;
  /** Edge-to-edge picture with the name on it. Without one the name sits beside the portrait. */
  image?: string | null;
  portrait?: React.ReactNode;
  /** Stands in for the portrait on a page that has neither. */
  icon?: LucideIcon;
  /** Short facts in one line under the name. Empty ones are left out. */
  meta?: Array<string | null | undefined | false>;
  badges?: React.ReactNode;
}

/** PHONE OPENING: who or what this page is, as one block. The desktop heading hides below `sm`. */
export const HubPhoneOpening: React.FC<HubPhoneOpeningProps> = ({ title, image, portrait, icon, meta = [], badges }) => {
  const line = meta.filter(Boolean).join(' · ');
  const name = 'min-w-0 break-words font-[number:var(--title-weight)] leading-[1.1] tracking-[-0.03em]';
  if (image) {
    return (
      <div className="on-photo relative -mx-4 flex h-60 items-end overflow-hidden sm:hidden">
        <HubMaterialImage src={image} className="absolute inset-0 h-full w-full" iconClassName="h-12 w-12" />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-4/5 bg-gradient-to-t from-black/90 via-black/60 to-transparent" />
        <div className="relative flex w-full min-w-0 items-end gap-3.5 px-4 pb-4 text-white">
          {portrait}
          <div className="min-w-0 flex-1">
            <p role="heading" aria-level={1} className={cn(name, 'line-clamp-3 text-[1.75rem] text-white')}>{title}</p>
            {line && <p className="mt-1.5 text-sm tabular-nums text-white/90">{line}</p>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3.5 sm:hidden">
      {portrait ?? (icon && <HubOpeningIcon icon={icon} />)}
      <div className="min-w-0 flex-1">
        <p role="heading" aria-level={1} className={cn(name, portrait ? 'text-[1.5rem]' : 'text-[1.375rem]')}>{title}</p>
        {line && <p className="mt-1 text-sm leading-snug text-muted-foreground">{line}</p>}
        {badges && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">{badges}</div>}
      </div>
    </div>
  );
};
