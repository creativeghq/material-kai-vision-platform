import type { SegmentWithResults } from '@/hooks/useSegmentation';
import { decodeDirectEditAction } from '@/components/features/ai/hub/hubShared';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';

/** What the picture window hands back to the chat, wherever the window was opened from. */
export function imageActions(h: Hub, room?: { room_type?: string | null; style?: string | null }) {
  const ask = (prompt: string, image?: string) => {
    if (image) h.setAttachedImages([image]);
    h.setInput(prompt);
    h.queueSend();
  };
  return {
    onEditImage: (imageUrl: string) => {
      const direct = decodeDirectEditAction(imageUrl);
      if (direct) {
        h.setSelectedGenerationMode(direct.mode);
        ask(direct.prompt, direct.imageUrl);
        return;
      }
      h.setAttachedImages([imageUrl]);
      h.setSelectedGenerationMode('image-edit');
      h.setGeminiEditRoomType(room?.room_type || null);
      h.setGeminiEditStyle(room?.style || null);
      h.setShowGeminiEditModal(true);
    },
    onAskJARVIS: (segment: SegmentWithResults) => ask(
      `Find products similar to this material zone from my 3D render: ${segment.material_type}, ${segment.finish} finish${segment.crop_storage_url ? `. Image: ${segment.crop_storage_url}` : ''}`,
    ),
    onFindMaterial: (segment: SegmentWithResults) => ask(
      `Find this exact material using all available search methods. Zone analysis: ${segment.label} — material type: ${segment.material_type}, finish: ${segment.finish}, dominant color: ${segment.dominant_color}, confidence: ${Math.round((segment.confidence ?? 0) * 100)}%. Identify and return matching products from our catalog with full similarity scoring across all dimensions.`,
      segment.crop_data_url || segment.crop_storage_url || undefined,
    ),
  };
}
