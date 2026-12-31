import React from 'react';
import { Link } from 'react-router-dom';
import {
  Briefcase, Building2, Camera, Check, Copy, ExternalLink, Eye, EyeOff, Globe, Loader2, Mail, MapPin, Pencil, Plus, Star,
} from 'lucide-react';
import { HubMoreMenu } from '@/components/core/hub/HubMoreMenu';
import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubFigures, HubIconTile, HubPhoneOpening, HubPortrait } from '@/components/core/hub';
import { formatNumber } from '@/utils/decimal';
import { websiteHref } from '@/utils/emailSignature';
import { ProfileCover } from './ProfileCover';

export interface ProfileStrengthItem {
  key: string;
  label: string;
  done: boolean;
}

export interface ProfileHeroStat {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
}

interface ProfileHeroProps {
  userId: string | undefined;
  name: string;
  email: string;
  initials: string;
  avatarUrl: string;
  coverUrl: string | null;
  roleLabel: string | null;
  company: string;
  location: string;
  website: string;
  bio: string;
  /** Average and count, or null while unread and when nobody has reviewed. */
  rating: { average: number; count: number } | null;
  services: { id: string; name: string; price: string }[];
  uploading: boolean;
  onPickAvatar: () => void;
  onEdit: () => void;
  isPublic: boolean;
  onTogglePublic: (v: boolean) => void;
  copied: boolean;
  onCopyLink: () => void;
}

const Fact: React.FC<{ icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }> = ({ icon: Icon, children }) => (
  <span className="inline-flex min-w-0 items-center gap-2"><Icon className="h-4 w-4 shrink-0" /><span className="truncate">{children}</span></span>
);

