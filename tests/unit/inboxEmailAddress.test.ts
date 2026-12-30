import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inboxApiSource } from '../helpers/inboxApiSource';

const src = inboxApiSource();
const literal = /const EMAIL_ADDRESS = \/(.+)\/;/.exec(src)?.[1];

describe('an Inbox conversation email', () => {
  it('is not dressed in the brand shell, so a reply reads as a personal email', () => {
    const api = readFileSync('supabase/functions/email-api/index.ts', 'utf8');
    expect(api).toMatch(/if \(htmlBody && body\.emailType !== 'agent_reply'\) \{\s*try \{\s*const wrapped = wrapInLayout\(/);
    expect(src).toMatch(/emailType: 'agent_reply'/);
  });
});

describe('inbox-api EMAIL_ADDRESS', () => {
  it('is the regex it reads as, not one with its backslashes eaten', () => {
    expect(literal).toBeDefined();
    const re = new RegExp(literal!);
    for (const ok of ['basiliskan@gmail.com', 'sales@stones.gr', 'first.last@mail.materialshub.gr']) {
      expect(re.test(ok), ok).toBe(true);
    }
    for (const bad of ['two words@x.gr', 'a@b', 'a@bcom', '<a@b.gr>']) {
      expect(re.test(bad), bad).toBe(false);
    }
  });
});
