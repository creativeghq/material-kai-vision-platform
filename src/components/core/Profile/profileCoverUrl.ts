interface CoverBoard { id: string; preview_url?: string | null }

/** The featured board's picture, else the newest public board that has one. */
export function profileCoverUrl(boards: CoverBoard[], featuredId: string | null): string | null {
  const featured = boards.find((b) => b.id === featuredId)?.preview_url;
  return featured || boards.find((b) => b.preview_url)?.preview_url || null;
}
