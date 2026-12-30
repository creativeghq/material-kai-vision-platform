import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'src/components/features/ai/';

export const ARTICLE_VIEWER_FILES = [
  `${DIR}SEOArticleViewer.tsx`,
  ...readdirSync(join(process.cwd(), DIR, 'seo-article')).sort().map((f) => `${DIR}seo-article/${f}`),
];

export const articleViewerSource = (read: (path: string) => string): string => ARTICLE_VIEWER_FILES.map(read).join('\n');
