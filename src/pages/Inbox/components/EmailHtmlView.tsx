import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeEmailHtml } from '@/utils/sanitizeEmailHtml';

type Ink = { text: string; muted: string; link: string; line: string };

function pageInk(): Ink {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => `hsl(${css.getPropertyValue(name).trim()})`;
  return { text: token('--foreground'), muted: token('--muted-foreground'), link: token('--accent-text'), line: token('--hairline') };
}

/** An email that sets its own colours was drawn for white paper; any other wears the page's ink. */
const OWN_COLOURS = /\bbgcolor\b|\bbackground(?:-color|-image)?\s*[:=]|(?:^|[\s;"'{])color\s*[:=]/i;

const frameCss = (ink: Ink | null) => `
  html,body{margin:0;padding:0;background:${ink ? 'transparent' : '#fff'};color:${ink?.text ?? '#1d2321'};}
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;overflow-wrap:anywhere;}
  html.dark body.paper{padding:12px;}
  img{max-width:100%;height:auto;}
  table{max-width:100%;}
  pre{white-space:pre-wrap;}
  a{color:${ink?.link ?? '#1f6f62'};}
  blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid ${ink?.line ?? '#d6dbd7'};color:${ink?.muted ?? '#5f6a66'};}
`;

export const EmailHtmlView: React.FC<{
  html: string; sender?: string | null;
  inlineImages?: Readonly<Record<string, string>>;
}> = ({ html, inlineImages }) => {
  const { html: clean } = useMemo(() => sanitizeEmailHtml(html, true, inlineImages), [html, inlineImages]);
  const [ink, setInk] = useState<Ink>(pageInk);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const root = document.documentElement;
    const read = () => { setInk(pageInk()); setDark(root.classList.contains('dark')); };
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => watch.disconnect();
  }, []);
  const paper = OWN_COLOURS.test(clean);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(120);

  const measure = useCallback(() => {
    const frame = frameRef.current;
    const doc = frame?.contentDocument;
    const body = doc?.body;
    if (!frame || !doc?.documentElement || !body) return;
    body.style.transform = '';
    body.style.width = '';
    doc.documentElement.style.overflowX = '';
    const avail = frame.clientWidth;
    const wide = Math.max(doc.documentElement.scrollWidth, body.scrollWidth);
    const scale = avail > 0 && wide > avail + 1 ? avail / wide : 1;
    if (scale < 1) {
      body.style.boxSizing = 'border-box';
      body.style.width = `${wide}px`;
      body.style.transformOrigin = '0 0';
      body.style.transform = `scale(${scale})`;
      doc.documentElement.style.overflowX = 'hidden';
    }
    setHeight(Math.min(Math.max(Math.ceil(body.scrollHeight * scale), 40), 4000));
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let observer: ResizeObserver | null = null;
    const onLoad = () => {
      measure();
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      let raf = 0;
      observer = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); });
      observer.observe(doc.body);
      observer.observe(frame);
      doc.querySelectorAll('img').forEach((img) => img.addEventListener('load', measure));
    };
    frame.addEventListener('load', onLoad);
    return () => { frame.removeEventListener('load', onLoad); observer?.disconnect(); };
  }, [clean, ink, dark, measure]);

  const srcDoc = `<!doctype html><html${dark ? ' class="dark"' : ''}><head><meta charset="utf-8"><style>${frameCss(paper ? null : ink)}</style></head><body${paper ? ' class="paper"' : ''}>${clean}</body></html>`;

  return (
    <iframe
      ref={frameRef}
      title="Email message"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height, colorScheme: 'normal' }}
      className={`block w-full ${paper ? 'rounded-sm bg-white' : 'bg-transparent'}`}
    />
  );
};
