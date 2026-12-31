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

/** COVER: the member's own board picture with their portrait or tiled initials on it. */
export const ProfileCover: React.FC<ProfileCoverProps> = ({ coverUrl, avatarUrl, initials, name, className, children }) => (
  <div className={cn('on-photo relative flex min-h-[7.5rem] items-center justify-center overflow-hidden rounded-xs sm:min-h-[320px]', className)}>
    <HubMaterialImage src={coverUrl} className="absolute inset-0 h-full w-full" iconClassName="invisible" />
    <div className="relative overflow-hidden rounded-xs bg-[hsl(var(--photo-label))]">
      {avatarUrl
        ? <img src={avatarUrl} alt={name} className="h-24 w-24 object-cover sm:h-52 sm:w-52" />
        : <div className="px-4 py-3 sm:px-9 sm:py-8"><ProfileMonogram initials={initials} className="max-sm:!w-20" /></div>}
      {children}
    </div>
  </div>
);