/** The heading of your own profile: cover, name, facts, actions and what you sell. */
export const ProfileHero: React.FC<ProfileHeroProps> = (p) => {
  const web = p.website ? websiteHref(p.website) : null;
  return (
    <section className="page-head grid gap-4 px-4 pt-3 sm:gap-6 sm:px-6 sm:pt-7 lg:grid-cols-[minmax(300px,1fr)_minmax(0,2.4fr)]">
      <HubPhoneOpening
        title={p.name || 'Add your name'}
        image={p.coverUrl}
        meta={[p.roleLabel, p.location]}
        portrait={(
          <HubPortrait name={p.name} initials={p.initials} photoUrl={p.avatarUrl}>
            <button
              type="button" onClick={p.onPickAvatar} disabled={p.uploading} aria-label="Change profile photo"
              className="absolute inset-0 flex items-end justify-end p-1 text-white"
            >
              <span className="grid h-6 w-6 place-items-center rounded-xs bg-black/70">
                {p.uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
              </span>
            </button>
          </HubPortrait>
        )}
      />
      <ProfileCover coverUrl={p.coverUrl} avatarUrl={p.avatarUrl || null} initials={p.initials} name={p.name}>
        <button
          type="button" onClick={p.onPickAvatar} disabled={p.uploading} aria-label="Change profile photo"
          className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100"
        >
          {p.uploading ? <Loader2 className="h-6 w-6 animate-spin text-white" /> : <Camera className="h-6 w-6 text-white" />}
        </button>
      </ProfileCover>

      <div className="flex min-w-0 flex-col">
        <div className="flex flex-wrap items-center gap-3 max-sm:hidden">
          <h1 className="min-w-0 break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">
            {p.name || 'Add your name'}
          </h1>
          {p.roleLabel && <Badge variant="neutral">{p.roleLabel}</Badge>}
        </div>
        {p.bio && <p className="mb-2 line-clamp-3 max-w-[36em] text-base leading-snug sm:mb-0 sm:mt-3 sm:text-[21px]">{p.bio}</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground sm:mt-3 sm:gap-x-5 sm:gap-y-1.5 sm:text-base">
          {p.location && <span className="max-sm:hidden"><Fact icon={MapPin}>{p.location}</Fact></span>}
          {p.company && <Fact icon={Building2}>{p.company}</Fact>}
          {p.rating && <Fact icon={Star}>{p.rating.average.toFixed(1)} from {formatNumber(p.rating.count)} {p.rating.count === 1 ? 'review' : 'reviews'}</Fact>}
          <Fact icon={Mail}>{p.email}</Fact>
          {p.website && (
            <Fact icon={Globe}>
              {web ? <a href={web} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">{p.website}</a> : p.website}
            </Fact>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 sm:mt-6">
          <Button onClick={p.onEdit}><Pencil />Edit Profile</Button>
          {p.isPublic && (
            <>
              <Button variant="outline" asChild>
                <Link to={`/u/${p.userId}`} target="_blank" rel="noopener noreferrer"><ExternalLink />View Public Page</Link>
              </Button>
            </>
          )}
          {p.isPublic ? (
            <HubMoreMenu size="default">
              <DropdownMenuItem onSelect={p.onCopyLink}>{p.copied ? <Check /> : <Copy />}{p.copied ? 'Copied' : 'Copy Link'}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => p.onTogglePublic(false)}><EyeOff />Hide Page</DropdownMenuItem>
            </HubMoreMenu>
          ) : (
            <Button variant="outline" onClick={() => p.onTogglePublic(true)}><Eye />Show Page</Button>
          )}
          <span aria-live="polite" className="ml-2 inline-flex items-center gap-2 text-sm text-muted-foreground">
            <span aria-hidden="true" className={`h-2 w-2 rounded-[2px] ${p.isPublic ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--track))]'}`} />
            {p.isPublic ? 'Anyone can find your page' : 'Private, only you can see it'}
          </span>
        </div>

        {p.services.length > 0 && (
          <ul className="-mx-4 mt-auto flex gap-2.5 overflow-x-auto px-4 pt-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:gap-3 sm:overflow-visible sm:px-0 sm:pt-6 [grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr))]">
            {p.services.slice(0, 3).map((s) => (
              <li key={s.id} className="flex w-[70%] shrink-0 sm:w-auto min-w-0 items-center gap-3 rounded-[18px] border border-hairline bg-card px-3 py-2 sm:px-[18px] sm:py-4">
                <HubIconTile icon={Briefcase} />
                <span className="min-w-0">
                  <span className="block truncate text-base font-medium">{s.name}</span>
                  <span className="block truncate text-sm tabular-nums text-muted-foreground">{s.price}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

/** What is still missing, and what the public page has brought in. */
export const ProfileStrength: React.FC<{
  strength: ProfileStrengthItem[];
  onFix: (key: string) => void;
  stats: ProfileHeroStat[];
}> = ({ strength, onFix, stats }) => {
  const done = strength.filter((s) => s.done).length;
  const missing = strength.filter((s) => !s.done);
  return (
    <section className="space-y-6">
      {stats.length > 0 && (
        <HubFigures figures={stats.map((s) => ({ label: s.label, value: typeof s.value === 'number' ? formatNumber(s.value) : s.value, note: s.hint }))} />
      )}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[var(--radius-panel)] border border-hairline bg-card px-5 py-4">
          <div>
            <p className="text-base font-medium">Profile strength</p>
            <p className="text-sm tabular-nums text-muted-foreground">{done} of {strength.length}</p>
          </div>
          <div
            className="flex gap-1" role="progressbar" aria-label="Profile strength"
            aria-valuenow={done} aria-valuemin={0} aria-valuemax={strength.length}
          >
            {strength.map((s, i) => <span key={s.key} className={`h-5 w-4 rounded-[2px] ${i < done ? 'bg-[hsl(var(--accent-text))]' : 'bg-[hsl(var(--track))]'}`} />)}
          </div>
          <div className="flex min-w-0 flex-wrap gap-2">
            {missing.map((m) => (
              <Button key={m.key} type="button" size="sm" variant="outline" onClick={() => onFix(m.key)}><Plus />{m.label}</Button>
            ))}
          </div>
        </div>
      )}
      {missing.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Star className="h-4 w-4 text-primary" />Everything on your profile is filled in.</p>
      )}
    </section>
  );
};
