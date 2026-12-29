import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LEGACY_SECTION_ALIASES, SEO_SECTIONS, activeSeoTabId, resolveSeoTarget, sectionOwnsTab, seoSectionTabs, seoSectionViews,
} from '@/components/core/Profile/seo/sections';

const OPPORTUNITY_TAB: Record<string, string> = Object.fromEntries(
  [...(readFileSync('src/components/core/Profile/seo/WebsiteOpportunitiesCard.tsx', 'utf8')
    .match(/export const OPPORTUNITY_TAB[^{]*\{([\s\S]*?)\};/)?.[1] ?? '')
    .matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]),
);

const PRE_475_IDS = [
  'overview', 'gsc', 'cannibalisation', 'ranks', 'serp-features',
  'analytics', 'analytics-pages', 'analytics-geo', 'analytics-tech', 'analytics-commerce',
  'analytics-funnel', 'analytics-retention',
  'ai', 'rankings', 'competitors', 'domains',
  'articles', 'research', 'brand',
  'crawl', 'health', 'llms',
  'runs', 'reports',
];

describe('the website sections (#475)', () => {
  it('has twelve sections', () => {
    expect(SEO_SECTIONS).toHaveLength(12);
  });

  it('every pre-#475 ?section= id still lands on a real section and view', () => {
    for (const id of PRE_475_IDS) {
      const t = resolveSeoTarget(id);
      expect(SEO_SECTIONS.some((s) => s.value === t.section), id).toBe(true);
      const views = seoSectionViews(t.section);
      if (views.length) expect(views.some((v) => v.value === t.view), `${id} -> ${t.section}/${t.view}`).toBe(true);
      else expect(t.view, id).toBeNull();
    }
  });

  it('every alias names a view its section declares', () => {
    for (const [legacy, t] of Object.entries(LEGACY_SECTION_ALIASES)) {
      const views = seoSectionViews(t.section);
      expect(views.length ? views.some((v) => v.value === t.view) : t.view === null, legacy).toBe(true);
    }
    expect(resolveSeoTarget('articles', 'brand')).toEqual({ section: 'brand', view: null });
  });

  it('every section/view pair is reachable, and an unknown view falls back to the first', () => {
    for (const s of SEO_SECTIONS) {
      for (const v of s.views ?? []) expect(resolveSeoTarget(s.value, v.value)).toEqual({ section: s.value, view: v.value });
      expect(resolveSeoTarget(`${s.value}/nope`).view).toBe(s.views?.[0]?.value ?? null);
    }
    expect(resolveSeoTarget('nonsense')).toEqual({ section: 'overview', view: null });
  });

  it('every opportunity opens a real target', () => {
    expect(Object.keys(OPPORTUNITY_TAB).length).toBeGreaterThan(3);
    for (const [kind, target] of Object.entries(OPPORTUNITY_TAB)) {
      const t = resolveSeoTarget(target);
      expect(t.section === 'overview' && target !== 'overview', `${kind} -> ${target} fell back to Overview`).toBe(false);
    }
  });

  it('every section and every view is reachable from the tabs or a view strip', () => {
    const tabs = seoSectionTabs();
    expect(tabs.map((t) => t.label ?? t.items[0].label))
      .toEqual(['Overview', 'Brand', 'Search', 'Audience', 'Visibility', 'Content', 'Technical', 'Activity']);
    const ids = tabs.flatMap((t) => t.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    const src = readFileSync('src/components/core/Profile/WebsiteSeoDashboard.tsx', 'utf8');
    for (const s of SEO_SECTIONS) {
      const targets = s.views?.length ? s.views.map((v) => resolveSeoTarget(s.value, v.value)) : [resolveSeoTarget(s.value)];
      for (const t of targets) expect(ids, `${t.section}/${t.view} lights no tab`).toContain(activeSeoTabId(t));
      expect(src, `${s.value} renders no pane`).toContain(`tab === '${s.value}' &&`);
      if (s.views?.length) expect(src.includes(`viewStrip('${s.value}')`), s.value).toBe(!sectionOwnsTab(s.value));
    }
    for (const id of ids) expect(activeSeoTabId(resolveSeoTarget(id)), id).toBe(id);
  });

  it('the sections are tabs over full-width content, never a rail', () => {
    const src = readFileSync('src/components/core/Profile/WebsiteSeoDashboard.tsx', 'utf8');
    expect(src).toContain('<HubSectionTabs');
    expect(src).toContain('<HubTabNav');
    expect(src).not.toMatch(/orientation="vertical"|HubSideNav|section-rail/);
  });
});
