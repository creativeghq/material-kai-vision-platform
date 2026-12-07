import { supabase } from '@/integrations/supabase/client';
import { parseEdgeError } from '@/utils/edgeError';
import type { ResearchPlatform } from './socialResearchVocabulary';

export type { ResearchPlatform };

export interface PostDecode {
  hook: { text: string; technique: string };
  tension: string;
  payoff: string;
  beats: string[];
  why_it_works: string[];
  reusable_template: string;
  call_to_action: string | null;
  limits: string | null;
}

export interface CommentAnalysis {
  sampled: number;
  labelled: number;
  unlabelled: number;
  tags: Record<string, { count: number; themes: { label: string; quote: string }[] }>;
  ideas: string[];
}

export interface ResearchPost {
  id: string;
  platform: ResearchPlatform;
  url: string;
  author_handle: string | null;
  caption: string | null;
  posted_at: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  thumbnail_url: string | null;
  saved: boolean;
  engagement_rate: number | null;
  is_viral: boolean | null;
  creator_median_views: number | null;
  vs_median: number | null;
  is_outlier: boolean | null;
  transcript_method: 'captions' | 'ai' | 'caption_fallback' | 'failed' | null;
  decode_status: 'ok' | 'failed' | null;
  decode: PostDecode | null;
  decode_error: string | null;
  comment_analysis_status: 'ok' | 'no_comments' | 'failed' | null;
  comment_analysis: CommentAnalysis | null;
  comment_analysis_error: string | null;
}

export interface ResearchThresholds { viral_views: number; outlier_multiple: number; median_min_posts: number }

export interface TrackedCreator {
  id: string;
  platform: ResearchPlatform;
  handle: string;
  display_name: string | null;
  followers: number | null;
  posts_count: number | null;
  avatar_url: string | null;
  sync_status: 'pending' | 'ok' | 'failed';
  sync_error: string | null;
  last_synced_at: string | null;
}

export interface ExperimentVariant { post_id: string; platform: string; caption: string | null; status: string; published_at: string | null }

export interface ExperimentReading {
  variant: 'a' | 'b';
  checkpoint_hours: number;
  hours_since_publish: number | null;
  status: 'ok' | 'collector_failed';
  error: string | null;
  metric: number | null;
}

export interface SocialExperiment {
  id: string;
  name: string;
  hypothesis: string | null;
  winner_metric: string;
  status: 'open' | 'closed';
  created_at: string;
  variants: { a: ExperimentVariant; b: ExperimentVariant };
  readings: ExperimentReading[];
  result: {
    state: 'waiting_to_publish' | 'no_reading' | 'in_progress' | 'final';
    checkpoint_hours: number | null;
    a: number | null;
    b: number | null;
    leader: 'a' | 'b' | 'tie' | null;
    lift_pct: number | null;
  };
}

export interface SearchSummary { found: number; kept: number; views_unknown: number; provider_credits_used: number; post_ids: string[] }

export class SocialResearchError extends Error {
  constructor(message: string, readonly code: string | null) { super(message); }
}

async function call<T>(body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('social-research', { body });
  if (error) {
    const parsed = await parseEdgeError(error, fallback);
    throw new SocialResearchError(parsed.message, parsed.code ?? null);
  }
  if (data?.success === false) throw new SocialResearchError(String(data.error ?? fallback), data.code ?? null);
  return data.data as T;
}

export const socialResearchService = {
  async credential(workspaceId: string) {
    const { data, error } = await supabase.from('workspace_social_research_credentials' as never)
      .select('key_hint, enabled, verified_at, credits_remaining, last_error').eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw error;
    return (data as { key_hint: string | null; enabled: boolean; verified_at: string | null; credits_remaining: number | null; last_error: string | null } | null) ?? null;
  },
  saveKey: (workspaceId: string, apiKey: string) =>
    call<{ connected: boolean; credits_remaining: number | null }>({ action: 'credentials', workspace_id: workspaceId, api_key: apiKey }, 'Could not save the key'),
  disconnect: (workspaceId: string) =>
    call<{ connected: boolean }>({ action: 'credentials', workspace_id: workspaceId, disconnect: true }, 'Could not disconnect'),

  posts: (workspaceId: string, filter: { platform?: ResearchPlatform; creator_id?: string; saved?: boolean; search?: string } = {}) =>
    call<{ thresholds: ResearchThresholds; posts: ResearchPost[] }>({ action: 'list_posts', workspace_id: workspaceId, ...filter }, 'Could not load the posts'),
  search: (workspaceId: string, platform: ResearchPlatform, query: string) =>
    call<SearchSummary>({ action: 'search', workspace_id: workspaceId, platform, query }, 'The search failed'),
  lookup: (workspaceId: string, url: string) =>
    call<{ post_id: string }>({ action: 'lookup', workspace_id: workspaceId, url }, 'Could not read that post'),
  decode: (postId: string) => call<{ decode: PostDecode }>({ action: 'decode', post_id: postId }, 'The post could not be decoded'),
  comments: (postId: string) =>
    call<{ status: 'ok' | 'no_comments'; analysis?: CommentAnalysis }>({ action: 'comments', post_id: postId }, 'The comments could not be analysed'),
  save: (postId: string, saved: boolean) => call<{ saved: boolean }>({ action: 'save', post_id: postId, saved }, 'Could not save the post'),

  creators: async (workspaceId: string) =>
    (await call<{ creators: TrackedCreator[] }>({ action: 'list_creators', workspace_id: workspaceId }, 'Could not load the creators')).creators,
  trackCreator: (workspaceId: string, platform: ResearchPlatform, handle: string) =>
    call<{ creator_id: string }>({ action: 'track_creator', workspace_id: workspaceId, platform, handle }, 'Could not track the creator'),
  refreshCreator: (creatorId: string) => call<{ creator_id: string }>({ action: 'refresh_creator', creator_id: creatorId }, 'Could not refresh the creator'),
  async untrackCreator(creatorId: string) {
    const { error } = await supabase.from('social_tracked_creators' as never).delete().eq('id', creatorId);
    if (error) throw error;
  },

  experiments: async (workspaceId: string) =>
    (await call<{ experiments: SocialExperiment[] }>({ action: 'list_experiments', workspace_id: workspaceId }, 'Could not load the tests')).experiments,
  createExperiment: (workspaceId: string, input: { name: string; hypothesis: string; winner_metric: string; post_a_id: string; post_b_id: string }) =>
    call<{ experiment_id: string }>({ action: 'experiment_create', workspace_id: workspaceId, ...input }, 'Could not create the test'),
  readExperiment: (experimentId: string) =>
    call<{ readings_taken: { variant: string; checkpoint_hours: number; status: string; note?: string }[]; experiment: SocialExperiment | null }>(
      { action: 'experiment_read', experiment_id: experimentId }, 'Could not read the figures'),
  closeExperiment: (experimentId: string) => call<{ status: string }>({ action: 'experiment_close', experiment_id: experimentId }, 'Could not close the test'),
  async ownPosts(workspaceId: string) {
    const { data, error } = await supabase.from('social_posts')
      .select('id, platform, status, caption, published_at, scheduled_at')
      .eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(50);
    if (error) throw error;
    return (data ?? []) as { id: string; platform: string; status: string; caption: string | null; published_at: string | null; scheduled_at: string | null }[];
  },
};
