import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { ProfileMonogram } from '@/components/core/Profile/ProfileMonogram';
import { HubOpeningFigures, HubMaterialImage, HubPhoneOpening, HubPortrait, HubRecordLayout, HubRecordPage, type HubFigure } from '@/components/core/hub';
import { PageBreadcrumbs, type PageHeaderCrumb } from '@/components/shared/PageHeader';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/core/ui/avatar';
import { initials } from '@/lib/materialCategories';
import { cn } from '@/lib/utils';
import { companyLogoUrl } from '@/services/companyLogoService';

export interface CrmRecordFact {
  icon: LucideIcon;
  text: string | null | undefined;
  href?: string | null;
}

interface CrmRecordPageProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  breadcrumbs: PageHeaderCrumb[];
  /** A record not saved yet has no identity to show, so it opens with the plain title band. */
  isNew?: boolean;
  logoPath?: string | null;
  photoUrl?: string | null;
  /** A picture of a material this party really bought or asked for. */
  materialUrl?: string | null;
  badges?: React.ReactNode;
  facts?: CrmRecordFact[];
  figures?: HubFigure[];
  actions?: React.ReactNode;
  overlays?: React.ReactNode;
  children: React.ReactNode;
}

const letters = (name: string) => initials(name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim());

/** The name plate: the logo on white paper, the person's photo, or initials laid in tiles. */
const Plate: React.FC<Pick<CrmRecordPageProps, 'title' | 'logoPath' | 'photoUrl'>> = ({ title, logoPath, photoUrl }) => {
  if (logoPath) {
    return (
      <div className="flex h-32 w-[min(16rem,80%)] items-center justify-center rounded-xs bg-white p-5">
        <img src={companyLogoUrl(logoPath) ?? undefined} alt={`${title} logo`} className="max-h-full max-w-full object-contain" />
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xs bg-[hsl(var(--photo-label))]">
      {photoUrl
        ? <img src={photoUrl} alt={title} className="h-40 w-40 object-cover" />
        : <div className="px-7 py-6"><ProfileMonogram initials={letters(title)} /></div>}
    </div>
  );
};

/** CRM RECORD: the same opening as your own profile, then the record's sections. */
export const CrmRecordPage: React.FC<CrmRecordPageProps> = ({
  icon, title, subtitle, breadcrumbs, isNew, logoPath, photoUrl, materialUrl, badges, facts, figures, actions, overlays, children,
}) => {
  if (isNew) {
    return (
      <HubRecordPage icon={icon} title={title} subtitle={subtitle} breadcrumbs={breadcrumbs} actions={actions} left={null} overlays={overlays}>
        {children}
      </HubRecordPage>
    );
  }
  const shown = (facts ?? []).filter((f) => !!f.text);
  return (
    <div className="min-h-screen bg-background">
      <section className="page-head px-4 pt-3 sm:px-6 sm:pt-7">
        <div className="mb-2 text-sm text-muted-foreground"><PageBreadcrumbs crumbs={breadcrumbs} /></div>
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(260px,1fr)_minmax(0,2.8fr)]">
          <HubPhoneOpening
            title={title}
            meta={[subtitle]}
            badges={badges}
            portrait={<HubPortrait name={title} initials={letters(title)} photoUrl={photoUrl} logoUrl={logoPath ? companyLogoUrl(logoPath) : null} />}
          />
          <div className="on-photo relative hidden min-h-[240px] items-center justify-center overflow-hidden rounded-xs sm:flex">
            <HubMaterialImage src={materialUrl} className="absolute inset-0 h-full w-full" iconClassName="invisible" />
            <div className="relative flex w-full justify-center"><Plate title={title} logoPath={logoPath} photoUrl={photoUrl} /></div>
          </div>
          <div className="flex min-w-0 flex-col">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-sm:hidden">
              {logoPath && <CrmNameTile name={title} logoPath={logoPath} />}
              <h1 className="min-w-0 break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{title}</h1>
              {badges}
            </div>
            {subtitle && <p className="mt-3 max-w-[38em] text-lg leading-snug max-sm:hidden">{subtitle}</p>}
            {shown.length > 0 && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground sm:mt-3 sm:gap-x-5 sm:gap-y-1.5 sm:text-base">
                {shown.map(({ icon: Icon, text, href }) => (
                  <li key={text} className="inline-flex min-w-0 max-w-full items-center gap-2">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {href
                      ? <a href={href} className="truncate hover:text-foreground hover:underline" {...(/^https?:/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{text}</a>
                      : <span className="truncate">{text}</span>}
                  </li>
                ))}
              </ul>
            )}
            {actions && <div className={cn('flex flex-wrap items-center gap-2 max-sm:gap-1 max-sm:[&>*]:gap-1 max-sm:[&>*]:px-2 sm:mt-6', shown.length > 0 && 'mt-4')}>{actions}</div>}
            {figures && figures.length > 0 && <HubOpeningFigures figures={figures} aria-label={`${title} in numbers`} className="mt-auto pt-4 sm:pt-6" />}
          </div>
        </div>
      </section>
      <HubRecordLayout className="sm:p-6" left={null}>{children}</HubRecordLayout>
      {overlays}
    </div>
  );
};

/** The small mark beside a name in a list: the logo on white, a photo, or initials. */
export const CrmNameTile: React.FC<{ name: string; logoPath?: string | null; photoUrl?: string | null; className?: string }> = ({ name, logoPath, photoUrl, className }) => (
  <Avatar aria-hidden="true" className={cn('h-10 w-10 shrink-0 rounded-xs', logoPath && 'border border-hairline bg-white p-1', className)}>
    {(logoPath || photoUrl) && (
      <AvatarImage src={logoPath ? companyLogoUrl(logoPath) ?? undefined : photoUrl ?? undefined} alt="" className={logoPath ? 'object-contain' : 'object-cover'} />
    )}
    <AvatarFallback className="rounded-xs bg-tile text-sm font-medium text-foreground">{letters(name)}</AvatarFallback>
  </Avatar>
);
