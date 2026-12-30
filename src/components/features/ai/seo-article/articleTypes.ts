import type { CitableSourcesLedger } from '@/components/features/ai/ArticleSourcesPanel';

export type AddResult = 'inserted' | 'exists' | 'failed';

export interface SEOArticle {
  id: string;
  title: string | null;
  slug: string | null;
  target_keyword: string;
  secondary_keywords: string[];
  content_type: string;
  markdown_content: string | null;
  photo_sizes?: Record<string, { width: number; height: number }> | null;
  /** From `stages_data.extra`; null on older rows, where `sectionLabelsFor` falls back to the script, then English. */
  language_code?: string | null;
  meta_title: string | null;
  meta_description: string | null;
  article_plan: any;
  content_brief: any;
  content_analysis: any;
  schema_markup: any;
  faq_schema: any;
  optimize_data: OptimizeData | null;
  brief_data: BriefData | null;
  gaps_gains_data: GapsGainsData | null;
  research_tab_data: ResearchTabData | null;
  interlinking_data: InterlinkingData | null;
  overall_score: number | null;
  seo_score: number | null;
  readability_score: number | null;
  previous_markdown_at?: string | null;
  /** Where this article actually went live. Without it nothing can be matched to Search Console. */
  published_url?: string | null;
  published_at?: string | null;
  website_id?: string | null;
  workspace_id?: string | null;
  word_count: number;
  reading_time_minutes: number;
  keyword_density: any;
  status: string;
  progress_percentage: number;
  current_stage: string | null;
  stages_data: any;
  pipeline_log: string[];
  credits_used: number;
  credits_by_stage?: Record<string, number> | null;
  site_url?: string | null;
  citable_sources?: CitableSourcesLedger | null;
  location_code?: number | null;
  processing_time_ms: number;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

interface GEOScore {
  overall: number;
  signals: Record<string, number>;
  recommendations: string[];
}

interface SerpFeatures {
  hasAiOverview: boolean;
  aiOverviewSources: { url: string; title: string; domain: string }[];
  hasFeaturedSnippet: boolean;
  featuredSnippetType: string | null;
  featuredSnippetContent: string | null;
  hasKnowledgeGraph: boolean;
  hasPeopleAlsoAsk: boolean;
  serpFeatureTypes: string[];
}

// Matches ArticleOutput.optimize from seo-pipeline
export interface OptimizeData {
  contentScore: number;
  avgCompetitorScore: number | null;
  topCompetitorScore: number | null;
  geoScore?: GEOScore;
  sectionScores: Record<string, SectionScore>;
}

// Matches ContentAnalysisResult.sectionScores[key]
interface SectionScore {
  status: 'all_good' | 'issues_found' | 'not_checked';
  issueCount: number;
  details: string[];
}

// Matches ArticleOutput.brief from seo-pipeline
export interface BriefData {
  generalInstructions: {
    targetImages: string;
    targetWordCount: string;
    targetHeadings: string;
  };
  outline: ArticleSection[];
  faqQuestions: { id: string; question: string }[];
  keyTerms: string[];
}

export interface ArticleSection {
  heading: string;
  headingLevel: 'h1' | 'h2' | 'h3' | 'h4';
  targetKeywords: string[];
  description: string;
  estimatedWordCount: number;
  includeFaq: boolean;
  includeTable: boolean;
  includeList: boolean;
  subsections: ArticleSection[];
}

// Matches ArticleOutput.gapsGains from seo-pipeline
export interface GapsGainsData {
  all: MissingTopic[];
  gaps: MissingTopic[];
  gains: MissingTopic[];
  gapCount: number;
  gainCount: number;
}

export interface MissingTopic {
  topic: string;
  type: 'gap' | 'gain';
  competitorCount: number | null;
  relevanceScore: number;
  /** Absent on rows written before gaps became topics rather than competitor page titles. */
  source?: 'keyword' | 'question' | 'competitor_heading';
  searchVolume?: number | null;
  competitorBrand?: boolean;
}

// Matches ArticleOutput.research from seo-pipeline
export interface ResearchTabData {
  keyTerms: KeyTerm[];
  competition: CompetitorData[];
  questions: QuestionData[];
  statistics: ContentStatistics;
  serpFeatures?: SerpFeatures;
  detailedReport: any;
}

interface KeyTerm {
  term: string;
  searchVolume: number;
  competition: number;
  cpc: number;
  keywordDifficulty: number | null;
  importance: number;
  usage: number;
  usageRange: string;
  trend: 'up' | 'down' | 'stable';
  trendDelta: number;
  opportunityScore: number;
}

interface CompetitorData {
  url: string;
  title: string;
  domain: string;
  position: number;
  wordCount: number;
  headings: string[];
  contentScore: number | null;
  domainAuthority: number | null;
}

interface QuestionData {
  question: string;
  source: 'paa' | 'autocomplete' | 'related' | 'generated';
  volume: number | null;
  answered: boolean;
}

interface ContentStatistics {
  avgWordCount: number;
  avgContentScore: number;
  sentimentDistribution: Record<string, number>;
  publicationDateRange: { earliest: string; latest: string };
  contentTypeDistribution: Record<string, number>;
}

// Matches ArticleOutput.interlinking from seo-pipeline
export interface InterlinkingData {
  suggestedLinks: { anchor: string; targetTopic: string; reason: string }[];
  existingArticles: { id: string; title: string; slug: string; relevance: number }[];
  competitorArticles?: CompetitorData[];
  siteArticles?: SiteMatch[];
}

export interface SiteMatch {
  url: string;
  title: string | null;
  description: string | null;
  relevance: number;
  anchorSuggestion: string;
  alreadyLinked: boolean;
}
