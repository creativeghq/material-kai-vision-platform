import { findFaqSection } from '@/services/seo/articleSections';
import { CALLOUT_KIND_PATTERN, type CalloutKind } from '@/services/seo/calloutKinds';

// ─── Custom Article Renderer ────────────────────────────────────
// The seo-write prompt produces markdown with a strict structure + custom callout
// blockquotes (`> [!tldr]`, `> [!key]`, `> [!definition]`, `> [!example]`,
// `> [!info]`, `> [!warning]`, `> [!quote]`). We parse the markdown into
// semantic sections + render each with first-class UI.

export interface CalloutBlock {
  type: 'callout';
  kind: CalloutKind;
  title: string | null; // for [!definition] Term Name
  body: string; // markdown inside the callout
}

interface FaqEntry {
  question: string;
  answer: string; // markdown
}

export interface FaqSection {
  type: 'faq';
  heading: string;
  intro: string;
  entries: FaqEntry[];
}

interface PlainSection {
  type: 'plain';
  markdown: string;
}

export type ArticleBlock = CalloutBlock | FaqSection | PlainSection;

const CALLOUT_TAG_REGEX = new RegExp(`^\\[!(${CALLOUT_KIND_PATTERN})\\](?:\\s+(.+))?$`, 'i');

/** Pull the leading H1 out of the markdown so we can render it as the post title. */
export function extractLeadingH1(markdown: string): string | null {
  const m = markdown.match(/^#\s+([^\n]+)/);
  return m ? m[1].trim() : null;
}

export function stripLeadingH1(markdown: string): string {
  return markdown.replace(/^#\s+[^\n]*\n+/, '');
}

/** Extract the lead paragraph (first non-empty paragraph after the H1, before any heading or callout). */
export function extractLead(markdown: string): { lead: string | null; rest: string } {
  const lines = markdown.split('\n');
  let i = 0;
  // skip leading blank lines
  while (i < lines.length && lines[i].trim() === '') i++;
  if (i >= lines.length) return { lead: null, rest: markdown };

  // first content line — bail if it's a heading/blockquote/list/code-fence
  const first = lines[i].trim();
  if (
    first.startsWith('#') ||
    first.startsWith('>') ||
    first.startsWith('-') ||
    first.startsWith('*') ||
    first.startsWith('```') ||
    first.startsWith('!') ||
    first.startsWith('|') ||
    /^\d+\./.test(first)
  ) {
    return { lead: null, rest: markdown };
  }

  // collect lines until blank line or a structural marker
  const leadLines: string[] = [];
  while (i < lines.length && lines[i].trim() !== '') {
    leadLines.push(lines[i]);
    i++;
  }
  // skip blank line(s)
  while (i < lines.length && lines[i].trim() === '') i++;

  return {
    lead: leadLines.join('\n').trim(),
    rest: lines.slice(i).join('\n'),
  };
}

/**
 * Extract FAQ entries from a contiguous slice of markdown that lives inside the article's FAQ
 * section — whatever that article calls it, in whatever language it is written in. We try several
 * question shapes since the writer model isn't always consistent:
 */
function extractFaqEntries(sectionLines: string[]): { intro: string; entries: FaqEntry[] } {
  const entries: FaqEntry[] = [];
  const introLines: string[] = [];

  const isQuestionLine = (
    line: string,
  ): { question: string } | null => {
    const t = line.trim();
    if (!t) return null;

    // ### Question / #### Question
    const headingMatch = t.match(/^#{3,4}\s+(.+?)\s*$/);
    if (headingMatch) {
      const q = headingMatch[1].trim();
      // strip trailing colon or wrapping bold/italic
      return { question: q.replace(/^\*+|\*+$/g, '').replace(/:\s*$/, '').trim() };
    }

    // **Q:** Question
    const qPrefixBold = t.match(/^\*\*\s*Q\s*[:\.\-]?\s*\*\*\s*(.+)$/i);
    if (qPrefixBold) return { question: qPrefixBold[1].trim() };

    // Q: Question
    const qPrefix = t.match(/^Q\s*[:\.\-]\s*(.+)$/i);
    if (qPrefix) return { question: qPrefix[1].trim() };

    // **Question?**  — entire line is bold and ends with ?
    const fullBold = t.match(/^\*\*([^*]+\?)\s*\*\*\s*$/);
    if (fullBold) return { question: fullBold[1].trim() };

    return null;
  };

  let i = 0;
  while (i < sectionLines.length) {
    const match = isQuestionLine(sectionLines[i]);
    if (!match) {
      if (entries.length === 0) introLines.push(sectionLines[i]);
      i++;
      continue;
    }

    const question = match.question;
    i++;

    // Collect answer lines until the next question or section end
    const answerLines: string[] = [];
    while (i < sectionLines.length && !isQuestionLine(sectionLines[i])) {
      // strip a leading "**A:**" / "A:" if present on the first content line
      const t = sectionLines[i].trim();
      if (answerLines.length === 0 && t) {
        const stripped = t
          .replace(/^\*\*\s*A\s*[:\.\-]?\s*\*\*\s*/i, '')
          .replace(/^A\s*[:\.\-]\s*/i, '');
        answerLines.push(stripped !== t ? stripped : sectionLines[i]);
      } else {
        answerLines.push(sectionLines[i]);
      }
      i++;
    }

    const answer = answerLines.join('\n').trim();
    if (question) entries.push({ question, answer });
  }

  return { intro: introLines.join('\n').trim(), entries };
}

/**
 * Walk the markdown line by line, splitting into:
 *  - callout blocks (blockquotes whose first inner line is `[!tag]`)
 *  - the FAQ section (located by `findFaqSection` → consume until the next H2)
 *  - plain markdown chunks (rendered with ReactMarkdown)
 */
export function parseArticle(markdown: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  const lines = markdown.split('\n');
  const faq = findFaqSection(markdown);
  let buffer: string[] = [];

  const flushBuffer = () => {
    const text = buffer.join('\n').trim();
    if (text) blocks.push({ type: 'plain', markdown: text });
    buffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // FAQ section detection — accept multiple question shapes since
    // Claude doesn't always emit perfect H3s for FAQs:
    //   - ### What is X?
    //   - #### What is X?  (sometimes drops a level)
    //   - **What is X?**   (bold paragraph)
    //   - **Q:** What is X? / Q: What is X?
    if (faq && i === faq.headingLine) {
      flushBuffer();
      const headingText = faq.headingText;
      const sectionStart = i + 1;
      i = faq.endLine;

      const sectionLines = lines.slice(sectionStart, faq.endLine);

      const { intro, entries } = extractFaqEntries(sectionLines);

      if (entries.length > 0) {
        blocks.push({ type: 'faq', heading: headingText, intro, entries });
      } else {
        // No questions extractable — fall back to rendering the section as
        // plain markdown so the user still sees what Claude wrote, instead of
        // an empty accordion header.
        const rawSection = lines.slice(sectionStart - 1, i).join('\n').trim();
        if (rawSection) blocks.push({ type: 'plain', markdown: rawSection });
      }
      continue;
    }

    // Callout block detection
    if (trimmed.startsWith('>')) {
      // Peek the first non-empty inner line
      const firstInner = trimmed.replace(/^>\s?/, '').trim();
      const calloutMatch = firstInner.match(CALLOUT_TAG_REGEX);
      if (calloutMatch) {
        flushBuffer();
        const kind = calloutMatch[1].toLowerCase() as CalloutKind;
        const title = calloutMatch[2]?.trim() || null;

        // Collect all subsequent quoted lines
        const innerLines: string[] = [];
        i++; // skip the tag line
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          innerLines.push(lines[i].replace(/^>\s?/, ''));
          i++;
        }

        blocks.push({
          type: 'callout',
          kind,
          title,
          body: innerLines.join('\n').trim(),
        });
        continue;
      }
    }

    buffer.push(line);
    i++;
  }
  flushBuffer();
  return blocks;
}
