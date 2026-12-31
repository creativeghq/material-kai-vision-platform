import React, { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Globe,
  MapPin,
  Briefcase,
  Building2,
  Lock,
  Mail,
  Star,
  Tag,
  Pencil,
  Sparkles,
  MessageCircle,
  Grid3x3,
  UserCircle,
  ArrowLeft,
 Loader2,
  RefreshCw,
} from 'lucide-react';
import { HubIconTile, HubMaterialImage, HubPhoneOpening, HubPortrait } from '@/components/core/hub';
import { ProfileCover } from '@/components/core/Profile/ProfileCover';
import { profileCoverUrl } from '@/components/core/Profile/profileCoverUrl';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { supabase } from '@/integrations/supabase/client';
import { useModule } from '@/modules/_core';
import { realEstatePublic, type PublicListingCard } from '@/modules/real-estate/services/realEstateService';
import { PropertyCardGrid } from '@/modules/real-estate/components/PropertyCardGrid';
import { ValuationWidget } from '@/modules/real-estate/components/ValuationWidget';
import { useAuth } from '@/contexts/AuthContext';
import { HireMeModal } from '@/components/core/Profile/HireMeModal';
import { FollowButton } from '@/components/features/social/FollowButton';
import { MoodboardComments } from '@/components/features/social/MoodboardComments';
import { ReviewsSection } from '@/components/features/profile/ReviewsSection';
import { PROFESSIONAL_TYPE_LABELS } from '@/lib/materialCategories';
import { AmbassadorShowcase } from '@/components/features/profile/AmbassadorShowcase';

import { onEnterOrSpace } from '@/utils/a11y';
import { formatNumber } from '@/utils/decimal';
import { ContactLines, ReviewDimensions, ServiceList, servicePrice, SkillTags } from '@/components/features/profile/profileParts';
import { initialsOf, usePublicProfile } from '@/components/features/profile/usePublicProfile';
import { BookingWidget } from '@/components/features/profile/BookingWidget';
import { NoneYet } from '@/components/core/hub/NoneYet';

