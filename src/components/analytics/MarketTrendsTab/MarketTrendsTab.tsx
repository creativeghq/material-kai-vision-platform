import React, { useEffect, useRef, useState } from 'react';
import { CATEGORY_VOCAB } from '@/lib/categoryVocab.generated';
import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  TrendingUp, Search, Target, Award, Globe, Layers, Activity,
  Download, Calendar, ChevronUp, ChevronDown, Minus, Star, Eye, Users,
} from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Badge } from '@/components/core/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { formatDate, todayLocalISO } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import {
  COLORS, KpiCard, SectionHeader, EmptyState, LifecycleBadge,
  prettifyKey, getLifecycle, formatProfType,
} from '../shared/AnalyticsUIComponents';
import {
  weeksAgo,
  buildMonthlyTrend,
  forecastWeeks,
  downloadCSV,
  CHART_MARGINS,
  GRID_PROPS,
} from '../shared/analyticsUtils';

/**
 * The four sub-areas the sections group into. Order here is the order of the rail.
 *   demand    — momentum, demanded materials & attributes, the 4-week forecast, seasonality
 *   discovery — how buyers reach a product, and what they searched for and did not find
 *   buyers    — who they are, how long they take, where they drop out
 *   activity  — what they actually did: moodboards, quotes, baskets, 3D scenes
 */
const MARKET_TABS = [
  { value: 'demand', label: 'Demand', icon: TrendingUp },
  { value: 'discovery', label: 'Discovery', icon: Search },
  { value: 'buyers', label: 'Buyers', icon: Users },
  { value: 'activity', label: 'Activity', icon: Activity },
] as const;

