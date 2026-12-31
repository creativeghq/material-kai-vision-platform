const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

import { serviceClient } from '../supabase-client.ts';
import { wrapUntrusted } from '../untrusted.ts';

type Scored = { score: number | null } | undefined;
interface Maker { name: string; product_type: string; problems: number; next_step: string | null; scores: Record<string, Scored> | null }

export const createWebsiteQualityTool = (onChunk?: (chunk: unknown) => void) => tool(
  async ({ maker }) => {
    const { data, error } = await serviceClient().rpc('website_quality_digest', { p_factory: maker?.trim() || null });
    if (error) return JSON.stringify({ success: false, error: error.message });
    const d = data as { most_problems: Maker[]; maker: Maker[] | null };
    const shown = maker?.trim() ? d.maker ?? [] : d.most_problems;
    const score = (m: Maker, k: string) => m.scores?.[k]?.score ?? 'Not Measured';
    onChunk?.({
      type: 'website_quality_board',
      makers: shown.map((m) => ({ maker: m.name, problems: m.problems, facts: score(m, 'facts'), prices: score(m, 'prices'), content: score(m, 'content'), next_step: m.next_step ?? '—' })),
    });
    return wrapUntrusted('website quality', JSON.stringify({
      success: true, ...d,
      note: 'A score says how well the data was checked, not that it is right. A missing score was not measured. Approving an update and answering a question is done in Admin → Website Quality; this tool only reads.',
    }));
  },
  {
    name: 'website_quality',
    description: 'How well the makers\' facts, prices and texts on our public website have been checked: scores per maker, open problems, what waits for the operator, and the updates the website agents prepared. Give maker for one maker\'s open problems. Read only.',
    schema: z.object({ maker: z.string().max(80).optional().describe('A maker\'s name, for its own scores and open problems. Leave out for the overview.') }),
  },
);
