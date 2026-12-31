import React, { useState } from 'react';
import {
  Globe, MapPin, Briefcase, ExternalLink, Mail, Star, Tag,
  Pencil, Sparkles,
  MessageCircle, Grid3x3, UserCircle, X,
  Loader2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Dialog, DialogContent, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { useAuth } from '@/contexts/AuthContext';
import { HireMeModal } from '@/components/core/Profile/HireMeModal';
import { FollowButton } from '@/components/features/social/FollowButton';
import { RequestFactoryAccessButton } from '@/components/features/discover/RequestFactoryAccessButton';
import { MoodboardComments } from '@/components/features/social/MoodboardComments';
import { ReviewsSection } from '@/components/features/profile/ReviewsSection';
import { PROFESSIONAL_TYPE_LABELS } from '@/lib/materialCategories';
import { AmbassadorShowcase } from '@/components/features/profile/AmbassadorShowcase';
import { formatNumber } from '@/utils/decimal';
import { HubMaterialImage } from '@/components/core/hub';
import { ContactLines, ReviewDimensions, ServiceList, SkillTags } from '@/components/features/profile/profileParts';
import { initialsOf, usePublicProfile } from '@/components/features/profile/usePublicProfile';
import { NoneYet } from '@/components/core/hub/NoneYet';

// ─── ProfileModal ─────────────────────────────────────────────────────────────

interface ProfileModalProps {
  userId: string | null;
  onClose: () => void;
}

export function ProfileModal({ userId, onClose }: ProfileModalProps) {
  const { user } = useAuth();

  const { status, data, followChanged } = usePublicProfile(userId);
  const [hireMeOpen, setHireMeOpen] = useState(false);
  const [preselectedServiceId, setPreselectedServiceId] = useState<string | undefined>();
  const [expandedComments, setExpandedComments] = useState<string | null>(null);

  const openHireModal = (serviceId?: string) => {
    setPreselectedServiceId(serviceId);
    setHireMeOpen(true);
  };

  if (!userId) return null;

  const profile = data?.profile ?? null;
  const { services = [], moodboards = [], ambassadorships = [], reviewStats = null } = data ?? {};
  const displayName = profile?.full_name || 'Anonymous';
  const initials = initialsOf(displayName);
  const isOwnProfile = user?.id === profile?.user_id;

  return (
    <>
      <Dialog open onOpenChange={() => onClose()}>
        <DialogContent hideClose className="no-card-hover w-[95vw] max-w-5xl p-0 overflow-hidden rounded-[var(--radius-panel)] gap-0 max-h-[92vh] flex flex-col">
          {/* sr-only because the design has no room for a visible heading. Radix logs a runtime
              warning without one and, more importantly, a screen reader announces the dialog with
              no name at all. */}
          <DialogTitle className="sr-only">Profile</DialogTitle>

          {/* ── Banner ──────────────────────────────────────────────────────── */}
          <div
            className="relative h-24 shrink-0 overflow-hidden bg-tile sm:h-28"
          >
            <div className="absolute top-3 right-3 flex items-center gap-1.5">
              {userId && (
                <Link
                  to={`/u/${userId}`}
                  onClick={onClose}
                  className="h-7 px-2.5 rounded-xs bg-card hover:text-[hsl(var(--accent-text))] text-xs flex items-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="h-3 w-3" />
                  Public Page
                </Link>
              )}
              <button aria-label="Close"
                onClick={onClose}
                className="w-7 h-7 rounded-xs bg-card flex items-center justify-center transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

        {status === 'loading' ? (
          <div className="flex items-center justify-center py-24 flex-1">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : !profile ? (
          <div className="flex-1 flex items-center justify-center">
            <p className="text-muted-foreground text-sm">{status === 'failed' ? 'The profile could not be loaded. Try again.' : 'Profile not found or private.'}</p>
          </div>
        ) : (
          <Tabs defaultValue="about" className="flex flex-col flex-1 min-h-0">
            {/* ── White profile header — outside overflow-y so avatar isn't clipped ── */}
            <div className="dashboard-card border-b border-hairline shrink-0 relative z-10">
              <div className="px-3 sm:px-6">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="flex items-start gap-4 flex-1 min-w-0">
                    {/* Avatar pulled up over banner */}
                    <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full border-4 border-background overflow-hidden bg-primary shrink-0 -mt-10 sm:-mt-12 ring-2 ring-primary/30">
                      {profile.avatar_url ? (
                        <img src={profile.avatar_url} alt={displayName} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <span className="text-2xl font-light text-primary-foreground">{initials}</span>
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 pt-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-xl font-semibold tracking-tight">{displayName}</h2>
                        {profile.professional_type && (
                          <Badge className="text-xs bg-primary/10 text-primary border-primary/20 font-normal">
                            {PROFESSIONAL_TYPE_LABELS[profile.professional_type] ?? profile.professional_type}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                        {profile.company && <span>{profile.company}</span>}
                        {profile.company && profile.location && <span className="text-muted-foreground/40">·</span>}
                        {profile.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3 shrink-0" />{profile.location}
                          </span>
                        )}
                      </p>
                      {profile.bio && (
                        <p className="text-sm text-muted-foreground mt-1 line-clamp-2 max-w-lg">{profile.bio}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pt-3">
                    <FollowButton
                      targetUserId={profile.user_id}
                      currentUserId={user?.id}
                      onToggle={followChanged}
                    />
                    <Button className="gap-2 px-4" size="sm" onClick={() => openHireModal()}>
                      <Mail className="h-3.5 w-3.5" />Hire Me
                    </Button>
                    {/* Request access to this factory's catalog (verified-factory profiles only). */}
                    <RequestFactoryAccessButton brand={profile.brand} show={profile.professional_type === 'supplier' && !isOwnProfile} />
                  </div>
                </div>

                <div className="flex items-center gap-4 sm:gap-8 py-4 border-t border-hairline mt-4">
                  <div className="text-center cursor-default">
                    <p className="text-lg font-semibold tabular-nums">{data?.followers == null ? '—' : formatNumber(data.followers)}</p>
                    <p className="text-xs text-muted-foreground">Followers</p>
                  </div>
                  <div className="text-center cursor-default">
                    <p className="text-lg font-semibold tabular-nums">{data?.following == null ? '—' : formatNumber(data.following)}</p>
                    <p className="text-xs text-muted-foreground">Following</p>
                  </div>
                  {(data?.publicBoards ?? 0) > 0 && (
                    <div className="text-center cursor-default">
                      <p className="text-lg font-semibold tabular-nums">{data?.publicBoards}</p>
                      <p className="text-xs text-muted-foreground">Boards</p>
                    </div>
                  )}
                  {reviewStats && (
                    <div className="flex items-center gap-1.5 cursor-default">
                      <Star className="h-4 w-4 text-[hsl(var(--accent-text))] fill-current shrink-0" />
                      <div>
                        <p className="text-lg font-semibold tabular-nums leading-none">{reviewStats.overall.toFixed(1)}</p>
                        <p className="text-xs text-muted-foreground">{reviewStats.count} reviews</p>
                      </div>
                    </div>
                  )}
                </div>

                <TabsList className="w-full h-auto flex-wrap justify-start gap-2 p-0 mb-2">
                  <TabsTrigger value="about" className="flex items-center gap-1.5 text-xs">
                    <UserCircle className="h-3.5 w-3.5" /> About
                  </TabsTrigger>
                  <TabsTrigger value="moodboards" className="flex items-center gap-1.5 text-xs">
                    <Grid3x3 className="h-3.5 w-3.5" /> Moodboards
                    {(data?.publicBoards ?? 0) > 0 && <span className="text-xs opacity-70">{data?.publicBoards}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="skills" className="flex items-center gap-1.5 text-xs">
                    <Tag className="h-3.5 w-3.5" /> Skills
                  </TabsTrigger>
                  <TabsTrigger value="services" className="flex items-center gap-1.5 text-xs">
                    <Briefcase className="h-3.5 w-3.5" /> Services
                  </TabsTrigger>
                  <TabsTrigger value="reviews" className="flex items-center gap-1.5 text-xs">
                    <Star className="h-3.5 w-3.5" /> Reviews
                    {reviewStats && <span className="text-xs opacity-70">{reviewStats.count}</span>}
                  </TabsTrigger>
                </TabsList>
              </div>
            </div>

            {/* ── Scrollable tab content ────────────────────────────────────── */}
            <div className="overflow-y-auto flex-1 bg-background">
              <div className="px-3 sm:px-6 py-4">
                {/* ── About ──────────────────────────────────────────── */}
                <TabsContent value="about" className="mt-0 space-y-4 pb-6">
                        {profile.bio && (
                          <div className="dashboard-card rounded-[var(--radius-panel)] border-0 p-5">
                              <h3 className="text-sm font-semibold flex items-center gap-2 mb-3 text-primary">
                                <UserCircle className="h-4 w-4" /> Bio
                              </h3>
                              <p className="text-sm text-muted-foreground leading-relaxed">{profile.bio}</p>
                          </div>
                        )}
                        {(profile.website_url || profile.location) && (
                          <div className="dashboard-card rounded-[var(--radius-panel)] border-0 p-5 space-y-2">
                              <h3 className="text-sm font-semibold flex items-center gap-2 mb-3 text-primary">
                                <Globe className="h-4 w-4" /> Contact & Location
                              </h3>
                              <ContactLines location={profile.location} websiteUrl={profile.website_url} />
                          </div>
                        )}
                        {reviewStats?.summary && (
                          <div className="dashboard-card rounded-[var(--radius-panel)] border-0 p-5 space-y-4">
                              <h3 className="text-xs font-semibold text-primary flex items-center gap-1.5">
                                <Sparkles className="h-3.5 w-3.5" /> AI Summary
                              </h3>
                              <p className="text-sm text-foreground/80 leading-relaxed">{reviewStats.summary}</p>
                              <ReviewDimensions stats={reviewStats} />
                          </div>
                        )}
                        {ambassadorships.length > 0 && (
                          <AmbassadorShowcase
                            ambassadorships={ambassadorships}
                            publicMoodboardIds={new Set(moodboards.map((m) => m.id))}
                            className="dashboard-card rounded-[var(--radius-panel)] border-0 p-5"
                          />
                        )}
                        {!profile.bio && !profile.website_url && !profile.location && !reviewStats?.summary && ambassadorships.length === 0 && (
                          <div className="py-12 text-center text-muted-foreground">
                            <UserCircle className="h-8 w-8 mx-auto mb-2 opacity-30" />
                            {isOwnProfile ? (
                              <>
                                <p className="text-sm">Your profile is empty.</p>
                                <Button asChild variant="outline" size="sm" className="mt-3">
                                  <Link to="/profile" onClick={onClose}><Pencil className="h-3.5 w-3.5 mr-1" />Edit Profile</Link>
                                </Button>
                              </>
                            ) : (
                              <p className="text-sm"><NoneYet>Nothing shared yet.</NoneYet></p>
                            )}
                          </div>
                        )}
                      </TabsContent>

                      {/* ── Moodboards ─────────────────────────────────────── */}
                      <TabsContent value="moodboards" className="mt-4 pb-6">
                        {moodboards.length === 0 ? (
                          <div className="flex flex-col items-center justify-center py-16 text-center">
                            <Grid3x3 className="h-10 w-10 text-muted-foreground/30 mb-3" />
                            <p className="text-muted-foreground text-sm"><NoneYet>No moodboards shared yet.</NoneYet></p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {moodboards.map((mb) => (
                              <div key={mb.id} className="min-w-0">
                                <HubMaterialImage src={mb.preview_url} className="aspect-[4/3] w-full rounded-xs" />
                                <div className="space-y-2 pt-3">
                                  <p className="font-medium text-sm leading-tight">{mb.title}</p>
                                  {mb.description && (
                                    <p className="text-xs text-muted-foreground line-clamp-1">{mb.description}</p>
                                  )}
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

                      {/* ── Skills ─────────────────────────────────────────── */}
                      <TabsContent value="skills" className="mt-4 pb-6">
                        {profile.skill_tags.length === 0 ? (
                          <div className="py-12 text-center text-muted-foreground">
                            <Tag className="h-8 w-8 mx-auto mb-2 opacity-30" />
                            <p className="text-sm"><NoneYet>No skills listed yet.</NoneYet></p>
                          </div>
                        ) : (
                          <SkillTags tags={profile.skill_tags} />
                        )}
                      </TabsContent>

                      {/* ── Services ───────────────────────────────────────── */}
                      <TabsContent value="services" className="mt-4 space-y-4 pb-6">
                        {services.length === 0 ? (
                          <div className="py-12 text-center text-muted-foreground">
                            <Briefcase className="h-8 w-8 mx-auto mb-2 opacity-30" />
                            <p className="text-sm"><NoneYet>No services listed yet.</NoneYet></p>
                          </div>
                        ) : (
                          <ServiceList services={services} onHire={openHireModal} profileUserId={profile.user_id} profileName={displayName} />
                        )}
                      </TabsContent>

                      {/* ── Reviews ────────────────────────────────────────── */}
                      <TabsContent value="reviews" className="mt-0 pb-6">
                        <ReviewsSection
                          profileUserId={profile.user_id}
                          currentUserId={user?.id}
                          services={services.map((s) => ({ id: s.id, name: s.name }))}
                        />
                      </TabsContent>
                    </div>
                  </div>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>

      {profile && (
        <HireMeModal
          open={hireMeOpen}
          onOpenChange={setHireMeOpen}
          toUserId={profile.user_id}
          toUserName={displayName}
          services={services}
          preselectedServiceId={preselectedServiceId}
        />
      )}
    </>
  );
}
