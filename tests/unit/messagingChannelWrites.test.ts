import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { messagingApiSource } from '../helpers/messagingApiSource';

vi.stubGlobal('Deno', { env: { get: () => undefined } });
const { saveChannel } = await import('../../supabase/functions/messaging-api/lib/channels');

type Row = Record<string, any>;

/** Just enough of the client for saveChannel: equality filters, one insert or update. */
function fakeDb(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let write: { kind: 'insert' | 'update'; row: Row } | null = null;
      const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      const run = () => {
        if (write?.kind === 'insert') { const row = { id: 'new', ...write.row }; tables[table].push(row); return row; }
        const hit = rows();
        if (write) hit.forEach((r) => Object.assign(r, write!.row));
        return hit[0] ?? null;
      };
      const q: any = {
        select: () => q,
        eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
        is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q; },
        insert: (row: Row) => { write = { kind: 'insert', row }; return q; },
        update: (row: Row) => { write = { kind: 'update', row }; return q; },
        maybeSingle: async () => ({ data: run(), error: null }),
        single: async () => ({ data: run(), error: null }),
        then: (ok: (v: unknown) => unknown) => ok({ data: rows(), count: rows().length, error: null }),
      };
      return q;
    },
  } as any;
}

const account = { accountId: 'acc-1', senderId: '+301', usable: true, config: { waba_id: 'w' } };

describe('one writer for a WhatsApp channel row', () => {
  it('gives every workspace its own default number', async () => {
    const db = fakeDb({
      messaging_channels: [{ id: 'other', workspace_id: 'A', channel_type: 'whatsapp', is_default: true, zernio_account_id: 'x' }],
      workspace_phone_numbers: [],
    });
    const first = await saveChannel(db, { ...account, workspaceId: 'B' });
    const second = await saveChannel(db, { ...account, accountId: 'acc-2', senderId: '+302', workspaceId: 'B' });
    expect([first.channel.is_default, second.channel.is_default]).toEqual([true, false]);
  });

  it('keeps the read-receipt choice and the photo when a number reconnects', async () => {
    const db = fakeDb({
      messaging_channels: [{
        id: 'c', workspace_id: 'B', channel_type: 'whatsapp', is_default: true, zernio_account_id: 'acc-1',
        config: { send_read_receipts: false, avatar_path: 'p.jpg', waba_id: 'old' },
      }],
      workspace_phone_numbers: [],
    });
    const { channel, created } = await saveChannel(db, { ...account, workspaceId: 'B' });
    expect(created).toBe(false);
    expect(channel.config).toMatchObject({ send_read_receipts: false, avatar_path: 'p.jpg', waba_id: 'w' });
    expect(channel.is_default).toBe(true);
  });

  it('leaves a number on a billing hold switched off', async () => {
    const db = fakeDb({
      messaging_channels: [],
      workspace_phone_numbers: [{ workspace_id: 'B', phone_number: '+301', status: 'on_hold', released_at: null }],
    });
    expect((await saveChannel(db, { ...account, workspaceId: 'B' })).channel.is_active).toBe(false);
  });

  it('no other path inserts a channel or switches one on past a hold', () => {
    const src = messagingApiSource();
    expect(src.match(/from\('messaging_channels'\)\s*\.insert\(/g)).toHaveLength(1);
    expect(src).not.toMatch(/is_active: true/);
    expect(readFileSync('supabase/functions/zernio-webhook-handler/index.ts', 'utf8')).toMatch(/is_active: !held/);
  });
});
