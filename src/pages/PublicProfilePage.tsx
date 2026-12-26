import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Globe,
  MapPin,
  Briefcase,
  Building2,
  Lock,
  ExternalLink,
  Mail,
  Star,
  Tag,
  Link as LinkIcon,
  Pencil,
  Sparkles,
  ChevronDown,
  ChevronUp,
  MessageCircle,
  Grid3x3,
  UserCircle,
  ArrowLeft,
} from 'lucide-react';
import { HubIconTile, HubMaterialImage } from '@/components/core/hub';
import { ProfileCover } from '@/components/core/Profile/ProfileCover';
import { profileCoverUrl } from '@/components/core/Profile/profileCoverUrl';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
// Card/CardContent replaced with dashboard-card divs for dark theme compliance
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { supabase } from '@/integrations/supabase/client';
import { useModule } from '@/modules/_core';
import { realEstatePublic, type PublicListingCard } from '@/modules/real-estate/services/realEstateService';
import { PropertyCardGrid } from '@/modules/real-estate/components/PropertyCardGrid';
import { ValuationWidget } from '@/modules/real-estate/components/ValuationWidget';
import { useAuth } from '@/contexts/AuthContext';
import { HireMeModal } from '@/components/core/Profile/HireMeModal';
import type { ServiceItem } from '@/components/core/Profile/ProfileTab';
import { servicesService } from '@/modules/finance/services/servicesService';
import { FollowButton } from '@/components/features/social/FollowButton';
import { MoodboardComments } from '@/components/features/social/MoodboardComments';
import { ReviewsSection } from '@/components/features/profile/ReviewsSection';
import { BookingWidget } from '@/components/features/profile/BookingWidget';
import { PROFESSIONAL_TYPE_LABELS } from '@/lib/materialCategories';
import type { Ambassadorship } from '@/lib/ambassadorships';
import { listAmbassadorships } from '@/services/ambassadorService';
import { AmbassadorShowcase } from '@/components/features/profile/AmbassadorShowcase';

import { onEnterOrSpace } from '@/utils/a11y';
import { httpUrlOrNull } from '@/utils/safeUrl';
import { formatNumber, formatMoney } from '@/utils/decimal';

interface PublicProfile {
  user_id: string;
  full_name: string;
  company: string;
  bio: string;
  avatar_url: string;
  location: string;
  website_url: string;
  services: string[];
  skill_tags: string[];
  featured_moodboard_id: string | null;
  profile_views: number;
  professional_type: string | null;
  show_listings?: boolean;
}

interface ReviewStats {
  overall: number;
  count: number;
  dimensions: Record<string, number>;
  summary: string | null;
}

