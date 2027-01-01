/** Background Agents: Website Prices, Website Facts and Website New Arrivals. The work runs in the website repository (#722). */

import { type AgentRunContext, type AgentRunner, type AgentRunResult, StartedElsewhere } from './types.ts';
import { startWorkflow } from '../website-github.ts';

class WebsiteAgent implements AgentRunner {
  readonly defaultTools: string[] = [];
  constructor(readonly agentType: string, readonly name: string, readonly description: string, readonly defaultModel: string) {}

  async run(ctx: AgentRunContext): Promise<AgentRunResult> {
    const refuse = (error: string): AgentRunResult => ({ success: false, output: { error }, inputTokens: 0, outputTokens: 0, creditsDebited: 0 });
    const { data: busy, error } = await ctx.supabase.from('agent_runs').select('id').eq('agent_id', ctx.agentConfig.id)
      .in('status', ['pending', 'processing']).neq('id', ctx.run.id).limit(1);
    if (error) return refuse(`The running jobs could not be read: ${error.message}`);
    if (busy?.length) return refuse('The previous run has not finished yet.');
    if (ctx.agentConfig.config?.weekly_limit_usd !== undefined) {
      const { data: budget, error: budgetErr } = await ctx.supabase.rpc('website_quality_ai_budget', { p_agent: this.agentType });
      if (budgetErr) return refuse(`The weekly limit could not be read: ${budgetErr.message}`);
      const b = budget as { limit_usd: number; left_usd: number };
      if (!(b.left_usd > 0)) return refuse(`The weekly limit of $${b.limit_usd} is spent. Nothing was started.`);
    }
    await startWorkflow(ctx.supabase, ctx.agentConfig.config ?? {}, ctx.run.id);
    throw new StartedElsewhere(`github:${this.agentType}`);
  }
}

export const WEBSITE_AGENTS: AgentRunner[] = [
  new WebsiteAgent('website-prices', 'Website Prices', 'Reads the shops again and prepares one pull request with the new website prices. Nothing goes live until it is approved.', 'claude-haiku-5-5'),
  new WebsiteAgent('website-facts', 'Website Facts', 'Reads the makers\' own pages with AI, confirms every correction with a second reading, and prepares one pull request. Nothing goes live until it is approved.', 'claude-sonnet-5-5'),
  new WebsiteAgent('website-arrivals', 'Website New Arrivals', 'Reads the makers\' own websites for new series, colours, decors, styles and catalogues. New catalogues go into one pull request, the rest waits for an answer. Nothing goes live until it is approved.', 'claude-haiku-5-5'),
];
