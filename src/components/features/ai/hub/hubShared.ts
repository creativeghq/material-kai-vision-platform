import type { ActionConfirmationItem } from '@/components/features/ai/ActionConfirmationCard';
import type { ConfirmData } from '@/components/features/ai/hub/hubTypes';

/** A card saved before batching holds its one action at the top level. */
export const confirmItems = (d: ConfirmData): ActionConfirmationItem[] => (d.items?.length ? d.items : [d]);

export const RESUME_BUBBLE = 'Approved — carry on with what I asked.';

export const isSeoToolkitCard = (type: unknown): type is string =>
  typeof type === 'string' && type.startsWith('seo_') && type.endsWith('_card') && type !== 'seo_research_card';

/**
 * The image modal (ProgressiveImageGrid) cannot reach the generation pipeline itself, so a
 * one-click action there is handed back through `onEditImage` as a sentinel-encoded URL and
 * auto-submitted here instead of opening the edit builder.
 */
export const DIRECT_EDIT_ACTIONS = [
  { sentinel: '|LIGHTING|', mode: 'image-edit' },
  { sentinel: '|UNSTAGE|', mode: 'unstage' },
] as const;

export function decodeDirectEditAction(
  encoded: string,
): { imageUrl: string; prompt: string; mode: string } | null {
  for (const { sentinel, mode } of DIRECT_EDIT_ACTIONS) {
    const idx = encoded.indexOf(sentinel);
    if (idx !== -1) {
      return {
        imageUrl: encoded.slice(0, idx),
        prompt: encoded.slice(idx + sentinel.length),
        mode,
      };
    }
  }
  return null;
}

// Normalize Claude content — can be string, {type,text} object, or [{type,text}] array
export const normalizeContent = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b: any) => b?.type === 'text')
      .map((b: any) => b.text ?? '')
      .join('');
  }
  if (content && typeof content === 'object' && (content as any).type === 'text') {
    return (content as any).text ?? '';
  }
  return String(content ?? '');
};
