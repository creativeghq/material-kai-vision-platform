/** The plain-text body the phone sends: a `title:` line, then `text:` and everything after it. */
export const VIBER_MAX_BODY_BYTES = 32 * 1024;

/** The phone app sends a placeholder verbatim when the notification had no such field. */
const PLACEHOLDER = /^[{[][a-z_]+[}\]]$/i;
const clean = (s: string) => { const t = s.trim(); return PLACEHOLDER.test(t) ? '' : t; };

export function parseViberNotification(raw: string): { title: string; text: string } | null {
  const m = /^\s*title:([^\n]*)\n\s*text:([\s\S]*)$/i.exec(raw.replace(/\r\n?/g, '\n'));
  return m ? { title: clean(m[1]), text: clean(m[2]) } : null;
}
