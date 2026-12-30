import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { refreshOpenJob } from '@/components/Admin/AsyncJobQueueMonitor/jobRecord';
import type { BackgroundJob } from '@/components/Admin/AsyncJobQueueMonitor/types';
import { blankComments } from '../helpers/stripComments';

const job = (id: string, progress = 0) => ({ id, progress, status: 'processing' }) as BackgroundJob;

describe('an open job window', () => {
  it('stays closed, or on its own job, when a late answer arrives', () => {
    expect(refreshOpenJob(null, job('a'))).toBeNull();
    const b = job('b');
    expect(refreshOpenJob(b, job('a'))).toBe(b);
  });

  it('updates its own job and keeps the reference when nothing changed', () => {
    const a = job('a', 10);
    expect(refreshOpenJob(a, job('a', 10))).toBe(a);
    expect(refreshOpenJob(a, job('a', 20))?.progress).toBe(20);
  });
});

/** The supabase_realtime publication. Add the table there in a migration first: busy tables are left out on purpose. */
const PUBLISHED = new Set(['agent_chat_messages', 'agent_run_logs', 'inbox_messages', 'inbox_threads', 'user_notifications']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(e) ? [p] : [];
  });
}

describe('live updates', () => {
  it('only subscribe to tables the database broadcasts', () => {
    const asked = sources(join(process.cwd(), 'src')).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('postgres_changes')) return [];
      return [...blankComments(text).matchAll(/'postgres_changes',\s*\{[^}]*?table:\s*'(\w+)'/g)].map((m) => m[1]);
    });
    expect(asked.length).toBeGreaterThan(3);
    expect([...new Set(asked)].filter((t) => !PUBLISHED.has(t))).toEqual([]);
  });
});
