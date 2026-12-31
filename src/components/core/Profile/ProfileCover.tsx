import React from 'react';

import { HubMaterialImage } from '@/components/core/hub';
import { cn } from '@/lib/utils';
import { ProfileMonogram } from './ProfileMonogram';

interface ProfileCoverProps {
  coverUrl: string | null;
  avatarUrl: string | null;
  initials: string;
  name: string;
  className?: string;
  /** Drawn over the portrait: the change-photo control on your own profile. */
  children?: React.ReactNode;
}

/** COVER: the member's own board picture with their portrait on it. A phone uses `HubPhoneOpening`. */
export const ProfileCover: React.FC<ProfileCoverProps> = ({ coverUrl, avatarUrl, initials, name, className, children }) => (
  <div className={cn('on-photo relative hidden min-h-[320px] items-center justify-center overflow-hidden rounded-xs sm:flex', className)}>
    <HubMaterialImage src={coverUrl} className="absolute inset-0 h-full w-full" iconClassName="invisible" />
    <div className="relative overflow-hidden rounded-xs bg-[hsl(var(--photo-label))]">
      {avatarUrl
        ? <img src={avatarUrl} alt={name} className="h-52 w-52 object-cover" />
        : <div className="px-9 py-8"><ProfileMonogram initials={initials} /></div>}
      {children}
    </div>
  </div>
);
