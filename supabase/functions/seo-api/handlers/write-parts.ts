import type { ArticlePlan } from '../../_shared/seo-types.ts';

export const WRITE_MAX_PARTS = 3;
/** At or above this target an article is split; below it one call writes it whole. */
const SPLIT_FROM_WORDS = 1500;
/** The lead, TL;DR and Key Takeaways the first part writes, counted toward its share. */
export const OPENING_WORDS = 200;

export type PlanSection = ArticlePlan['sections'][number];

export function splitOutline(sections: PlanSection[], targetWords: number): PlanSection[][] {
  const parts = targetWords >= SPLIT_FROM_WORDS ? Math.min(WRITE_MAX_PARTS, sections.length) : 1;
  if (parts <= 1) return [sections];
  const weight = (s: PlanSection) => Math.max(50, Number(s.estimatedWordCount) || 0);
  const total = sections.reduce((n, s) => n + weight(s), 0) + OPENING_WORDS;
  const groups: PlanSection[][] = [[]];
  let carried = OPENING_WORDS;
  sections.forEach((s, i) => {
    const left = sections.length - i;
    const open = groups.length;
    const due = (total * open) / parts;
    // Close the group once it holds its share, keeping at least one section for every later group.
    if (groups[open - 1].length && open < parts && (carried + weight(s) / 2 > due || left === parts - open)) groups.push([]);
    groups[groups.length - 1].push(s);
    carried += weight(s);
  });
  return groups;
}