export const MarketTrendsTab: React.FC = () => {
  const [timeRange, setTimeRange] = useState<number>(12);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [platformCategories, setPlatformCategories] = useState<{ key: string; label: string }[]>([]);

  const [kpis, setKpis] = useState<{ topCategoryKey: string | null; topCategorySaves: number; totalCategorySaves: number; topBuyerType: string }>(
    { topCategoryKey: null, topCategorySaves: 0, totalCategorySaves: 0, topBuyerType: '—' });
  const [discoveryChannels, setDiscoveryChannels] = useState<{ name: string; value: number }[]>([]);
  const [topMoodboardItems, setTopMoodboardItems] = useState<{ name: string; category: string; materialType?: string; boardCount: number }[]>([]);
  const [topQuotedItems, setTopQuotedItems] = useState<{ name: string; category: string; materialType?: string; quoteCount: number; addedFrom: string }[]>([]);

  // ── Attribute picker
  const [attrSource, setAttrSource] = useState<string>('');
  const [attrSourceKeys, setAttrSourceKeys] = useState<string[]>([]);
  const [metadataByKey, setMetadataByKey] = useState<Map<string, { attribute: string; count: number }[]>>(new Map());
  const [metadataFieldLabels, setMetadataFieldLabels] = useState<Map<string, string>>(new Map());

  const [buyerTypeData, setBuyerTypeData] = useState<{ type: string; saves: number; quotes: number }[]>([]);

  const [vrKpis, setVrKpis] = useState({ totalGenerations: 0, topRoomType: '—' });
  const [zeroResultDemands, setZeroResultDemands] = useState<{ term: string; count: number; lastSeen: string }[]>([]);
  const [quoteBasketsData, setQuoteBasketsData] = useState<{ product1: string; product2: string; count: number }[]>([]);
  const [lifecycle, setLifecycle] = useState<{ savedPairs: number; quotedPairs: number; medianDays: number | null; conversionPct: number | null } | 'error' | null>(null);

  // ── New analytics sections
  const [engagementFunnel, setEngagementFunnel] = useState<{ stage: string; count: number; rate: string; color: string }[]>([]);
  const [discoveryByProduct, setDiscoveryByProduct] = useState<{ name: string; search: number; agent: number; threeD: number; manual: number; page: number }[]>([]);

  // ── Market direction / strategic intelligence
  const [materialGrowthRates, setMaterialGrowthRates] = useState<{ name: string; thisWeek: number; priorWeek: number; growthPct: number; lifecycle: string }[]>([]);
  const [roomTypeTrends, setRoomTypeTrends] = useState<{ roomType: string; thisWeek: number; priorWeek: number; growthPct: number }[]>([]);
  const [segmentGrowth, setSegmentGrowth] = useState<{ type: string; thisWeek: number; priorWeek: number; growthPct: number }[]>([]);

  // ── Seasonal trends (monthly, this year vs last year)
  const [monthlyTrend, setMonthlyTrend] = useState<{ label: string; thisYear: number; lastYear: number }[]>([]);

  // Sub-area is URL-driven so the App Launcher (and any shared link) can address one directly.
  // An unknown ?tab= falls back to Demand rather than selecting no tab and painting a blank body —
  // the failure deepLinkTargets.test.ts exists to catch.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab = MARKET_TABS.some((t) => t.value === tabParam) ? tabParam! : 'demand';
  const setTab = (v: string) => {
    const p = new URLSearchParams(searchParams);
    p.set('tab', v);
    setSearchParams(p, { replace: true });
  };

  // ── Computed inline
  const displayedAttributes = metadataByKey.get(attrSource) ?? [];

  // ── Export handler
  const handleExport = () => {
    const header = ['Material', 'This Period Saves', 'Prior Period Saves', 'Growth %', 'Lifecycle', 'Forecast W+1', 'Forecast W+2', 'Forecast W+3', 'Forecast W+4'];
    const dataRows = materialGrowthRates.slice(0, 20).map((r) => {
      const fc = forecastWeeks(r.thisWeek, r.growthPct, 4);
      return [r.name, String(r.thisWeek), String(r.priorWeek), `${r.growthPct}%`, r.lifecycle, ...fc.map(String)];
    });
    downloadCSV(`material-trends-${todayLocalISO()}.csv`, [header, ...dataRows]);
  };

  // ── Load platform categories once on mount
  useEffect(() => {
    supabase.from('material_categories').select('display_name, category_key').eq('is_active', true).order('sort_order')
      .then(({ data }) => {
        if (data && data.length > 0) {
          setPlatformCategories(data.map((d: any) => ({ key: String(d.category_key), label: String(d.display_name) })));
        } else {
          setPlatformCategories(CATEGORY_VOCAB.map((c) => ({ key: c.key, label: c.displayName })));
        }
      });
  }, []);

  // ── Load metadata field labels once on mount
  useEffect(() => {
    supabase.from('material_metadata_fields').select('field_name, display_name')
      .then(({ data }) => {
        if (data && data.length > 0) {
          const m = new Map<string, string>();
          data.forEach((d: any) => { if (d.field_name && d.display_name) m.set(String(d.field_name), String(d.display_name)); });
          setMetadataFieldLabels(m);
        }
      });
  }, []);

  /*
   * Loading follows the tabs. The core fetch — the queries behind the KPI row and the
   * discovery-channel breakdown — always runs, because the KPIs sit
   * above the rail and are on screen whichever sub-area you are in. Everything else is a PANE
   * loader that fires the first time you open its sub-area: 3D scenes and quote baskets for
   * Activity, the funnel for Buyers, unmatched search terms for Discovery, week-over-week growth and
   * two years of seasonality for Demand.
   */
  const coreTotals = useRef({ saves: 0, quoted: 0 });
  const panesLoaded = useRef(new Set<string>());
  const [coreReady, setCoreReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCoreReady(false);
    panesLoaded.current.clear();
    load().finally(() => { if (!cancelled) setCoreReady(true); });
    return () => { cancelled = true; };
  }, [timeRange, selectedCategory]);

  useEffect(() => {
    if (!coreReady) return;
    const key = `${tab}|${timeRange}|${selectedCategory}`;
    if (panesLoaded.current.has(key)) return;
    panesLoaded.current.add(key);
    const run = tab === 'demand' ? loadDemandPane
      : tab === 'discovery' ? loadDiscoveryPane
      : tab === 'buyers' ? loadBuyersPane
      : loadActivityPane;
    run().catch((e) => {
      panesLoaded.current.delete(key);
      console.error(`Market trends "${tab}" pane failed:`, e);
    });
  }, [coreReady, tab, timeRange, selectedCategory]);

  // ── Data loading ───────────────────────────────────────────
  const load = async () => {
    try {
      const ago = weeksAgo(timeRange);
      const [{ data: qItems }, { data: mbItems }] = await Promise.all([
        supabase.from('quote_items').select('product_id, added_from, quotes(user_id), products(id, name, metadata)').gte('added_at', ago.toISOString()).limit(500),
        supabase.from('moodboard_items').select('moodboard_id, material_id, products(id, name, metadata)').gte('added_at', ago.toISOString()).limit(1000),
      ]);

      const catFilter = (item: any) => {
        if (selectedCategory === 'all') return true;
        const cat = (item.products as any)?.metadata?.material_category ?? '';
        return String(cat).toLowerCase() === selectedCategory.toLowerCase();
      };
      const filteredMbItems = (mbItems ?? []).filter(catFilter);
      const filteredQItems = (qItems ?? []).filter(catFilter);

      const savesByCategory = new Map<string, number>();
      (mbItems ?? []).forEach((item: any) => {
        const cat = (item.products as any)?.metadata?.material_category;
        if (cat) savesByCategory.set(String(cat), (savesByCategory.get(String(cat)) ?? 0) + 1);
      });
      const topCategory = Array.from(savesByCategory.entries()).sort((a, b) => b[1] - a[1])[0];

      const skipKeys = new Set(['factory_name', 'created_at', 'updated_at', 'id', 'image_url', 'url', 'description', 'category', 'name']);
      const keyMap = new Map<string, Map<string, number>>();
      filteredMbItems.forEach((item: any) => {
        const meta = ((item.products as any)?.metadata ?? {}) as Record<string, unknown>;
        Object.entries(meta).forEach(([key, val]) => {
          if (skipKeys.has(key) || val == null || val === '') return;
          if (!keyMap.has(key)) keyMap.set(key, new Map());
          const vals: string[] = Array.isArray(val) ? val.map(String) : [String(val)];
          vals.forEach((v) => {
            const k = v.slice(0, 40);
            keyMap.get(key)!.set(k, (keyMap.get(key)!.get(k) ?? 0) + 1);
          });
        });
      });
      const newKeys = Array.from(keyMap.keys()).sort();
      setAttrSourceKeys(newKeys);
      setAttrSource(prev => (prev === '' || prev === 'intent' || !newKeys.includes(prev)) ? (newKeys[0] ?? '') : prev);
      const newMetaByKey = new Map<string, { attribute: string; count: number }[]>();
      keyMap.forEach((valMap, key) => {
        newMetaByKey.set(key, Array.from(valMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([attribute, count]) => ({ attribute, count })));
      });
      setMetadataByKey(newMetaByKey);

      const channelMap = new Map<string, number>();
      filteredQItems.forEach((qi: any) => { const ch = qi.added_from ?? 'manual'; channelMap.set(ch, (channelMap.get(ch) ?? 0) + 1); });
      const channelLabels: Record<string, string> = { search: 'Search', agent: 'AI Agent', '3d_generation': '3D Generation', manual: 'Manual', product_page: 'Product Page', moodboard: 'Moodboard' };
      setDiscoveryChannels(Array.from(channelMap.entries()).map(([k, v]) => ({ name: channelLabels[k] ?? k, value: v })));

      const mbProductCount = new Map<string, { name: string; category: string; count: number }>();
      filteredMbItems.forEach((item: any) => {
        const p = item.products as any;
        if (!p?.name) return;
        const key = String(p.id ?? p.name);
        const entry = mbProductCount.get(key) ?? { name: String(p.name).slice(0, 40), category: String(p.metadata?.material_category ?? 'Other'), count: 0 };
        entry.count++;
        mbProductCount.set(key, entry);
      });
      setTopMoodboardItems(Array.from(mbProductCount.values()).sort((a, b) => b.count - a.count).slice(0, 15).map(v => ({ name: v.name, category: v.category, boardCount: v.count })));

      const qProductCount = new Map<string, { name: string; category: string; count: number; addedFrom: string }>();
      filteredQItems.forEach((qi: any) => {
        const p = qi.products as any;
        if (!p?.name) return;
        const key = String(p.id ?? p.name);
        const entry = qProductCount.get(key) ?? { name: String(p.name).slice(0, 40), category: String(p.metadata?.material_category ?? 'Other'), count: 0, addedFrom: qi.added_from ?? 'manual' };
        entry.count++;
        qProductCount.set(key, entry);
      });
      setTopQuotedItems(Array.from(qProductCount.values()).sort((a, b) => b.count - a.count).slice(0, 15).map(v => ({ name: v.name, category: v.category, quoteCount: v.count, addedFrom: v.addedFrom })));

      let topBuyerType = '—';
      try {
        const mbIdSet = [...new Set(filteredMbItems.map((i: any) => i.moodboard_id).filter(Boolean))];
        const { data: mbUsers } = mbIdSet.length > 0
          ? await supabase.from('moodboards').select('id, user_id').in('id', mbIdSet.slice(0, 500))
          : { data: [] };
        const mbIdToUser = new Map((mbUsers ?? []).map((m: any) => [m.id, m.user_id]));
        const quoteUser = (qi: any) => (qi.quotes as any)?.user_id as string | undefined;
        const userIdSet = [...new Set([...(mbUsers ?? []).map((m: any) => m.user_id), ...filteredQItems.map(quoteUser)].filter(Boolean))];
        const { data: userTypes } = userIdSet.length > 0
          ? await supabase.from('user_profiles').select('user_id, professional_type').in('user_id', userIdSet.slice(0, 500))
          : { data: [] };
        const userToType = new Map((userTypes ?? []).map((u: any) => [u.user_id, u.professional_type ?? 'other']));
        const typeOf = (uid: unknown) => (uid ? String(userToType.get(uid as string) ?? 'other') : 'other');
        const byType = new Map<string, { saves: number; quotes: number }>();
        const bump = (t: string, k: 'saves' | 'quotes') => {
          const e = byType.get(t) ?? { saves: 0, quotes: 0 };
          e[k]++;
          byType.set(t, e);
        };
        filteredMbItems.forEach((item: any) => bump(typeOf(mbIdToUser.get(item.moodboard_id)), 'saves'));
        filteredQItems.forEach((qi: any) => bump(typeOf(quoteUser(qi)), 'quotes'));
        const buyerArr = Array.from(byType.entries()).map(([type, v]) => ({ type, ...v })).sort((a, b) => b.saves - a.saves || b.quotes - a.quotes);
        setBuyerTypeData(buyerArr);
        const topSaver = buyerArr.find((b) => b.saves > 0);
        topBuyerType = topSaver ? formatProfType(topSaver.type) : '—';
      } catch (e) { console.error('Buyer type join failed:', e); }

      const channelPerProduct = new Map<string, { name: string; search: number; agent: number; threeD: number; manual: number; page: number }>();
      [...filteredMbItems, ...filteredQItems].forEach((item: any) => {
        const pid = String(item.products?.id ?? item.material_id ?? item.product_id ?? '');
        const name = String(item.products?.name ?? '').slice(0, 30);
        if (!pid || !name) return;
        const ch = String(item.added_from ?? 'manual');
        const entry = channelPerProduct.get(pid) ?? { name, search: 0, agent: 0, threeD: 0, manual: 0, page: 0 };
        if (ch === 'search') entry.search++;
        else if (ch === 'agent') entry.agent++;
        else if (ch === '3d_generation') entry.threeD++;
        else if (ch === 'product_page') entry.page++;
        else entry.manual++;
        channelPerProduct.set(pid, entry);
      });
      const discArr = Array.from(channelPerProduct.values())
        .map(d => ({ ...d, total: d.search + d.agent + d.threeD + d.manual + d.page }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 8)
        .map(({ total: _, ...rest }) => rest);
      setDiscoveryByProduct(discArr);

      coreTotals.current = { saves: (mbItems ?? []).length, quoted: (qItems ?? []).length };
      setKpis({
        topCategoryKey: topCategory?.[0] ?? null,
        topCategorySaves: topCategory?.[1] ?? 0,
        totalCategorySaves: filteredMbItems.length,
        topBuyerType,
      });
    } catch (err) {
      console.error('MarketTrendsTab load error:', err);
    }
  };

  const loadDemandPane = async () => {
    // ── Market Direction: WoW growth ─────────────────────
    try {
      const cut4w = weeksAgo(4);
      const cut8w = weeksAgo(8);
      const [{ data: recentMb }, { data: priorMb }, { data: recentGen }, { data: priorGen }, { data: recentProf }, { data: priorProf }] = await Promise.all([
        supabase.from('moodboard_items').select('material_id, products(name)').gte('added_at', cut4w.toISOString()).limit(2000),
        supabase.from('moodboard_items').select('material_id, products(name)').gte('added_at', cut8w.toISOString()).lt('added_at', cut4w.toISOString()).limit(2000),
        supabase.from('generation_3d').select('room_type').gte('created_at', cut4w.toISOString()).eq('generation_status', 'completed').limit(500),
        supabase.from('generation_3d').select('room_type').gte('created_at', cut8w.toISOString()).lt('created_at', cut4w.toISOString()).eq('generation_status', 'completed').limit(500),
        supabase.from('user_profiles').select('professional_type').gte('created_at', cut4w.toISOString()).limit(500),
        supabase.from('user_profiles').select('professional_type').gte('created_at', cut8w.toISOString()).lt('created_at', cut4w.toISOString()).limit(500),
      ]);
      // Material growth
      const rMat = new Map<string, { name: string; count: number }>();
      (recentMb ?? []).forEach((i: any) => { const id = String(i.material_id); const n = String((i.products as any)?.name ?? '').slice(0, 35); if (n) rMat.set(id, { name: n, count: (rMat.get(id)?.count ?? 0) + 1 }); });
      const pMat = new Map<string, number>();
      (priorMb ?? []).forEach((i: any) => { const id = String(i.material_id); pMat.set(id, (pMat.get(id) ?? 0) + 1); });
      const growthArr = Array.from(rMat.entries())
        .map(([id, { name, count: tw }]) => { const pw = pMat.get(id) ?? 0; const g = pw > 0 ? Math.round(((tw - pw) / pw) * 100) : 100; return { name, thisWeek: tw, priorWeek: pw, growthPct: g, lifecycle: getLifecycle(null, null, tw, g) }; })
        .sort((a, b) => b.growthPct - a.growthPct).slice(0, 12);
      setMaterialGrowthRates(growthArr);
      const rRoom = new Map<string, number>(); (recentGen ?? []).forEach((g: any) => { const r = String(g.room_type ?? 'other'); rRoom.set(r, (rRoom.get(r) ?? 0) + 1); });
      const pRoom = new Map<string, number>(); (priorGen ?? []).forEach((g: any) => { const r = String(g.room_type ?? 'other'); pRoom.set(r, (pRoom.get(r) ?? 0) + 1); });
      const roomArr = Array.from(rRoom.entries()).map(([rt, tw]) => { const pw = pRoom.get(rt) ?? 0; const g = pw > 0 ? Math.round(((tw - pw) / pw) * 100) : 100; return { roomType: rt.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), thisWeek: tw, priorWeek: pw, growthPct: g }; }).sort((a, b) => b.growthPct - a.growthPct);
      setRoomTypeTrends(roomArr);
      const rSeg = new Map<string, number>(); (recentProf ?? []).forEach((p: any) => { const t = String(p.professional_type ?? 'other'); rSeg.set(t, (rSeg.get(t) ?? 0) + 1); });
      const pSeg = new Map<string, number>(); (priorProf ?? []).forEach((p: any) => { const t = String(p.professional_type ?? 'other'); pSeg.set(t, (pSeg.get(t) ?? 0) + 1); });
      const segArr = Array.from(rSeg.entries()).map(([type, tw]) => { const pw = pSeg.get(type) ?? 0; const g = pw > 0 ? Math.round(((tw - pw) / pw) * 100) : 100; return { type, thisWeek: tw, priorWeek: pw, growthPct: g }; }).sort((a, b) => b.growthPct - a.growthPct);
      setSegmentGrowth(segArr);
    } catch (e) { console.error('Market direction load failed:', e); }

    // ── Seasonal trend: moodboard saves by month (24 months)
    try {
      const twoYearsAgo = new Date(); twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
      const { data: monthData } = await supabase
        // moodboard_items timestamps on `added_at`, not `created_at` — both the projection AND
        // the range filter, which is why this returned nothing and the seasonality chart was
        // permanently empty. Aliased back to `created_at` so buildMonthlyTrend's contract holds.
        .from('moodboard_items').select('created_at:added_at')
        .gte('added_at', twoYearsAgo.toISOString()).limit(5000);
      setMonthlyTrend(buildMonthlyTrend(monthData ?? []));
    } catch (e) { console.error('Seasonal load failed:', e); }
  };

  const loadDiscoveryPane = async () => {
    // Zero-result demand signals
    try {
      const { data: unmatchedData } = await supabase
        .from('unmatched_term_frequency')
        .select('term, frequency_count, last_seen_at')
        .order('frequency_count', { ascending: false })
        .limit(15);
      setZeroResultDemands((unmatchedData ?? []).map((d: any) => ({
        term: String(d.term ?? '').slice(0, 50),
        count: d.frequency_count ?? 0,
        lastSeen: d.last_seen_at ? formatDate(d.last_seen_at) : '—',
      })));
    } catch (e) { console.error('Zero-result data load failed:', e); }
  };

  const loadBuyersPane = async () => {
    const ago = weeksAgo(timeRange);
    try {
      const { data, error } = await supabase.rpc('get_market_save_to_quote', {
        p_since: ago.toISOString(),
        p_category: selectedCategory === 'all' ? null : selectedCategory,
      });
      if (error) throw error;
      const r = (data ?? {}) as { saved_pairs?: number; quoted_pairs?: number; median_days?: number | null; conversion_pct?: number | null };
      setLifecycle({
        savedPairs: Number(r.saved_pairs ?? 0),
        quotedPairs: Number(r.quoted_pairs ?? 0),
        medianDays: r.median_days == null ? null : Number(r.median_days),
        conversionPct: r.conversion_pct == null ? null : Number(r.conversion_pct),
      });
    } catch (e) {
      setLifecycle('error');
      console.error('Save-to-quote lifecycle load failed:', e);
    }
    try {
      const [{ data: miData }, { data: funnelQuotes }] = await Promise.all([
        supabase.from('user_material_interactions').select('interaction_type').gte('created_at', ago.toISOString()).limit(5000),
        supabase.from('quotes').select('status').gte('created_at', ago.toISOString()).limit(1000),
      ]);
      const viewCount = (miData ?? []).filter((r: any) => r.interaction_type === 'view').length;
      const funnelSaves = coreTotals.current.saves;
      const funnelQuoted = coreTotals.current.quoted;
      const funnelAccepted = (funnelQuotes ?? []).filter((q: any) => q.status === 'accepted').length;
      const funnelTop = Math.max(viewCount, funnelSaves, 1);
      const pct = (n: number) => `${Math.round((n / funnelTop) * 100)}%`;
      const funnelArr = [
        ...(viewCount > 0 ? [{ stage: 'Material Views', count: viewCount, rate: '100%', color: 'bg-violet-500' }] : []),
        { stage: 'Moodboard Saves', count: funnelSaves, rate: viewCount > 0 ? pct(funnelSaves) : '—', color: 'bg-blue-500' },
        { stage: 'Quoted Lines', count: funnelQuoted, rate: viewCount > 0 ? pct(funnelQuoted) : '—', color: 'bg-cyan-500' },
        { stage: 'Quotes Accepted', count: funnelAccepted, rate: viewCount > 0 ? pct(funnelAccepted) : '—', color: 'bg-green-500' },
      ];
      setEngagementFunnel(funnelArr.filter(f => f.count > 0));
    } catch (e) { console.error('Engagement funnel load failed:', e); }
  };

  const loadActivityPane = async () => {
    const ago = weeksAgo(timeRange);
    try {
      const { data: vrData } = await supabase
        .from('generation_3d')
        .select('room_type')
        .eq('generation_status', 'completed')
        .gte('created_at', ago.toISOString())
        .limit(500);
      const roomTypes = new Map<string, number>();
      (vrData ?? []).forEach((g: any) => { if (g.room_type) roomTypes.set(String(g.room_type), (roomTypes.get(String(g.room_type)) ?? 0) + 1); });
      const topRoom = Array.from(roomTypes.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      setVrKpis({ totalGenerations: (vrData ?? []).length, topRoomType: topRoom ? prettifyKey(topRoom) : '—' });
    } catch (e) { console.error('3D generation load failed:', e); }

    // Quote basket analysis (co-quoted products)
    try {
      const { data: basketItems } = await supabase
        .from('quote_items')
        .select('quote_id, products(name)')
        .gte('added_at', ago.toISOString())
        .limit(1000);
      {
        const quoteMap = new Map<string, string[]>();
        (basketItems ?? []).forEach((qi: any) => {
          const name = String((qi.products as any)?.name ?? '').slice(0, 40);
          if (!name) return;
          const existing = quoteMap.get(qi.quote_id) ?? [];
          existing.push(name);
          quoteMap.set(qi.quote_id, existing);
        });
        const pairCount = new Map<string, number>();
        quoteMap.forEach((names) => {
          for (let i = 0; i < names.length; i++) {
            for (let j = i + 1; j < names.length; j++) {
              const key = [names[i], names[j]].sort().join(' || ');
              pairCount.set(key, (pairCount.get(key) ?? 0) + 1);
            }
          }
        });
        const pairs = Array.from(pairCount.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([key, count]) => {
            const [p1, p2] = key.split(' || ');
            return { product1: p1 ?? '', product2: p2 ?? '', count };
          });
        setQuoteBasketsData(pairs);
      }
    } catch (e) { console.error('Basket analysis failed:', e); }
  };

  // ── JSX ────────────────────────────────────────────────────
  return (
    <div className="space-y-5">
      {/* ── Filter bar ── */}
      <div className="flex items-center gap-2 flex-wrap">
        <Select value={selectedCategory} onValueChange={setSelectedCategory}>
          <SelectTrigger className="h-8 w-[175px] text-xs border-border/60">
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">All Categories</SelectItem>
            {platformCategories.map((cat) => (
              <SelectItem key={cat.key} value={cat.key} className="text-xs">{cat.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={String(timeRange)} onValueChange={(v) => setTimeRange(Number(v))}>
          <SelectTrigger className="h-8 w-[90px] text-xs border-border/60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="4" className="text-xs">4W</SelectItem>
            <SelectItem value="8" className="text-xs">8W</SelectItem>
            <SelectItem value="12" className="text-xs">12W</SelectItem>
            <SelectItem value="24" className="text-xs">6M</SelectItem>
          </SelectContent>
        </Select>
        <button
          onClick={handleExport}
          disabled={materialGrowthRates.length === 0}
          className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-border/60 rounded-lg px-3 py-1.5 hover:bg-accent/50 transition-colors disabled:opacity-40 disabled:pointer-events-none"
          title="Download trend data as CSV"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* ── KPIs ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <KpiCard
          label="Most Saved Category"
          help="The product category (from each product's material category) saved to moodboards most often in the selected time range, across all categories — the category filter does not apply. Reads at most the latest 1,000 saves."
          value={kpis.topCategoryKey ? (platformCategories.find((c) => c.key === kpis.topCategoryKey)?.label ?? prettifyKey(kpis.topCategoryKey)) : '—'}
          sub={kpis.topCategoryKey ? `${kpis.topCategorySaves} saves` : 'No moodboard saves in this period'}
          icon={Star}
          color="text-amber-800 dark:text-amber-400"
        />
        <KpiCard label="Total Category Saves" help="Products added to moodboards platform-wide in the selected time range, limited to the chosen category. Reads at most the latest 1,000 saves." value={kpis.totalCategorySaves} icon={Eye} color="text-cyan-600" />
        <KpiCard
          label="Top Buyer Type"
          help="The professional type (from user profiles) whose members saved the most products to moodboards in the selected time range."
          value={kpis.topBuyerType}
          sub={kpis.topBuyerType === '—' ? 'No moodboard saves in this period' : undefined}
          icon={Users}
          color="text-green-800 dark:text-green-400"
        />
      </div>


      {/* ── Sub-areas ──
          Thirteen sections in one scroll: the ones below the fold went unread, and no link could
          address them. Same split the CRM company's Market tab got. `?tab=` so the App Launcher can
          deep-link a sub-area and a reader can send a URL that lands where they mean.
          NOTE: every query still runs on arrival — these tabs divide the READING, not the loading. */}
      <Tabs value={tab} onValueChange={setTab} className="space-y-5">
        <TabsList className="section-rail flex h-auto w-full flex-row flex-wrap gap-1 bg-transparent p-0">
          {MARKET_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="gap-2">
              <t.icon className="h-4 w-4 shrink-0" />
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="demand" className="space-y-5 mt-0">
      {/* ──── Where the Market is Going ──────────────────────── */}
      {materialGrowthRates.length > 0 && (
        <>
          <SectionHeader
            title="Where the Market Is Going"
            desc="Week-over-week momentum signals — emerging materials, shifting design contexts, and growing buyer segments"
            icon={TrendingUp}
          />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">

            {/* Material growth rates */}
            <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6 lg:col-span-1">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><TrendingUp className="h-4 w-4" /> Rising & Declining Materials</h3>
                <p className="text-xs text-muted-foreground">Save velocity change — this 4 weeks vs prior 4 weeks</p>
              </div>
              <div className="overflow-hidden -mx-6 -mb-6 mt-2">
                <div className="divide-y divide-border/30">
                  {materialGrowthRates.slice(0, 8).map((row, i) => (
                    <div key={i} className="flex items-center justify-between px-4 py-2.5 hover:bg-muted/30 transition-colors">
                      <div className="min-w-0 flex-1 mr-3">
                        <div className="text-xs font-medium truncate">{row.name}</div>
                        <LifecycleBadge stage={row.lifecycle} />
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-sm font-bold tabular-nums ${row.growthPct > 0 ? 'text-green-800 dark:text-green-400' : row.growthPct < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>
                          {row.growthPct > 0 ? '+' : ''}{row.growthPct}%
                        </div>
                        <div className="text-[11px] text-muted-foreground">{row.thisWeek} saves</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Room type trends */}
            <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Eye className="h-4 w-4" /> 3D Room Type Trends</h3>
                <p className="text-xs text-muted-foreground">Which spaces buyers are designing most actively</p>
              </div>
              <div className="overflow-hidden -mx-6 -mb-6 mt-2">
                <div className="divide-y divide-border/30">
                  {roomTypeTrends.slice(0, 6).map((row, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors">
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium">{row.roomType}</div>
                        <div className="mt-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
                          <div
                            className={`h-1.5 rounded-full transition-all ${row.growthPct >= 0 ? 'bg-primary/70' : 'bg-muted-foreground/40'}`}
                            style={{ width: `${Math.min(100, Math.abs(row.growthPct))}%` }}
                          />
                        </div>
                      </div>
                      <div className={`text-sm font-bold tabular-nums shrink-0 ${row.growthPct > 0 ? 'text-green-800 dark:text-green-400' : row.growthPct < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>
                        {row.growthPct > 0 ? '+' : ''}{row.growthPct}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Buyer segment growth */}
            <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Users className="h-4 w-4" /> Buyer Segment Growth</h3>
                <p className="text-xs text-muted-foreground">New registrations by professional type — which buyers are arriving fastest</p>
              </div>
              <div className="overflow-hidden -mx-6 -mb-6 mt-2">
                <div className="divide-y divide-border/30">
                  {segmentGrowth.slice(0, 6).map((row, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/30 transition-colors">
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium">{formatProfType(row.type)}</div>
                        <div className="text-[11px] text-muted-foreground">{row.thisWeek} new this period</div>
                      </div>
                      <div className={`text-sm font-bold tabular-nums shrink-0 ${row.growthPct > 0 ? 'text-green-800 dark:text-green-400' : row.growthPct === 0 ? 'text-muted-foreground' : 'text-red-700 dark:text-red-400'}`}>
                        {row.growthPct > 0 ? '+' : ''}{row.growthPct}%
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ──── Demand Intelligence ──────────────────────────── */}
      <SectionHeader
        title={'Demand Intelligence'}
        desc={'What materials and attributes buyers are actively seeking across the platform'}
        icon={TrendingUp}
      />

      {/* Trending Material Attributes */}
      <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
        <div className="mb-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><TrendingUp className="h-4 w-4" /> Trending Material Attributes</h3>
              <p className="text-xs text-muted-foreground mt-1">
                {attrSource
                  ? `Showing: ${metadataFieldLabels.get(attrSource) ?? prettifyKey(attrSource)}${selectedCategory !== 'all' ? ` · ${platformCategories.find(c => c.key === selectedCategory)?.label ?? selectedCategory}` : ''}`
                  : 'Select an attribute below to explore trends'}
              </p>
            </div>
            {attrSourceKeys.length > 0 && (
              <Select value={attrSource} onValueChange={setAttrSource}>
                <SelectTrigger className="w-[200px] h-8 text-xs border-border/60"><SelectValue placeholder="Select attribute…" /></SelectTrigger>
                <SelectContent>
                  {attrSourceKeys.map((k) => (
                    <SelectItem key={k} value={k} className="text-xs">
                      {metadataFieldLabels.get(k) ?? prettifyKey(k)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>
        <div>
          {!attrSource || displayedAttributes.length === 0 ? (
            <EmptyState message={attrSourceKeys.length === 0 ? 'No attribute data recorded yet — attributes appear once products are saved to moodboards' : `No products with "${metadataFieldLabels.get(attrSource) ?? prettifyKey(attrSource)}" attribute found`} />
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={displayedAttributes} layout="vertical" margin={CHART_MARGINS.barH}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border)/0.4)" />
                <XAxis type="number" tick={{ fontSize: 10, fontFamily: 'monospace' }} allowDecimals={false} />
                <YAxis type="category" dataKey="attribute" width={150} tick={{ fontSize: 10, fontFamily: 'monospace' }} />
                <Tooltip
                  contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 11, fontFamily: 'monospace' }}
                  formatter={(v: any) => [v, 'frequency']}
                />
                <Bar dataKey="count" name="Count" fill={COLORS[6]} radius={[0, 4, 4, 0]}>
                  {displayedAttributes.map((_, i) => (
                    <Cell key={i} fill={COLORS[i % COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* ──── Demand Forecast ──────────────────────────────── */}
      {materialGrowthRates.length > 0 && (
        <>
          <SectionHeader
            title="4-Week Demand Forecast"
            desc="Projected save velocity based on current growth rate — clipped at ±40%/week to avoid outlier distortion"
            icon={TrendingUp}
          />
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[11px] font-semibold text-muted-foreground [&_th]:border-b [&_th]:border-hairline">
                    <th className="text-left py-2 pr-4 whitespace-nowrap">Material</th>
                    <th className="text-right py-2 px-3 whitespace-nowrap">Now</th>
                    <th className="text-right py-2 px-3 whitespace-nowrap">W+1</th>
                    <th className="hidden sm:table-cell text-right py-2 px-3 whitespace-nowrap">W+2</th>
                    <th className="hidden sm:table-cell text-right py-2 px-3 whitespace-nowrap">W+3</th>
                    <th className="text-right py-2 px-3 whitespace-nowrap">W+4</th>
                    <th className="text-right py-2 pl-3 whitespace-nowrap">Trend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {materialGrowthRates.slice(0, 10).map((row, i) => {
                    const fc = forecastWeeks(row.thisWeek, row.growthPct, 4);
                    const up = row.growthPct > 5;
                    const down = row.growthPct < -5;
                    return (
                      <tr key={i} className="hover:bg-surface-hover transition-colors">
                        <td className="py-2.5 pr-4 font-medium"><div className="truncate max-w-[10rem]" title={row.name}>{row.name}</div></td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">{row.thisWeek}</td>
                        {fc.map((v, j) => (
                          <td key={j} className={`${j === 1 || j === 2 ? 'hidden sm:table-cell ' : ''}py-2.5 px-3 text-right tabular-nums font-semibold ${up ? 'text-green-800 dark:text-green-400' : down ? 'text-red-700 dark:text-red-400' : 'text-foreground'}`}>{v}</td>
                        ))}
                        <td className="py-2.5 pl-3 text-right">
                          {up   ? <ChevronUp   className="h-4 w-4 text-green-800 dark:text-green-400 ml-auto" />
                          : down ? <ChevronDown className="h-4 w-4 text-red-700 dark:text-red-400 ml-auto" />
                          :        <Minus       className="h-4 w-4 text-muted-foreground ml-auto" />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted-foreground mt-4 italic">
              Forecast uses linear compound growth. Assumes market conditions remain stable. Treat as directional guidance only.
            </p>
          </div>
        </>
      )}

      {/* ──── Seasonal Patterns ───────────────────────────── */}
      {monthlyTrend.some((m) => m.thisYear > 0 || m.lastYear > 0) && (
        <>
          <SectionHeader
            title="Seasonal Patterns"
            desc="Monthly moodboard save volume — current year vs prior year. Reveals demand cycles and seasonal peaks."
            icon={Calendar}
          />
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="flex items-center gap-4 mb-4">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-primary/70" />
                {new Date().getFullYear()}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-muted-foreground/30" />
                {new Date().getFullYear() - 1}
              </div>
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={monthlyTrend} barGap={2}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.4} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} width={30} />
                <Tooltip
                  contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid hsl(var(--border))' }}
                  formatter={(v: number, name: string) => [v, name === 'thisYear' ? String(new Date().getFullYear()) : String(new Date().getFullYear() - 1)]}
                />
                <Bar dataKey="lastYear" fill="hsl(var(--muted-foreground) / 0.25)" radius={[3,3,0,0]} />
                <Bar dataKey="thisYear"  fill="hsl(var(--primary) / 0.75)"          radius={[3,3,0,0]} />
              </BarChart>
            </ResponsiveContainer>
            {(() => {
              const peak = [...monthlyTrend].sort((a, b) => b.thisYear - a.thisYear)[0];
              const slow = [...monthlyTrend].filter((m) => m.thisYear > 0).sort((a, b) => a.thisYear - b.thisYear)[0];
              if (!peak || peak.thisYear === 0) return null;
              return (
                <div className="mt-4 flex gap-4 text-xs text-muted-foreground">
                  <span>Peak month: <span className="font-semibold text-foreground">{peak.label}</span> ({peak.thisYear} saves)</span>
                  {slow && <span>Slowest: <span className="font-semibold text-foreground">{slow.label}</span> ({slow.thisYear} saves)</span>}
                </div>
              );
            })()}
          </div>
        </>
      )}
        </TabsContent>
        <TabsContent value="discovery" className="space-y-5 mt-0">
      {/* ── Discovery Channel per Product ── */}
      {discoveryByProduct.length > 0 && (
        <>
          <SectionHeader
            title="How Materials Are Discovered"
            desc={'How buyers are discovering top materials — search-led vs AI-led vs 3D scene exploration'}
            icon={Search}
          />
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Search className="h-4 w-4" /> Discovery Source Breakdown — Top Products</h3>
              <p className="text-xs text-muted-foreground">Each row shows what % of saves + quote interactions came from each channel</p>
            </div>
            <div className="overflow-hidden -mx-6 -mb-6 mt-2">
              <div className="overflow-auto max-h-[360px]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="text-left px-4 py-2.5 whitespace-nowrap">Product</th>
                      <th className="text-right px-2 py-2.5 whitespace-nowrap text-blue-700 dark:text-blue-400">Search</th>
                      <th className="text-right px-2 py-2.5 whitespace-nowrap text-violet-700 dark:text-violet-400">AI Agent</th>
                      <th className="text-right px-2 py-2.5 whitespace-nowrap text-amber-800 dark:text-amber-400">3D Scene</th>
                      <th className="hidden md:table-cell text-right px-2 py-2.5 whitespace-nowrap text-muted-foreground">Manual</th>
                      <th className="hidden md:table-cell text-right px-4 py-2.5 whitespace-nowrap text-muted-foreground">Page</th>
                    </tr>
                  </thead>
                  <tbody>
                    {discoveryByProduct.map((row, i) => {
                      const total = row.search + row.agent + row.threeD + row.manual + row.page || 1;
                      const dom = Math.max(row.search, row.agent, row.threeD);
                      const domLabel = dom === row.search ? 'Search' : dom === row.agent ? 'AI Agent' : '3D Scene';
                      const domColor = dom === row.search ? 'text-blue-700 dark:text-blue-400' : dom === row.agent ? 'text-violet-700 dark:text-violet-400' : 'text-amber-800 dark:text-amber-400';
                      return (
                        <tr key={i} className="border-b border-hairline last:border-0 hover:bg-surface-hover transition-colors">
                          <td className="px-4 py-2.5">
                            <div className="font-medium break-words">{row.name}</div>
                            <div className={`text-[11px] ${domColor}`}>dominant: {domLabel}</div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{row.search > 0 ? `${Math.round((row.search / total) * 100)}%` : '—'}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{row.agent > 0 ? `${Math.round((row.agent / total) * 100)}%` : '—'}</td>
                          <td className="px-2 py-2.5 text-right tabular-nums">{row.threeD > 0 ? `${Math.round((row.threeD / total) * 100)}%` : '—'}</td>
                          <td className="hidden md:table-cell px-2 py-2.5 text-right tabular-nums text-muted-foreground">{row.manual > 0 ? `${Math.round((row.manual / total) * 100)}%` : '—'}</td>
                          <td className="hidden md:table-cell px-4 py-2.5 text-right tabular-nums text-muted-foreground">{row.page > 0 ? `${Math.round((row.page / total) * 100)}%` : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ──── Catalog Opportunity Intelligence ──── */}
      {zeroResultDemands.length > 0 && (
        <>
          <SectionHeader
            title="Catalog Opportunity Intelligence"
            desc="Buyers searched for these materials and found nothing on the platform — each one is an uncontested market gap"
            icon={Search}
          />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
              <p className="text-xs text-muted-foreground mb-1">Total Unmet Demands</p>
              <p className="text-2xl font-bold text-amber-800 dark:text-amber-400">{zeroResultDemands.length}</p>
              <p className="text-xs text-muted-foreground mt-1">active gaps with no current supply</p>
            </div>
            <div className="rounded-xl border border-border/50 bg-card px-4 py-3">
              <p className="text-xs text-muted-foreground mb-1">Highest Demand Gap</p>
              <p className="text-sm font-semibold truncate">{zeroResultDemands[0]?.term ?? '—'}</p>
              <p className="text-xs text-muted-foreground mt-1">{zeroResultDemands[0]?.count ?? 0} searches, zero results</p>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3">
              <p className="text-xs text-muted-foreground mb-1">Opportunity Signal</p>
              <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-400">First-mover advantage</p>
              <p className="text-xs text-muted-foreground mt-1">No supplier currently serves these searches</p>
            </div>
          </div>
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Search className="h-4 w-4" /> What Buyers Want but Cannot Find</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {'Platform-wide gaps — first supplier to list wins all organic demand for these terms'}
              </p>
            </div>
            <div className="overflow-hidden -mx-6 -mb-6 mt-2">
              <div className="overflow-auto max-h-[320px]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="text-left px-4 py-2.5 whitespace-nowrap">#</th>
                      <th className="text-left px-3 py-2.5 whitespace-nowrap">Buyer Search Term</th>
                      <th className="text-right px-3 py-2.5 whitespace-nowrap">Searches</th>
                      <th className="text-left px-3 py-2.5 whitespace-nowrap">Urgency</th>
                      <th className="hidden sm:table-cell text-right px-4 py-2.5 whitespace-nowrap">Last Seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {zeroResultDemands.map((row, i) => {
                      const maxCount = zeroResultDemands[0]?.count || 1;
                      const urgency = row.count > maxCount * 0.6 ? 'high' : row.count > maxCount * 0.3 ? 'medium' : 'low';
                      return (
                        <tr key={i} className="border-b border-hairline last:border-0 hover:bg-surface-hover transition-colors">
                          <td className="px-4 py-2.5 text-muted-foreground">{i + 1}</td>
                          <td className="px-3 py-2.5">
                            <span className="font-medium break-words">{row.term}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-amber-800 dark:text-amber-400">{row.count}</td>
                          <td className="px-3 py-2.5">
                            {urgency === 'high'
                              ? <Badge variant="error">High</Badge>
                              : urgency === 'medium'
                              ? <Badge variant="warning">Medium</Badge>
                              : <Badge variant="neutral">Low</Badge>}
                          </td>
                          <td className="hidden sm:table-cell px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">{row.lastSeen}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

        </TabsContent>
        <TabsContent value="buyers" className="space-y-5 mt-0">
      {/* ──── Buyer Profile Intelligence ──── */}
      <SectionHeader
        title="Buyer Profile Intelligence"
        desc={'Who is actively saving and quoting materials across the platform'}
        icon={Users}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Users className="h-4 w-4" /> Platform Activity by Professional Type</h3>
          </div>
          <div>
            {buyerTypeData.length === 0 ? <EmptyState /> : (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart
                  data={buyerTypeData.map((b) => ({ ...b, typeLabel: formatProfType(b.type) }))}
                  layout="vertical"
                  margin={CHART_MARGINS.barH}
                >
                  <CartesianGrid {...GRID_PROPS} />
                  <XAxis type="number" tick={{ fontSize: 11 }} allowDecimals={false} />
                  <YAxis type="category" dataKey="typeLabel" width={130} tick={{ fontSize: 11 }} />
                  <Tooltip /><Legend />
                  <Bar dataKey="saves" name="Moodboard Saves" fill={COLORS[0]} radius={[0, 4, 4, 0]} />
                  <Bar dataKey="quotes" name="Quote Inclusions" fill={COLORS[1]} radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Users className="h-4 w-4" /> Platform Buyer Segment Breakdown</h3>
          </div>
          <div>
            {buyerTypeData.length === 0 ? <EmptyState /> : (
              <div className="overflow-auto max-h-[280px]">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="text-left py-2.5 pr-3 whitespace-nowrap">Buyer Type</th>
                      <th className="text-right py-2.5 pr-3 whitespace-nowrap">Saves</th>
                      <th className="text-right py-2.5 whitespace-nowrap">Quote Lines</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buyerTypeData.map((row, i) => (
                      <tr key={i} className="border-b border-hairline last:border-0 hover:bg-surface-hover transition-colors text-xs">
                        <td className="py-2 pr-3 font-medium">{formatProfType(row.type)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{row.saves}</td>
                        <td className="py-2 text-right tabular-nums text-primary">{row.quotes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>


      <SectionHeader
        title="Buyer Intent Lifecycle"
        desc="How long buyers take to move from saving to quoting — critical for timing your follow-up strategy"
        icon={Activity}
      />
      <div className="grid grid-cols-2 gap-3">
        <KpiCard
          label="Median Days: Save → Quote"
          help="Median days between a user's first moodboard save of a product in the selected time range and the first time the same user's quote includes that product. Only saves that were later quoted are measured."
          value={lifecycle && lifecycle !== 'error' && lifecycle.medianDays != null ? `${lifecycle.medianDays}d` : '—'}
          sub={!lifecycle ? 'Loading…' : lifecycle === 'error' ? 'Could not load' : lifecycle.savedPairs === 0 ? 'No moodboard saves in this period' : lifecycle.quotedPairs === 0 ? 'No saved product has been quoted yet' : `Across ${lifecycle.quotedPairs} saved-then-quoted products`}
          icon={TrendingUp}
          color="text-cyan-600"
        />
        <KpiCard
          label="Save-To-Quote Conversion"
          help="Of the products each user saved to a moodboard in the selected time range, the share the same user later added to a quote. Respects the category filter."
          value={lifecycle && lifecycle !== 'error' && lifecycle.conversionPct != null ? `${lifecycle.conversionPct}%` : '—'}
          sub={!lifecycle ? 'Loading…' : lifecycle === 'error' ? 'Could not load' : lifecycle.savedPairs === 0 ? 'No moodboard saves in this period' : `${lifecycle.quotedPairs} of ${lifecycle.savedPairs} saved products quoted`}
          icon={Award}
          color="text-green-800 dark:text-green-400"
        />
      </div>

      {/* ── Engagement Funnel ── */}
      {engagementFunnel.length > 0 && (
        <>
          <SectionHeader
            title="Buyer Engagement Funnel"
            desc={'Platform-wide buyer journey from material interest to confirmed purchase'}
            icon={TrendingUp}
          />
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><TrendingUp className="h-4 w-4" /> From Interest to Conversion</h3>
              <p className="text-xs text-muted-foreground">Each stage shows drop-off — where buyers disengage in the purchase journey</p>
            </div>
            <div>
              <div className="space-y-3">
                {engagementFunnel.map((stage, i) => {
                  const maxCount = engagementFunnel[0]?.count || 1;
                  const barWidth = Math.round((stage.count / maxCount) * 100);
                  return (
                    <div key={i} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">{stage.stage}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-muted-foreground tabular-nums">{formatNumber(stage.count)}</span>
                          <span className={`font-semibold px-1.5 py-0.5 rounded text-white text-[11px] ${stage.color}`}>{stage.rate}</span>
                        </div>
                      </div>
                      <div className="h-2 rounded-full bg-muted/40 overflow-hidden">
                        <div className={`h-2 rounded-full ${stage.color} opacity-80 transition-all`} style={{ width: `${barWidth}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}

        </TabsContent>
        <TabsContent value="activity" className="space-y-5 mt-0">
      {/* ──── Moodboard Activity ───────────────────────── */}
      <SectionHeader
        title="Moodboard Activity"
        desc={`Most saved products to design boards${selectedCategory !== 'all' ? ` in ${platformCategories.find(c => c.key === selectedCategory)?.label ?? selectedCategory}` : ' across all categories'}`}
        icon={Layers}
      />

      <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
            <Layers className="h-4 w-4" />
            {'Top Products Saved to Moodboards'}
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">Products buyers include most often in design boards — strong intent signal</p>
        </div>
        <div className="overflow-hidden -mx-6 -mb-6 mt-2">
          {topMoodboardItems.length === 0 ? <div className="px-4 pb-4"><EmptyState message="No moodboard saves recorded in this period" /></div> : (
            <div className="overflow-auto max-h-[360px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                  <tr className="text-[11px] font-semibold text-muted-foreground">
                    <th className="text-left px-4 py-2.5 whitespace-nowrap">#</th>
                    <th className="text-left px-3 py-2.5 whitespace-nowrap">Product</th>
                    <th className="hidden sm:table-cell text-left px-3 py-2.5 whitespace-nowrap">Category</th>
                    <th className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">Type</th>
                    <th className="text-right px-4 py-2.5 whitespace-nowrap">Board Saves</th>
                  </tr>
                </thead>
                <tbody>
                  {topMoodboardItems.map((row, i) => (
                    <tr key={i} className={'border-b border-hairline hover:bg-surface-hover transition-colors '}>
                      <td className="px-4 py-2 text-muted-foreground">{i + 1}</td>
                      <td className="px-3 py-2 font-medium">
                        <div className="flex items-center gap-1.5">
                          {row.name}
                        </div>
                      </td>
                      <td className="hidden sm:table-cell px-3 py-2 text-xs text-muted-foreground">{row.category}</td>
                      <td className="hidden md:table-cell px-3 py-2">
                        {row.materialType && (
                          <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                            {row.materialType.replace(/_/g, ' ')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums font-bold text-violet-700 dark:text-violet-400">{row.boardCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ──── Quote Purchase Flow ───────────────────────── */}
      <SectionHeader
        title="Quote Purchase Flow"
        desc={`Most quoted products${selectedCategory !== 'all' ? ` in ${platformCategories.find(c => c.key === selectedCategory)?.label ?? selectedCategory}` : ''} — the real purchase intent signal`}
        icon={Target}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
              <Target className="h-4 w-4" />
              {'Top Products in Buyer Quotes'}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">Direct purchase intent — products requested in quotes</p>
          </div>
          <div className="overflow-hidden -mx-6 -mb-6 mt-2">
            {topQuotedItems.length === 0 ? <div className="px-4 pb-4"><EmptyState message="No quotes recorded in this period" /></div> : (
              <div className="overflow-auto max-h-[320px]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="text-left px-4 py-2.5 whitespace-nowrap">#</th>
                      <th className="text-left px-3 py-2.5 whitespace-nowrap">Product</th>
                      <th className="hidden sm:table-cell text-left px-3 py-2.5 whitespace-nowrap">Category</th>
                      <th className="hidden md:table-cell text-left px-3 py-2.5 whitespace-nowrap">Type</th>
                      <th className="text-right px-4 py-2.5 whitespace-nowrap">Quotes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topQuotedItems.map((row, i) => (
                      <tr key={i} className={'border-b border-hairline hover:bg-surface-hover transition-colors '}>
                        <td className="px-4 py-2 text-muted-foreground">{i + 1}</td>
                        <td className="px-3 py-2 font-medium">
                          <div className="flex items-center gap-1.5">
                            {row.name}
                          </div>
                        </td>
                        <td className="hidden sm:table-cell px-3 py-2 text-xs text-muted-foreground">{row.category}</td>
                        <td className="hidden md:table-cell px-3 py-2">
                          {row.materialType && (
                            <span className="text-[10px] font-medium text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                              {row.materialType.replace(/_/g, ' ')}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums font-bold text-primary">{row.quoteCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-primary flex items-center gap-2"><Search className="h-4 w-4" /> How Buyers Found Quoted Products</h3>
            <p className="text-xs text-muted-foreground mt-1">Attribution — which touchpoint led to the quote request</p>
          </div>
          <div>
            {discoveryChannels.length === 0 ? <EmptyState message="No quote source data available" /> : (
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie data={discoveryChannels} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={95} paddingAngle={3}>
                    {discoveryChannels.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip />
                  <Legend layout="vertical" align="right" verticalAlign="middle" iconSize={10} formatter={(v) => <span style={{ fontSize: 11 }}>{v}</span>} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {vrKpis.totalGenerations > 0 && (
        <>
          <SectionHeader
            title="3D Scene Usage"
            desc="Completed AI-generated 3D room scenes and the spaces buyers design most"
            icon={Layers}
          />
          <div className="grid grid-cols-2 gap-3 mb-4">
            <KpiCard label="Completed 3D Generations" help="Completed 3D generations created in the selected time range, platform-wide. Reads at most 500. The category filter does not apply — a generation does not record which products it used." value={vrKpis.totalGenerations} icon={Activity} color="text-violet-600" />
            <KpiCard label="Top Room Type" help="The room type that appears most often among completed 3D generations in the selected time range; generations with no room type are not counted." value={vrKpis.topRoomType} sub={vrKpis.topRoomType === '—' ? 'No generation recorded a room type' : undefined} icon={Globe} color="text-amber-800 dark:text-amber-400" />
          </div>
        </>
      )}

      {/* ──── Quote Basket Intelligence ──── */}
      {quoteBasketsData.length > 0 && (
        <>
          <SectionHeader
            title="Quote Basket Intelligence"
            desc={'Products most frequently co-quoted together — reveals buyer project composition'}
            icon={Award}
          />
          <div className="dashboard-card rounded-2xl border-0 shadow-sm p-6">
            <div className="mb-4">
              <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                <Award className="h-4 w-4" />
                {'Most Co-Quoted Product Pairs'}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">When buyers build quotes, they include these products together — understand project composition</p>
            </div>
            <div className="overflow-hidden -mx-6 -mb-6 mt-2">
              <div className="overflow-auto max-h-[280px]">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-sunken [&_th]:border-b [&_th]:border-hairline">
                    <tr className="text-[11px] font-semibold text-muted-foreground">
                      <th className="text-left px-4 py-2.5 whitespace-nowrap">#</th>
                      <th className="text-left px-3 py-2.5 whitespace-nowrap">Product A</th>
                      <th className="text-left px-3 py-2.5 whitespace-nowrap">Product B</th>
                      <th className="text-right px-4 py-2.5 whitespace-nowrap">Times Together</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quoteBasketsData.map((row, i) => (
                      <tr key={i} className="border-b border-hairline last:border-0 hover:bg-surface-hover transition-colors">
                        <td className="px-4 py-2 text-muted-foreground">{i + 1}</td>
                        <td className="px-3 py-2 font-medium">{row.product1}</td>
                        <td className="px-3 py-2 text-muted-foreground">{row.product2}</td>
                        <td className="px-4 py-2 text-right tabular-nums font-semibold text-primary">{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

        </TabsContent>
      </Tabs>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// Main Page
// ─────────────────────────────────────────────────────────────
