import { describe, expect, it } from 'vitest';
import { emailLinesHtml } from '../../supabase/functions/_shared/document-email-lines';
import { emailButton, emailCards, emailHero, replyLink } from '../../supabase/functions/_shared/email-parts';
import { wrapInLayout } from '../../supabase/functions/_shared/email-layout';

const brand = (brandColor: string) => ({
  brandName: 'Example', brandUrl: 'https://example.com', logoUrl: '', logoDarkUrl: '', senderName: 'Example',
  senderEmail: 'hello@example.com', footerNote: '', businessLines: [], legalLinks: [], brandColor,
});
const send = (html: string, color = '') => wrapInLayout(html, { kind: 'workspace', brand: brand(color) }).html;

describe('rich email parts', () => {
  it('draws the icon as a picture that reads on the brand colour', () => {
    expect(send(emailHero('truck', 'On its way', 'Order 1'), '#1F6F5C')).toContain('/email-icons/truck-light.png');
    expect(send(emailHero('truck', 'On its way', 'Order 1'), '#F4D35E')).toContain('/email-icons/truck-dark.png');
  });

  it('leaves out a button whose link was never filled in, and completes an in-app one', () => {
    expect(send('<p><a class="mk-btn mk-wide" href="{{trigger.data.receipt_url}}">Download</a></p>')).not.toContain('Download');
    expect(send('<p><a class="mk-btn mk-wide" href="">Download</a></p>')).not.toContain('Download');
    expect(send(emailButton('Open', '/finance'))).toContain('href="https://app.materialshub.gr/finance"');
  });

  it('answers to the sender and escapes what it is given', () => {
    expect(send(`<p>${replyLink('Ask', 'Invoice 1')}</p>`)).toContain('href="mailto:hello@example.com?subject=Invoice%201"');
    expect(emailCards([{ label: 'Total', value: '<b>1</b>' }])).toContain('&lt;b&gt;');
  });

  it('prints net and VAT only when they add up to the total', () => {
    const lines = [{ name: 'Item', quantity: '1', amount: 100 }];
    expect(emailLinesHtml(lines, 'EUR', { net: 100, vat: 24, total: 124 })).toContain('VAT');
    expect(emailLinesHtml(lines, 'EUR', { net: 100, vat: 24, total: 130 })).not.toContain('VAT');
  });
});