interface PublicMoodboard {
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

function StarRow({ rating }: { rating: number }) {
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

const servicePrice = (s: ServiceItem) => (s.list_price != null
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
            <button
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
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [moodboards, setMoodboards] = useState<PublicMoodboard[]>([]);
  const [ambassadorships, setAmbassadorships] = useState<Ambassadorship[]>([]);
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  const [publicBoardCount, setPublicBoardCount] = useState<number | null>(null);
  const [reviewStats, setReviewStats] = useState<ReviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [hireMeOpen, setHireMeOpen] = useState(false);
  const [preselectedServiceId, setPreselectedServiceId] = useState<string | undefined>();
  // The Finance services this member lists — read through the same RPC the owner's profile
  // form uses, so what a visitor can hire is exactly what the invoice picker offers.
  const [profileServices, setProfileServices] = useState<ServiceItem[]>([]);
  const [expandedComments, setExpandedComments] = useState<string | null>(null);
  // A showcase link is only rendered when the moodboard behind it is actually public — a link
  // to a private board is a 'this moodboard is private' page with the visitor's name on it.
  const publicMoodboardIds = useMemo(() => new Set(moodboards.map((m) => m.id)), [moodboards]);
  const loadIdRef = useRef(0);
  const trackedMoodboardsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!userId) return;
    const currentLoad = ++loadIdRef.current;
    loadProfile(currentLoad);
    // If userId changes mid-flight, the stale load will see currentLoad !== loadIdRef.current and bail
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  const openHireModal = (serviceId?: string) => {
    setPreselectedServiceId(serviceId);
    setHireMeOpen(true);
  };

  const loadProfile = async (loadId: number) => {
    setLoading(true);
    try {
      const { data: profileData, error: profileError } = await supabase
        .from('user_profiles')
        .select(
          'user_id, full_name, company, bio, avatar_url, location, website_url, services, skill_tags, featured_moodboard_id, profile_views, professional_type, is_public, show_listings',
        )
        .eq('user_id', userId)
        .eq('is_public', true)
        .maybeSingle();

      if (profileError) throw profileError;
      if (!profileData) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      setProfile({
        ...profileData,
        services: profileData.services ?? [],
        skill_tags: profileData.skill_tags ?? [],
        featured_moodboard_id: profileData.featured_moodboard_id ?? null,
        profile_views: profileData.profile_views ?? 0,
        professional_type: profileData.professional_type ?? null,
      });

      // Services: the Finance services this member lists — the rows the invoice picker reads.
      servicesService.listForProfile(userId!)
        .then((list) => { if (loadId === loadIdRef.current) setProfileServices(list); })
        .catch(() => setProfileServices([]));

      // Ambassadorships: RLS returns the ones this profile shows publicly.
      listAmbassadorships(userId!)
        .then((list) => { if (loadId === loadIdRef.current) setAmbassadorships(list); })
        .catch(() => setAmbassadorships([]));

      // Fire-and-forget analytics
      supabase.rpc('increment_profile_views', { p_user_id: userId! }).then(() => {});
      supabase.from('analytics_events').insert({
        event_type: 'profile_viewed',
        user_id: null,
        event_data: { profile_user_id: userId, professional_type: profileData.professional_type },
        created_at: new Date().toISOString(),
      }).then(() => {});

      const [
        { data: statsData, error: statsErr },
        { data: reviewsData },
        { data: summaryData },
      ] = await Promise.all([
        // Counts and public boards via a self-guarded DEFINER read: anon cannot read user_follows or moodboards.
        supabase.rpc('get_public_profile_stats' as never, { p_user_id: userId! } as never),
        supabase.from('profile_reviews').select('overall_rating, dimension_ratings').eq('to_user_id', userId!),
        supabase.from('review_summaries').select('summary_text').eq('user_id', userId!).maybeSingle(),
      ]);
      if (statsErr) console.error('[PublicProfilePage] profile stats read failed:', statsErr.message);
      const stats = (statsErr ? null : statsData) as unknown as {
        followers: number; following: number; public_boards: number; boards: PublicMoodboard[];
      } | null;
      if (loadId === loadIdRef.current) {
        setFollowerCount(stats ? stats.followers : null);
        setFollowingCount(stats ? stats.following : null);
        setPublicBoardCount(stats ? stats.public_boards : null);
        setMoodboards(stats?.boards ?? []);
      }

      if (reviewsData && reviewsData.length > 0) {
        const overall = reviewsData.reduce((s: number, r: { overall_rating: number }) => s + r.overall_rating, 0) / reviewsData.length;
        const dimTotals: Record<string, { sum: number; count: number }> = {};
        reviewsData.forEach((r: { dimension_ratings: Record<string, number> }) => {
          Object.entries(r.dimension_ratings ?? {}).forEach(([k, v]) => {
            if (!dimTotals[k]) dimTotals[k] = { sum: 0, count: 0 };
            dimTotals[k].sum += Number(v);
            dimTotals[k].count += 1;
          });
        });
        const dimensions: Record<string, number> = {};
        Object.entries(dimTotals).forEach(([k, v]) => { dimensions[k] = v.sum / v.count; });
        setReviewStats({ overall, count: reviewsData.length, dimensions, summary: summaryData?.summary_text ?? null });
      }
    } catch (err) {
      console.error('Error loading public profile:', err);
      if (loadId === loadIdRef.current) setNotFound(true);
    } finally {
      if (loadId === loadIdRef.current) setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (notFound || !profile) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-center px-4">
        <Lock className="h-12 w-12 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Profile not found</h2>
        <p className="text-muted-foreground max-w-xs">This profile is either private or doesn't exist.</p>
        <Button asChild variant="outline">
          <Link to="/">Go home</Link>
        </Button>
      </div>
    );
  }

  const initials = (profile.full_name || 'U')
    .split(' ').filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');

  const displayName = profile.full_name || 'Anonymous';
  const isOwnProfile = user?.id === profile.user_id;

  const richServices: ServiceItem[] = profileServices;

  return (
    <div className="min-h-screen bg-background">

      {/* ── Navbar ───────────────────────────────────────────────────────────── */}
      <nav className="sticky top-0 z-50 border-b border-hairline bg-background">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 group">
            <div className="w-7 h-7 rounded-lg bg-primary flex items-center justify-center">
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

      <div className="mx-auto max-w-6xl px-4 pb-8 pt-7 sm:px-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(300px,1fr)_minmax(0,2.4fr)]">
            <ProfileCover
              coverUrl={profileCoverUrl(moodboards, profile.featured_moodboard_id)}
              avatarUrl={profile.avatar_url ?? null} initials={initials} name={displayName}
            />
            <div className="flex min-w-0 flex-col">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="min-w-0 break-words text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.03em]">{displayName}</h1>
                {profile.professional_type && (
                  <Badge variant="neutral">{PROFESSIONAL_TYPE_LABELS[profile.professional_type] ?? profile.professional_type}</Badge>
                )}
              </div>
              {profile.bio && <p className="mt-3 line-clamp-3 max-w-[36em] text-lg leading-snug sm:text-[21px]">{profile.bio}</p>}
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-base text-muted-foreground">
                {profile.location && <span className="inline-flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" />{profile.location}</span>}
                {profile.company && <span className="inline-flex items-center gap-2"><Building2 className="h-4 w-4 shrink-0" />{profile.company}</span>}
                {reviewStats && (
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    <Star className="h-4 w-4 shrink-0" />{reviewStats.overall.toFixed(1)} from {reviewStats.count} {reviewStats.count === 1 ? 'review' : 'reviews'}
                  </span>
                )}
              </div>
              <div className="mt-6 flex flex-wrap items-center gap-2">
                <Button onClick={() => openHireModal()}><Mail />Hire me</Button>
                <FollowButton
                  targetUserId={profile.user_id}
                  currentUserId={user?.id}
                  onToggle={(nowFollowing) => setFollowerCount((c) => (c == null ? c : c + (nowFollowing ? 1 : -1)))}
                />
              </div>
              <dl className="mt-6 flex flex-wrap gap-x-9 gap-y-3">
                {[
                  { label: 'Followers', value: followerCount },
                  { label: 'Following', value: followingCount },
                  ...((publicBoardCount ?? 0) > 0 ? [{ label: 'Boards', value: publicBoardCount }] : []),
                ].map((f) => (
                  <div key={f.label} className="flex flex-col-reverse">
                    <dt className="text-sm text-muted-foreground">{f.label}</dt>
                    <dd className="text-2xl font-medium leading-tight tracking-tight tabular-nums">{f.value == null ? '—' : formatNumber(f.value)}</dd>
                  </div>
                ))}
              </dl>
              {richServices.length > 0 && (
                <ul className="mt-auto grid gap-3 pt-6 [grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr))]">
                  {richServices.slice(0, 3).map((svc) => (
                    <li key={svc.id}>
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
            <TabsList className="h-auto w-full flex-wrap justify-start">
              <TabsTrigger value="about" className="flex items-center gap-1.5">
                <UserCircle className="h-4 w-4" /> About
              </TabsTrigger>
              <TabsTrigger value="moodboards" className="flex items-center gap-1.5">
                <Grid3x3 className="h-4 w-4" /> Moodboards
                {(publicBoardCount ?? 0) > 0 && <span className="text-xs opacity-70">{publicBoardCount}</span>}
              </TabsTrigger>
              <TabsTrigger value="skills" className="flex items-center gap-1.5">
                <Tag className="h-4 w-4" /> Skills
                {profile.skill_tags.length > 0 && <span className="text-xs opacity-70">{profile.skill_tags.length}</span>}
              </TabsTrigger>
              <TabsTrigger value="services" className="flex items-center gap-1.5">
                <Briefcase className="h-4 w-4" /> Services
                {richServices.length > 0 && <span className="text-xs opacity-70">{richServices.length}</span>}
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
                    {profile.location && (
                      <p className="text-sm text-muted-foreground flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-primary shrink-0" />{profile.location}
                      </p>
                    )}
                    {httpUrlOrNull(profile.website_url) && (
                      <a href={httpUrlOrNull(profile.website_url)!} target="_blank" rel="noopener noreferrer"
                        className="text-sm text-primary hover:underline flex items-center gap-2">
                        <Globe className="h-4 w-4 shrink-0" />
                        {profile.website_url}
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                </div>
              )}

              {/* AI Review Summary */}
              {reviewStats?.summary && (
                <div className="dashboard-card p-6 space-y-4">
                    <h3 className="flex items-center gap-2.5 text-lg font-medium">
                      <Sparkles className="h-5 w-5 text-primary" /> AI Summary
                    </h3>
                    <p className="text-base leading-relaxed">{reviewStats.summary}</p>
                    {DIMENSIONS.filter((d) => reviewStats.dimensions[d.key] != null).length > 0 && (
                      <div className="border-t border-hairline pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {DIMENSIONS.filter((d) => reviewStats.dimensions[d.key] != null).map((d) => (
                          <div key={d.key} className="text-center space-y-1">
                            <StarRow rating={reviewStats.dimensions[d.key]} />
                            <p className="text-xs text-muted-foreground">{d.label}</p>
                            <p className="text-xs font-medium tabular-nums">{reviewStats.dimensions[d.key].toFixed(2)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                </div>
              )}

              {ambassadorships.length > 0 && (
                <AmbassadorShowcase
                  ambassadorships={ambassadorships}
                  publicMoodboardIds={publicMoodboardIds}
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
                    <p className="text-sm">Nothing shared yet.</p>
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
                      <p className="font-medium text-foreground mb-1">No public moodboards yet</p>
                      <p className="text-sm text-muted-foreground mb-4">Make a moodboard public to show it here.</p>
                      <Button asChild variant="outline" size="sm">
                        <Link to="/moodboard">Open Moodboards</Link>
                      </Button>
                    </>
                  ) : (
                    <p className="text-muted-foreground text-sm">No moodboards shared yet.</p>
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
                        className="aspect-[4/3] w-full transition-transform duration-300 motion-safe:group-hover:scale-105"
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
                          {expandedComments === mb.id ? 'Hide comments' : 'Comments'}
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
                  <p className="text-sm">{isOwnProfile ? 'Add skills from your profile settings.' : 'No skills listed yet.'}</p>
                  {isOwnProfile && (
                    <Button asChild variant="outline" size="sm" className="mt-3">
                      <Link to="/profile"><Pencil className="h-3.5 w-3.5" />Edit Profile</Link>
                    </Button>
                  )}
                </div>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {profile.skill_tags.map((tag) => <li key={tag} className="rounded-xs bg-tile px-3.5 py-2 text-base">{tag}</li>)}
                </ul>
              )}
            </TabsContent>

            {/* ── Services ──────────────────────────────────────────────── */}
            <TabsContent value="services" className="mt-5 space-y-5">
              {richServices.length === 0 && !isOwnProfile && (
                <div id="booking" className="dashboard-card p-6">
                  <BookingWidget profileUserId={profile.user_id} profileName={displayName} services={[]} />
                </div>
              )}
              {richServices.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  <Briefcase className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">{isOwnProfile ? 'Add services from your profile settings.' : 'No services listed yet.'}</p>
                  {isOwnProfile && (
                    <Button asChild variant="outline" size="sm" className="mt-3">
                      <Link to="/profile"><Pencil className="h-3.5 w-3.5" />Edit Profile</Link>
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <div className="dashboard-card px-6 py-2">
                      {richServices.map((svc, i) => (
                        <ServiceRow key={svc.id} service={svc} onHire={openHireModal} isLast={i === richServices.length - 1} />
                      ))}
                  </div>
                  <div id="booking" className="dashboard-card p-6">
                      <BookingWidget
                        profileUserId={profile.user_id}
                        profileName={displayName}
                        services={richServices.map((s) => ({ id: s.id, name: s.name }))}
                      />
                  </div>
                </>
              )}
            </TabsContent>

            {/* ── Reviews ───────────────────────────────────────────────── */}
            <TabsContent value="reviews" className="mt-5">
              <ReviewsSection
                profileUserId={profile.user_id}
                currentUserId={user?.id}
                services={richServices.map((s) => ({ id: s.id, name: s.name }))}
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
        services={richServices}
        preselectedServiceId={preselectedServiceId}
      />
    </div>
  );
};
