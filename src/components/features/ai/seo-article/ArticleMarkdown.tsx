import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/core/ui/accordion';
import { ListChecks, Zap, Lightbulb, Info, AlertOctagon, Quote, BookOpen } from 'lucide-react';
import type { CalloutKind } from '@/services/seo/calloutKinds';
import { safeHref } from '@/utils/safeUrl';
import {
  type CalloutBlock, type FaqSection, type ArticleBlock, parseArticle,
} from '@/components/features/ai/seo-article/parseArticle';

/**
 * WHICH H2 is the FAQ section is decided in `@/services/seo/articleSections`, shared with the
 * edge. This line was `/^##\s+(?:frequently\s+asked\s+questions|faqs?)\s*$/i` — English only,
 * and anchored, so it also rejected the keyword-bearing heading the planner asks for. The moment
 * the writer prompt stopped forcing an English label, that regex matched nothing: the accordion
 * would have vanished from every Greek article and the section rendered as flat markdown, with no
 * error anywhere.
 */

const CALLOUT_META: Record<CalloutKind, {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  /** colorClass = border + bg + text */
  borderClass: string;
  bgClass: string;
  iconClass: string;
}> = {
  tldr:       { label: 'TL;DR',         Icon: Zap,         borderClass: 'border-primary/40',     bgClass: 'bg-primary/5',         iconClass: 'text-primary' },
  key:        { label: 'Key Takeaways', Icon: ListChecks,  borderClass: 'border-emerald-500/30', bgClass: 'bg-emerald-500/5',     iconClass: 'text-emerald-700 dark:text-emerald-400' },
  definition: { label: 'Definition',    Icon: BookOpen,    borderClass: 'border-blue-500/30',    bgClass: 'bg-blue-500/5',        iconClass: 'text-blue-700 dark:text-blue-400' },
  example:    { label: 'Example',       Icon: Lightbulb,   borderClass: 'border-amber-500/30',   bgClass: 'bg-amber-500/5',       iconClass: 'text-amber-800 dark:text-amber-400' },
  info:       { label: 'Note',          Icon: Info,        borderClass: 'border-sky-500/30',     bgClass: 'bg-sky-500/5',         iconClass: 'text-sky-700 dark:text-sky-400' },
  warning:    { label: 'Heads Up',      Icon: AlertOctagon, borderClass: 'border-red-500/30',     bgClass: 'bg-red-500/5',         iconClass: 'text-red-700 dark:text-red-400' },
  quote:      { label: 'Quote',         Icon: Quote,       borderClass: 'border-muted-foreground/30', bgClass: 'bg-muted/40',     iconClass: 'text-muted-foreground' },
};

/** Slugify heading text so each heading gets a stable anchor id. */
function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

/** Convert ReactNode children (heading) to a flat string for slug + aria-labels. */
function nodeToText(children: React.ReactNode): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(nodeToText).join('');
  if (React.isValidElement(children)) return nodeToText((children as any).props?.children);
  return '';
}

