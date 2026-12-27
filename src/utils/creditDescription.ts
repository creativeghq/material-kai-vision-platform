import { humanizeLabel } from './humanize';

const ACRONYMS = /\b(seo|ai|kb|pdf|crm|hr|sms|url|xml|vat|rfq|3d)\b/gi;

const words = (code: string) => humanizeLabel(code).toLowerCase();

export function creditDescription(raw: string | null | undefined): string {
  const plain = String(raw ?? '')
    .replace(/^Agent chat: [\w-]+(?::([\w-]+))? \(turn \d+, model: [^)]*\)/, (_, step?: string) => (step ? `Agent chat, ${words(step)}` : 'Agent chat'))
    .replace(/ using (claude|gemini|gpt|voyage)[\w.-]*/gi, '')
    .replace(/ \((claude|gemini|gpt)[\w.-]*, ([^)]*)\)/gi, ' ($2)')
    .replace(/ \(workspace [0-9a-f-]{36}\)/gi, '')
    .replace(/\b[a-z\d]+(?:_[a-z\d]+)+\b/g, words)
    .replace(ACRONYMS, (a) => a.toUpperCase())
    .trim();
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}
