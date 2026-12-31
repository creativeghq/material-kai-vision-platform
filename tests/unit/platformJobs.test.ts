import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { describeCron } from '@/components/Admin/BackgroundAgents/cronSchedule';
import { stripComments } from '../helpers/stripComments';
import { agentChatSource, TOOL_ACCESS } from '../helpers/agentChatSource';

const tool = stripComments(readFileSync('supabase/functions/_shared/tools/platform-jobs-tools.ts', 'utf8'));

describe('background jobs', () => {
  it('asks before every change the agent can make', () => {
    for (const write of [".rpc('product_3d_use_photo'", ".from('background_agents').update(", '/functions/v1/background-agent-runner']) {
      const at = tool.indexOf(write);
      expect(at, `${write} not found`).toBeGreaterThan(-1);
      const before = tool.slice(0, at);
      expect(before.lastIndexOf('confirm !== true'), `${write} runs before its confirmation`).toBeGreaterThan(before.lastIndexOf('if (action ==='));
    }
  });

  it('lets the agent switch or start background agents only, never a scheduled job', () => {
    expect(tool.indexOf("job.kind !== 'agent'")).toBeGreaterThan(-1);
    expect(tool.indexOf("job.kind !== 'agent'")).toBeLessThan(tool.indexOf(".from('background_agents').update("));
    expect(tool).not.toMatch(/from\('platform_jobs'\)/);
  });

  it('is bound only behind the platform operator gate', () => {
    expect(TOOL_ACCESS.get('platform_jobs')).toBe('operator');
    const chat = stripComments(agentChatSource());
    expect(chat).toContain("case 'operator': return isAdmin && await isOperator();");
    expect(chat).toContain('const isOperator = once(() => isPlatformOperator(supabase, userId));');
  });

  it('no code creates a pg_cron timer: a scheduled job is a platform_jobs row', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => {
      if (f.name === 'node_modules') return [];
      const p = join(d, f.name);
      return f.isDirectory() ? walk(p) : /\.(ts|tsx|mjs)$/.test(f.name) ? [p] : [];
    });
    const offenders = ['supabase/functions', 'scripts'].flatMap(walk).filter((p) => /cron\.schedule\(/.test(stripComments(readFileSync(p, 'utf8'))));
    expect(offenders).toEqual([]);
  });

  it('says the schedules the platform uses in words', () => {
    expect(describeCron('20 5,7,9,11 * * *')).toBe('Every day at 05:20, 07:20, 09:20, 11:20 UTC');
    expect(describeCron('30 15 * * 1-5')).toBe('Weekdays at 15:30 UTC');
    expect(describeCron('30 3 */5 * *')).toBe('Every 5 days at 03:30 UTC');
  });
});
