import { collectConversationMedia, gridJobIdsOf, gridTilesOf, stillsOf } from '../../_shared/conversation-media.ts';
import { supabase } from '../lib/runtime.ts';

export interface ConversationPictures {
  /** Every earlier render, staging, board and video, so any image tool can work from one. */
  conversationMedia: any[];
  conversationImages: string[];
  /** What the person uploaded on earlier turns, newest last. */
  priorUploadedImages: string[];
  /**
   * What an image tool treats as the person's picture: this turn's uploads, or else the last SET
   * they attached. Never used for vision, tool binding or model choice, which would bill it again.
   */
  toolImages: string[];
}

export async function conversationPictures(messages: any[], images: string[], userId: string): Promise<ConversationPictures> {
  const gridJobs = gridJobIdsOf(messages).slice(-10);
  const gridTiles: Record<string, string[]> = {};
  if (gridJobs.length && userId) {
    const { data: jobs } = await supabase.from('generation_3d').select('id, models_results').in('id', gridJobs).eq('user_id', userId);
    for (const j of (jobs ?? []) as Array<{ id: string; models_results: unknown }>) gridTiles[j.id] = gridTilesOf(j.models_results);
  }
  const conversationMedia = collectConversationMedia(messages, gridTiles);
  const conversationImages: string[] = stillsOf(conversationMedia);

  const priorUploadGroups: string[][] = messages
    .filter((m: any) => m.role === 'user')
    .map((m: any) => {
      const raw = m.images ?? m.metadata?.attachedImages;
      return Array.isArray(raw) ? raw.filter((u: unknown): u is string => typeof u === 'string' && !!u) : [];
    })
    .filter((group: string[]) => group.length > 0);
  const priorUploadedImages: string[] = priorUploadGroups.flat();

  const toolImages: string[] = images.length > 0
    ? images
    : (priorUploadGroups[priorUploadGroups.length - 1] ?? []);

  return { conversationMedia, conversationImages, priorUploadedImages, toolImages };
}
