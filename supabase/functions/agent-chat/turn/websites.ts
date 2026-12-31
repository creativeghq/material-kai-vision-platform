import { supabase } from '../lib/runtime.ts';

export interface ConnectedWebsites {
  defaultWebsite: { id: string; url: string; domain: string; display_name: string | null; is_default: boolean } | null;
  /** What the agent is told about them, wherever its SEO tools arrive from. */
  block: string;
}

function domainOf(url: string): string {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./i, '');
  } catch {
    return String(url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0] || '';
  }
}

/** The workspace's own sites, so "my site" means something to an SEO tool. */
export async function connectedWebsites(workspaceId: string): Promise<ConnectedWebsites> {
  const { data, error } = await supabase
    .from('user_websites')
    .select('id, url, display_name, is_default')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) {
    // Unknown, not "none": telling someone to connect the site they already connected is worse than silence.
    console.warn('[agent-chat] connected websites resolve failed:', error.message);
    return { defaultWebsite: null, block: '' };
  }
  const sites = (data ?? []).map((r: any) => ({
    id: r.id, url: r.url, domain: domainOf(r.url), display_name: r.display_name ?? null, is_default: !!r.is_default,
  }));
  if (sites.length === 0) {
    return {
      defaultWebsite: null,
      block: '\n\n[CONNECTED WEBSITES]\nThe workspace has NO connected website yet. When the user asks to research/audit/write for "their site", '
        + 'run the SEO tool generically, then suggest they connect a website under My Profile → Websites so results are saved to a per-site '
        + 'dashboard and inter-linking can use their own pages.',
    };
  }
  const list = sites.map((w: any) =>
    `- ${w.display_name || w.domain} (${w.domain})${w.is_default ? ' [default]' : ''} — website_id: ${w.id}`).join('\n');
  return {
    defaultWebsite: sites[0],
    block: `\n\n[CONNECTED WEBSITES]\nThe workspace has these connected websites for SEO work:\n${list}\n\n`
      + 'When the user runs any SEO tool or asks to research/audit/write content for "their site":\n'
      + '- If a website is marked [default], use it automatically and say which site you used (pass its website_id + domain to the SEO tool).\n'
      + '- If there are multiple sites and none is [default], ask the user which one to use before running.\n'
      + '- Only omit the website when the user is clearly researching a competitor or an unrelated keyword.',
  };
}
