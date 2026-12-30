/** A suggested anchor is often a page title, so its short forms count too: without the site name, then without the subtitle. */
function anchorForms(anchor: string): string[] {
  const page = anchor.split(' | ')[0].trim();
  const short = page.replace(/\s*[—–:(].*$/, '').trim();
  return [...new Set([anchor.trim(), page, short])].filter((a) => a.length > 2);
}

const blank = (s: string) => ' '.repeat(s.length);

/** Where the anchor stands as whole words, in any alphabet, outside headings, code, images and links. */
export function findAnchor(markdown: string, anchor: string): { start: number; end: number } | null {
  const text = markdown
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/^#{1,6} .*$/gm, blank)
    .replace(/!?\[[^\]\n]*\]\([^)\n]*\)/g, blank)
    .replace(/<[^>\n]*>/g, blank);
  for (const form of anchorForms(anchor)) {
    const words = form.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const hit = new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, 'iu').exec(text);
    if (hit) return { start: hit.index, end: hit.index + hit[0].length };
  }
  return null;
}

/** The article with the anchor's first mention linked, in the article's own wording. Null when it is not mentioned. */
export function linkAnchor(markdown: string, anchor: string, url: string): string | null {
  const at = findAnchor(markdown, anchor);
  if (!at) return null;
  return `${markdown.slice(0, at.start)}[${markdown.slice(at.start, at.end)}](${url})${markdown.slice(at.end)}`;
}