// ─── Page ─────────────────────────────────────────────────────────────────────
export const PublicProfilePage: React.FC = () => {
  const { userId } = useParams<{ userId: string }>();
  const [searchParams] = useSearchParams();
  // Live property listings for this profile's owner (agency Listings tab); shows only when the
  // Real Estate module is enabled AND the profile owner has published listings.
  const { enabled: realEstateEnabled } = useModule('real-estate');
  const [propertyListings, setPropertyListings] = useState<PublicListingCard[]>([]);
  useEffect(() => {
    if (!realEstateEnabled || !userId) return;
    realEstatePublic.agencyListings({ userId }).then((list) => setPropertyListings(list ?? [])).catch(() => {});
  }, [realEstateEnabled, userId]);
  const { user } = useAuth();
  const navigate = useNavigate();
  const { status, data, followChanged } = usePublicProfile(userId);
  const [hireMeOpen, setHireMeOpen] = useState(false);
  const [preselectedServiceId, setPreselectedServiceId] = useState<string | undefined>();
  const [expandedComments, setExpandedComments] = useState<string | null>(null);
  const trackedMoodboardsRef = useRef<Set<string>>(new Set());

  const viewedId = data?.profile.user_id;
  const viewedType = data?.profile.professional_type ?? null;
  useEffect(() => {
    if (!viewedId) return;
    supabase.rpc('increment_profile_views', { p_user_id: viewedId }).then(() => {});
    supabase.from('analytics_events').insert({
      event_type: 'profile_viewed',
      user_id: null,
      event_data: { profile_user_id: viewedId, professional_type: viewedType },
      created_at: new Date().toISOString(),
    }).then(() => {});
  }, [viewedId, viewedType]);

  const openHireModal = (serviceId?: string) => {
    setPreselectedServiceId(serviceId);
    setHireMeOpen(true);
  };

  if (status === 'loading') {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (status === 'failed') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-center px-4">
        <h2 className="text-xl font-semibold">The profile could not be loaded</h2>
        <Button variant="outline" onClick={() => window.location.reload()}><RefreshCw />Try Again</Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-center px-4">
        <Lock className="h-12 w-12 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Profile not found</h2>
        <p className="text-muted-foreground max-w-xs">This profile is either private or doesn't exist.</p>
        <Button asChild variant="outline">
          <Link to="/">Go Home</Link>
        </Button>
      </div>
    );
  }

  const { profile, services, moodboards, ambassadorships, reviewStats, followers, following, publicBoards } = data;
  const displayName = profile.full_name || 'Anonymous';
  const initials = initialsOf(displayName);
  const isOwnProfile = user?.id === profile.user_id;


  return (
    <div className="min-h-screen bg-background">

      {/* ── Navbar ───────────────────────────────────────────────────────────── */}
      <nav className="sticky top-0 z-50 border-b border-hairline bg-background">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 group">
            <div className="w-7 h-7 rounded-xs bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-light text-xs">J</span>
            </div>
            <span className="text-sm text-foreground group-hover:text-primary transition-colors">
              JARVIS
            </span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <button
              onClick={() => navigate(-1)}
              className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <Link to="/discover" className="text-muted-foreground hover:text-foreground transition-colors">Browse</Link>
            {isOwnProfile && (
              <Button asChild size="sm" variant="outline" className="gap-1.5">
                <Link to="/profile"><Pencil className="h-3 w-3" />Edit Profile</Link>
              </Button>
            )}
          </div>
        </div>
      </nav>

      <div className="mx-auto max-w-6xl px-4 pb-8 pt-4 sm:px-6 sm:pt-7">
          <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(300px,1fr)_minmax(0,2.4fr)]">
            <HubPhoneOpening
              title={displayName}
              image={profileCoverUrl(moodboards, profile.featured_moodboard_id)}
              meta={[profile.professional_type && (PROFESSIONAL_TYPE_LABELS[profile.professional_type] ?? profile.professional_type), profile.location]}
              portrait={<HubPortrait name={displayName} initials={initials} photoUrl={profile.avatar_url} />}
            />
            <ProfileCover
              coverUrl={profileCoverUrl(moodboards, profile.featured_moodboard_id)}
              avatarUrl={profile.avatar_url ?? null} initials={initials} name={displayName}
            />
            <div className="flex min-w-0 flex-col">
              <div className="flex flex-wrap items-center gap-3 max-sm:hidden">
                <h1 className="min-w-0 break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{displayName}</h1>
                {profile.professional_type && (
                  <Badge variant="neutral">{PROFESSIONAL_TYPE_LABELS[profile.professional_type] ?? profile.professional_type}</Badge>
                )}
              </div>
              {profile.bio && <p className="mb-2 line-clamp-3 max-w-[36em] text-base leading-snug sm:mb-0 sm:mt-3 sm:text-[21px]">{profile.bio}</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground sm:mt-3 sm:gap-x-5 sm:gap-y-1.5 sm:text-base">
                {profile.location && <span className="inline-flex max-sm:hidden items-center gap-2"><MapPin className="h-4 w-4 shrink-0" />{profile.location}</span>}
                {profile.company && <span className="inline-flex items-center gap-2"><Building2 className="h-4 w-4 shrink-0" />{profile.company}</span>}
                {reviewStats && (
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    <Star className="h-4 w-4 shrink-0" />{reviewStats.overall.toFixed(1)} from {reviewStats.count} {reviewStats.count === 1 ? 'review' : 'reviews'}
                  </span>
                )}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 sm:mt-6">
                <Button onClick={() => openHireModal()}><Mail />Hire Me</Button>
                <FollowButton
                  targetUserId={profile.user_id}
                  currentUserId={user?.id}
                  onToggle={followChanged}
                />
              </div>
              <dl className="mt-4 flex flex-wrap gap-x-9 gap-y-3 border-y border-hairline py-2.5 sm:mt-6 sm:border-0 sm:py-0">
                {[
                  { label: 'Followers', value: followers },
                  { label: 'Following', value: following },
                  ...((publicBoards ?? 0) > 0 ? [{ label: 'Boards', value: publicBoards }] : []),
                ].map((f) => (
                  <div key={f.label} className="flex flex-col-reverse">
                    <dt className="text-sm text-muted-foreground">{f.label}</dt>
                    <dd className="text-2xl font-medium leading-tight tracking-tight tabular-nums">{f.value == null ? '—' : formatNumber(f.value)}</dd>
                  </div>
                ))}
              </dl>
              {services.length > 0 && (
                <ul className="-mx-4 mt-auto flex gap-2.5 overflow-x-auto px-4 pt-4 [scrollbar-width:none] sm:mx-0 sm:grid sm:gap-3 sm:overflow-visible sm:px-0 sm:pt-6 [grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr))]">
                  {services.slice(0, 3).map((svc) => (
                    <li key={svc.id} className="w-[70%] shrink-0 sm:w-auto">
                      <button type="button" onClick={() => openHireModal(svc.id)} className="panel-interactive flex w-full min-w-0 items-center gap-3 rounded-[18px] border border-hairline bg-card p-4 text-left">
                        <HubIconTile icon={Briefcase} />
                        <span className="min-w-0">
                          <span className="block truncate text-base font-medium">{svc.name}</span>
                          <span className="block truncate text-sm tabular-nums text-muted-foreground">{servicePrice(svc)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Seller lead-magnet: instant valuation (agencies with the Real Estate module) */}
          {realEstateEnabled && profile.show_listings !== false && userId && (
            <div className="mt-5"><ValuationWidget userId={userId} /></div>
          )}

          {/* ── Tabs ─────────────────────────────────────────────────────────── */}
          <Tabs defaultValue={['about', 'moodboards', 'skills', 'services', 'reviews', 'listings'].includes(searchParams.get('tab') ?? '') ? String(searchParams.get('tab')) : 'about'} className="mt-9">
            <TabsList className="page-tabs">
              <TabsTrigger value="about" className="flex items-center gap-1.5">
                <UserCircle className="h-4 w-4" /> About
              </TabsTrigger>
              <TabsTrigger value="moodboards" className="flex items-center gap-1.5">
                <Grid3x3 className="h-4 w-4" /> Moodboards
                {(publicBoards ?? 0) > 0 && <span className="text-xs opacity-70">{publicBoards}</span>}
              </TabsTrigger>
              <TabsTrigger value="skills" className="flex items-center gap-1.5">
                <Tag className="h-4 w-4" /> Skills
                {profile.skill_tags.length > 0 && <span className="text-xs opacity-70">{profile.skill_tags.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="services" className="flex items-center gap-1.5">
                <Briefcase className="h-4 w-4" /> Services
                {services.length > 0 && <span className="text-xs opacity-70">{services.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="reviews" className="flex items-center gap-1.5">
                <Star className="h-4 w-4" /> Reviews
                {reviewStats && <span className="text-xs opacity-70">{reviewStats.count}</span>}
              </TabsTrigger>
              {profile.show_listings !== false && propertyListings.length > 0 && (
                <TabsTrigger value="listings" className="flex items-center gap-1.5">
                  <Building2 className="h-4 w-4" /> Listings
                  <span className="text-xs opacity-70">{propertyListings.length}</span>
                </TabsTrigger>
              )}
            </TabsList>

            {/* ── About ─────────────────────────────────────────────────── */}
            <TabsContent value="about" className="mt-5 space-y-4">
              {/* Bio */}
              {profile.bio && (
                <div className="dashboard-card p-6">
                    <h3 className="mb-3 flex items-center gap-2.5 text-lg font-medium">
                      <UserCircle className="h-5 w-5 text-primary" /> Bio
                    </h3>
                    <p className="text-base leading-relaxed">{profile.bio}</p>
                </div>
              )}

              {/* Contact / links */}
              {(profile.website_url || profile.location) && (
                <div className="dashboard-card p-6 space-y-2">
                    <h3 className="mb-3 flex items-center gap-2.5 text-lg font-medium">
                      <Globe className="h-5 w-5 text-primary" /> Contact & Location
                    </h3>
                    <ContactLines location={profile.location} websiteUrl={profile.website_url} />
                </div>
              )}

              {/* AI Review Summary */}
              {reviewStats?.summary && (
                <div className="dashboard-card p-6 space-y-4">
                    <h3 className="flex items-center gap-2.5 text-lg font-medium">
                      <Sparkles className="h-5 w-5 text-primary" /> AI Summary
                    </h3>
                    <p className="text-base leading-relaxed">{reviewStats.summary}</p>
                    <ReviewDimensions stats={reviewStats} />
                </div>
              )}

              {ambassadorships.length > 0 && (
                <AmbassadorShowcase
                  ambassadorships={ambassadorships}
                  publicMoodboardIds={new Set(moodboards.map((m) => m.id))}
                  className="dashboard-card p-6"
                />
              )}

              {/* Empty about */}
              {!profile.bio && !profile.website_url && !profile.location && !reviewStats?.summary && ambassadorships.length === 0 && (
                <div className="py-12 text-center text-muted-foreground">
                  <UserCircle className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  {isOwnProfile ? (
                    <>
                      <p className="text-sm">Your profile is empty.</p>
                      <Button asChild variant="outline" size="sm" className="mt-3">
                        <Link to="/profile"><Pencil className="h-3.5 w-3.5" />Edit Profile</Link>
                      </Button>
                    </>
                  ) : (
                    <p className="text-sm"><NoneYet>Nothing shared yet.</NoneYet></p>
                  )}
                </div>
              )}
            </TabsContent>

            {/* ── Moodboards ────────────────────────────────────────────── */}
            <TabsContent value="moodboards" className="mt-5">
              {moodboards.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Grid3x3 className="h-10 w-10 text-muted-foreground/30 mb-3" />
                  {isOwnProfile ? (
                    <>
                      <p className="font-medium text-foreground mb-1"><NoneYet>No public moodboards yet</NoneYet></p>
                      <p className="text-sm text-muted-foreground mb-4">Make a moodboard public to show it here.</p>
                      <Button asChild variant="outline" size="sm">
                        <Link to="/moodboard">Open Moodboards</Link>
                      </Button>
                    </>
                  ) : (
                    <p className="text-muted-foreground text-sm"><NoneYet>No moodboards shared yet.</NoneYet></p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {moodboards.map((mb) => (
                    <div key={mb.id}
                      role="button"
                      tabIndex={0}
                      onKeyDown={onEnterOrSpace(() => {
                        if (!trackedMoodboardsRef.current.has(mb.id)) {
                          trackedMoodboardsRef.current.add(mb.id);
                          supabase.rpc('increment_moodboard_views', { p_moodboard_id: mb.id }).then(() => {});
                        }
                      })}
                      className="dashboard-card group overflow-hidden"
                      onClick={() => {
                        if (!trackedMoodboardsRef.current.has(mb.id)) {
                          trackedMoodboardsRef.current.add(mb.id);
                          supabase.rpc('increment_moodboard_views', { p_moodboard_id: mb.id }).then(() => {});
                        }
                      }}
                    >
                      <HubMaterialImage
                        src={mb.preview_url}
                        className="aspect-[4/3] w-full transition-transform duration-300 motion-safe:"
                      />
                      <div className="p-4 space-y-2">
                        <div>
                          <p className="font-medium text-sm leading-tight">{mb.title}</p>
                          {mb.description && (
                            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{mb.description}</p>
                          )}
                        </div>
                        <button
                          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors"
                          onClick={() => setExpandedComments(expandedComments === mb.id ? null : mb.id)}
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          {expandedComments === mb.id ? 'Hide Comments' : 'Comments'}
                        </button>
                        {expandedComments === mb.id && (
                          <MoodboardComments moodboardId={mb.id} currentUserId={user?.id} />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* ── Skills ────────────────────────────────────────────────── */}
            <TabsContent value="skills" className="mt-5">
              {profile.skill_tags.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  <Tag className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{isOwnProfile ? 'Add skills from your profile settings.' : <NoneYet>No skills listed yet.</NoneYet>}</p>
                  {isOwnProfile && (
                    <Button asChild variant="outline" size="sm" className="mt-3">
                      <Link to="/profile"><Pencil className="h-3.5 w-3.5" />Edit Profile</Link>
                    </Button>
                  )}
                </div>
              ) : (
                <SkillTags tags={profile.skill_tags} />
              )}
            </TabsContent>

            {/* ── Services ──────────────────────────────────────────────── */}
            <TabsContent value="services" className="mt-5 space-y-5">
              {services.length === 0 && !isOwnProfile && (
                <div id="booking" className="dashboard-card p-6">
                  <BookingWidget profileUserId={profile.user_id} profileName={displayName} services={[]} />
                </div>
              )}
              {services.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  <Briefcase className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{isOwnProfile ? 'Add services from your profile settings.' : <NoneYet>No services listed yet.</NoneYet>}</p>
                  {isOwnProfile && (
                    <Button asChild variant="outline" size="sm" className="mt-3">
                      <Link to="/profile"><Pencil className="h-3.5 w-3.5" />Edit Profile</Link>
                    </Button>
                  )}
                </div>
              ) : (
                <ServiceList services={services} onHire={openHireModal} profileUserId={profile.user_id} profileName={displayName} />
              )}
            </TabsContent>

            {/* ── Reviews ───────────────────────────────────────────────── */}
            <TabsContent value="reviews" className="mt-5">
              <ReviewsSection
                profileUserId={profile.user_id}
                currentUserId={user?.id}
                services={services.map((s) => ({ id: s.id, name: s.name }))}
              />
            </TabsContent>

            {/* Public property listings for this agency/profile */}
            {profile.show_listings !== false && propertyListings.length > 0 && (
              <TabsContent value="listings" className="mt-5">
                <PropertyCardGrid listings={propertyListings} />
              </TabsContent>
            )}
          </Tabs>
      </div>

      <div className="h-16" />

      <HireMeModal
        open={hireMeOpen}
        onOpenChange={setHireMeOpen}
        toUserId={profile.user_id}
        toUserName={displayName}
        services={services}
        preselectedServiceId={preselectedServiceId}
      />
    </div>
  );
};
