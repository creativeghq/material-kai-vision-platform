/** Market statistics stated with no source: a share, a growth rate, a market size or "studies show" with no link beside it. */

const SHARE = /\d+(?:[.,]\d+)?\s?%\s*(?:of|των|της|του|τους|απ[όο]\s+τ)/iu;
const CHANGE = /\d+(?:[.,]\d+)?\s?%[^.!?;\n]{0,40}?(?:increase|decrease|growth|rise|drop|higher|lower|αύξηση|μείωση|άνοδ|πτώση|ανάπτυξη|περισσότερ|λιγότερ)|(?:increase|decrease|growth|rise|drop|αύξηση|μείωση|άνοδ|πτώση|ανάπτυξη)[^.!?;\n]{0,25}?\d+(?:[.,]\d+)?\s?%/iu;
const MARKET_SIZE = /[€$£]\s?\d+(?:[.,]\d+)?\s?(?:bn|billion|million|trillion|δισ|εκατ)|\d+(?:[.,]\d+)?\s?(?:billion|million|trillion|δισεκατ|εκατομμύρ|δισ\.|εκατ\.)[^.!?;\n]{0,20}?(?:€|\$|£|euro|ευρώ|dollar|δολάρ)/iu;
const STUDY = /\baccording to (?:a |the )?(?:study|survey|research|report|data)|\b(?:studies|surveys|research|data) (?:show|shows|suggest|suggests|indicate)|σύμφωνα με (?:έρευν|μελέτ|στοιχεί|έκθεσ|στατιστικ)|(?:έρευνες|μελέτες|στατιστικά|στοιχεία) (?:δείχνουν|αναφέρουν|καταδεικνύουν)/iu;
/** Our own figures are first-hand data, not a market statistic. */
const OURS = /(?<!\p{L})(?:our|we|us|μας|εμείς)(?!\p{L})/iu;
const LINKED = /\]\(https?:\/\/[^)\s]+\)/;

export interface UnsourcedStat { sentence: string; block: string }

function proseBlocks(markdown: string): string[] {
  return markdown
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter((b) => b && !/^#{1,6}\s/.test(b) && !/^\|/.test(b) && !/^!\[/.test(b));
}

export function unsourcedStatistics(markdown: string): UnsourcedStat[] {
  const out: UnsourcedStat[] = [];
  for (const block of proseBlocks(markdown)) {
    const text = block.replace(/^>\s?(\[![a-z]+\][^\n]*)?/gm, '').trim();
    for (const sentence of text.split(/(?<=[.!?;])\s+(?=[\p{Lu}«"(])/u)) {
      const s = sentence.trim();
      if (s.length < 20 || LINKED.test(s) || OURS.test(s)) continue;
      if (SHARE.test(s) || CHANGE.test(s) || MARKET_SIZE.test(s) || STUDY.test(s)) out.push({ sentence: s, block });
    }
  }
  return out;
}
