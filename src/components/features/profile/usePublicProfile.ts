import { useEffect, useState } from 'react';

import { supabase } from '@/integrations/supabase/client';
import type { ServiceItem } from '@/components/core/Profile/ProfileTab';
import type { Ambassadorship } from '@/lib/ambassadorships';
import { listAmbassadorships } from '@/services/ambassadorService';
import { servicesService } from '@/modules/finance/services/servicesService';
import type { PublicMoodboard, ReviewStats } from './profileParts';

export interface PublicProfile {
  user_id: string;
  full_name: string;
  company: string;
  bio: string;
  avatar_url: string;
  location: string;
  website_url: string;
  skill_tags: string[];
  featured_moodboard_id: string | null;
  professional_type: string | null;
  show_listings?: boolean;
  /** The brand this profile is the verified factory of. */
  brand: string | null;
}

/** A null count could not be read: unknown, never zero. */
export interface PublicProfileData {
  profile: PublicProfile;
  services: ServiceItem[];
  ambassadorships: Ambassadorship[];
  moodboards: PublicMoodboard[];
  followers: number | null;
  following: number | null;
  publicBoards: number | null;
  reviewStats: ReviewStats | null;
}

type Review = { overall_rating: number; dimension_ratings: Record<string, number> | null };

export function reviewStatsOf(reviews: Review[], summary: string | null): ReviewStats | null {
  if (!reviews.length) return null;
  const totals: Record<string, { sum: number; count: number }> = {};
  for (const review of reviews) {
    for (const [key, value] of Object.entries(review.dimension_ratings ?? {})) {
      totals[key] ??= { sum: 0, count: 0 };
      totals[key].sum += Number(value);
      totals[key].count += 1;
    }
  }
  return {
    overall: reviews.reduce((sum, r) => sum + r.overall_rating, 0) / reviews.length,
    count: reviews.length,
    dimensions: Object.fromEntries(Object.entries(totals).map(([key, t]) => [key, t.sum / t.count])),
    summary,
  };
}

/** Null when the profile is private or does not exist. */
async function loadPublicProfile(userId: string): Promise<PublicProfileData | null> {
  const { data: row, error } = await supabase
    .from('user_profiles')
    .select('user_id, full_name, company, bio, avatar_url, location, website_url, skill_tags, featured_moodboard_id, professional_type, show_listings, factory_verified, factory_claimed_name')
    .eq('user_id', userId)
    .eq('is_public', true)
    .maybeSingle();
  if (error) throw error;
  if (!row) return null;

  const [services, ambassadorships, stats, reviews, summary] = await Promise.all([
    servicesService.listForProfile(userId).catch(() => []),
    listAmbassadorships(userId).catch(() => []),
    // Counts and public boards come from a self-guarded DEFINER read: a visitor cannot read user_follows or moodboards.
    supabase.rpc('get_public_profile_stats' as never, { p_user_id: userId } as never),
    supabase.from('profile_reviews').select('overall_rating, dimension_ratings').eq('to_user_id', userId),
    supabase.from('review_summaries').select('summary_text').eq('user_id', userId).maybeSingle(),
  ]);
  if (stats.error) console.error('[usePublicProfile] profile stats read failed:', stats.error.message);
  const counts = (stats.error ? null : stats.data) as unknown as {
    followers: number; following: number; public_boards: number; boards: PublicMoodboard[];
  } | null;

  const { factory_verified, factory_claimed_name, ...profile } = row;
  return {
    profile: {
      ...profile,
      skill_tags: profile.skill_tags ?? [],
      brand: factory_verified ? factory_claimed_name ?? null : null,
    } as PublicProfile,
    services,
    ambassadorships,
    moodboards: counts?.boards ?? [],
    followers: counts?.followers ?? null,
    following: counts?.following ?? null,
    publicBoards: counts?.public_boards ?? null,
    reviewStats: reviewStatsOf((reviews.data ?? []) as Review[], summary.data?.summary_text ?? null),
  };
}

export type PublicProfileStatus = 'loading' | 'ready' | 'not_found' | 'failed';

/** Everything a visitor may see of one member. A reply for a member no longer shown is dropped. */
export function usePublicProfile(userId: string | null | undefined) {
  const [state, setState] = useState<{ status: PublicProfileStatus; data: PublicProfileData | null }>({ status: 'loading', data: null });

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setState({ status: 'loading', data: null });
    loadPublicProfile(userId)
      .then((data) => { if (!cancelled) setState({ status: data ? 'ready' : 'not_found', data }); })
      .catch((error) => {
        console.error('[usePublicProfile] load failed:', error);
        if (!cancelled) setState({ status: 'failed', data: null });
      });
    return () => { cancelled = true; };
  }, [userId]);

  const followChanged = (nowFollowing: boolean) => setState((s) => (s.data?.followers == null ? s : {
    ...s, data: { ...s.data, followers: s.data.followers + (nowFollowing ? 1 : -1) },
  }));

  return { ...state, followChanged };
}

export const initialsOf = (name: string) =>
  name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