/** Build the components dictionary used in every ReactMarkdown call. */
function buildMarkdownComponents(opts: { dense?: boolean } = {}): Components {
  const { dense = false } = opts;

  return {
    h1: ({ children }) => (
      <h1 className="font-sans text-3xl md:text-4xl font-bold tracking-tight text-foreground mt-12 mb-5">
        {children}
      </h1>
    ),
    h2: ({ children }) => {
      const text = nodeToText(children);
      return (
        <h2
          id={slugify(text)}
          className="font-sans scroll-mt-24 mt-14 mb-4 pb-3 border-b border-border/40 text-2xl md:text-[1.75rem] font-semibold tracking-tight text-foreground first:mt-0"
        >
          <span className="text-primary mr-2 select-none">§</span>
          {children}
        </h2>
      );
    },
    h3: ({ children }) => {
      const text = nodeToText(children);
      return (
        <h3
          id={slugify(text)}
          className="font-sans scroll-mt-24 mt-9 mb-3 text-xl font-semibold tracking-tight text-foreground"
        >
          {children}
        </h3>
      );
    },
    h4: ({ children }) => (
      <h4 className="font-sans mt-6 mb-2 text-base font-semibold uppercase tracking-wider text-muted-foreground">
        {children}
      </h4>
    ),
    p: ({ children }) => (
      <p className={`font-serif ${dense ? 'my-2 leading-[1.7]' : 'my-5 leading-[1.8]'} text-[1.0625rem] text-foreground/95`}>
        {children}
      </p>
    ),
    a: ({ children, href }) => (
      <a
        href={safeHref(href)}
        target={href?.startsWith('http') ? '_blank' : undefined}
        rel={href?.startsWith('http') ? 'noopener noreferrer' : undefined}
        className="text-primary font-medium underline decoration-primary/30 underline-offset-[3px] hover:decoration-primary transition-colors"
      >
        {children}
      </a>
    ),
    strong: ({ children }) => (
      <strong className="font-semibold text-foreground">{children}</strong>
    ),
    em: ({ children }) => <em className="italic text-foreground/90">{children}</em>,
    ul: ({ children }) => (
      <ul className={`font-serif ${dense ? 'my-2' : 'my-5'} space-y-2 pl-1 list-none`}>{children}</ul>
    ),
    ol: ({ children }) => (
      <ol className={`font-serif ${dense ? 'my-2' : 'my-5'} space-y-2 pl-6 list-decimal marker:text-primary marker:font-semibold`}>
        {children}
      </ol>
    ),
    li: ({ children, ordered }: any) => (
      <li
        className={`text-[1.0625rem] leading-[1.75] text-foreground/95 ${ordered ? 'pl-1' : 'relative pl-6 before:absolute before:left-0 before:top-[0.7em] before:w-2 before:h-[2px] before:bg-primary'}`}
      >
        {children}
      </li>
    ),
    code: ({ children, className }) => {
      const isBlock = className?.includes('language-');
      if (isBlock) {
        return (
          <code className={`${className} font-mono text-sm`}>
            {children}
          </code>
        );
      }
      return (
        <code className="font-mono text-[0.875em] bg-muted/70 text-foreground px-1.5 py-0.5 rounded border border-border/50">
          {children}
        </code>
      );
    },
    pre: ({ children }) => (
      <pre className="my-6 p-4 rounded-lg bg-muted/50 border border-border/60 overflow-x-auto text-sm leading-relaxed">
        {children}
      </pre>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-6 px-6 py-4 border-l-4 border-l-primary/60 bg-primary/[0.03] rounded-r-lg">
        <div className="font-serif italic text-lg leading-relaxed text-foreground/85 [&_p]:my-1 [&_p]:font-serif [&_p]:italic">
          {children}
        </div>
      </blockquote>
    ),
    hr: () => (
      <div className="my-12 flex items-center justify-center gap-2 text-muted-foreground/50" aria-hidden="true">
        <span className="h-px w-12 bg-border/60" />
        <span className="text-xs">✦</span>
        <span className="h-px w-12 bg-border/60" />
      </div>
    ),
    table: ({ children }) => (
      <div className="table-scroll my-7 rounded-sm border border-hairline">
        <table className="w-full text-sm border-collapse">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className="bg-surface-sunken">{children}</thead>,
    tbody: ({ children }) => <tbody className="divide-y divide-hairline">{children}</tbody>,
    tr: ({ children }) => <tr>{children}</tr>,
    th: ({ children }) => (
      <th className="font-sans text-left px-4 py-2.5 border-b border-hairline text-[11px] font-semibold text-muted-foreground">
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className="font-serif px-4 py-3 text-foreground/90 align-top break-words text-[0.9375rem] leading-relaxed">{children}</td>
    ),
    img: ({ src, alt }) => (
      <figure className="my-7">
        <img src={src} alt={alt || ''} className="w-full rounded-lg border border-border/60 shadow-sm" loading="lazy" />
        {alt && <figcaption className="mt-2 text-center text-xs text-muted-foreground italic font-serif">{alt}</figcaption>}
      </figure>
    ),
  };
}

const ARTICLE_COMPONENTS = buildMarkdownComponents();

const DENSE_COMPONENTS = buildMarkdownComponents({ dense: true });

export const LEAD_COMPONENTS: Components = { ...ARTICLE_COMPONENTS, p: ({ children }) => <>{children}</> };

function PlainMarkdown({ children, dense = false }: { children: string; dense?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={dense ? DENSE_COMPONENTS : ARTICLE_COMPONENTS}
    >
      {children}
    </ReactMarkdown>
  );
}

function Callout({ block }: { block: CalloutBlock }) {
  const meta = CALLOUT_META[block.kind];
  const Icon = meta.Icon;

  return (
    <aside
      className={`my-8 rounded-2xl border ${meta.borderClass} ${meta.bgClass} overflow-hidden shadow-sm`}
      role={block.kind === 'warning' ? 'alert' : 'note'}
    >
      <div className="flex items-center gap-2.5 px-6 pt-5 pb-3">
        <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full ${meta.bgClass} ${meta.iconClass} ring-1 ring-current/20`}>
          <Icon className="w-3.5 h-3.5" />
        </span>
        <span className={`text-[0.6875rem] font-bold uppercase tracking-[0.12em] ${meta.iconClass}`}>
          {meta.label}
        </span>
        {block.kind === 'definition' && block.title && (
          <span className="text-base font-sans font-semibold text-foreground ml-1">{block.title}</span>
        )}
      </div>
      <div className="px-6 pb-5 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        <PlainMarkdown dense>{block.body}</PlainMarkdown>
      </div>
    </aside>
  );
}

function FaqAccordion({ block }: { block: FaqSection }) {
  if (!block.entries || block.entries.length === 0) return null;

  return (
    <section className="my-12">
      <div className="flex items-baseline gap-3 mb-6 pb-3 border-b border-border/40">
        <span className="text-primary text-xl select-none" aria-hidden="true">§</span>
        <h2 id={slugify(block.heading)} className="font-sans text-2xl md:text-[1.75rem] font-semibold tracking-tight text-foreground scroll-mt-24">
          {block.heading}
        </h2>
        <span className="ml-auto text-xs text-muted-foreground">
          {block.entries.length} question{block.entries.length === 1 ? '' : 's'}
        </span>
      </div>
      {block.intro && <ArticleBlocks blocks={parseArticle(block.intro)} />}
      <Accordion type="multiple" className="space-y-2">
        {block.entries.map((entry, i) => (
          <AccordionItem
            key={i}
            value={`faq-${i}`}
            className="border border-border/60 rounded-xl px-5 bg-card/40 data-[state=open]:bg-muted/30 data-[state=open]:border-primary/30 transition-colors"
          >
            <AccordionTrigger className="font-sans text-base font-semibold text-foreground text-left hover:no-underline py-4 [&[data-state=open]>svg]:text-primary">
              <span className="flex items-baseline gap-3 flex-1">
                <span className="text-primary/60 font-mono text-xs flex-shrink-0">{String(i + 1).padStart(2, '0')}</span>
                <span>{entry.question}</span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="pb-4 pl-9">
              <PlainMarkdown dense>{entry.answer || '_No answer provided._'}</PlainMarkdown>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

export function ArticleBlocks({ blocks }: { blocks: ArticleBlock[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.type === 'callout') return <Callout key={i} block={b} />;
        if (b.type === 'faq') return <FaqAccordion key={i} block={b} />;
        return <PlainMarkdown key={i}>{b.markdown}</PlainMarkdown>;
      })}
    </>
  );
}
