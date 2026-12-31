import { useSyncExternalStore } from 'react';

const failed = new Map<string, string>();
const listeners = new Set<() => void>();
const page = () => (typeof window === 'undefined' ? '' : window.location.pathname);

export function noteRead(key: string, ok: boolean): void {
  if (ok ? !failed.delete(key) : failed.get(key) === page()) return;
  if (!ok) failed.set(key, page());
  listeners.forEach((l) => l());
}

export function dismissReadFailures(): void {
  const here = page();
  for (const [key, where] of failed) if (where === here) failed.delete(key);
  listeners.forEach((l) => l());
}

const anyFailedHere = () => { const here = page(); return [...failed.values()].includes(here); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useReadFailed = (): boolean => useSyncExternalStore(subscribe, anyFailedHere, () => false);

const NOT_LOADED = 'The data could not be loaded. Please try again.';
const PLAIN: Record<string, string> = {
  PGRST116: 'This record was not found. It may have been deleted, or it belongs to another workspace.',
  '57014': 'This took too long to load. Please try again.',
  '40001': 'Someone else changed this at the same time. Please try again.',
  '40P01': 'Someone else changed this at the same time. Please try again.',
};

export function plainDbMessage(status: number, code: string | undefined, message: string): string | null {
  if (code && PLAIN[code]) return PLAIN[code];
  if (/^permission denied for|violates row-level security/i.test(message)) return 'You do not have access to this.';
  if (/^PGRST|^(42|08|53|XX)/.test(code ?? '') && code !== '42501') return NOT_LOADED;
  return status >= 500 ? NOT_LOADED : null;
}

export const loginRefused = async (res: Response): Promise<boolean> =>
  res.status === 401 && (/PGRST30[13]/.test(res.headers.get('proxy-status') ?? '')
    || /^PGRST30[13]$/.test((await res.clone().json().catch(() => null))?.code ?? ''));

export async function retryRefusedLogin(send: () => Promise<Response>, waitMs = 800): Promise<Response> {
  const res = await send();
  if (!await loginRefused(res)) return res;
  await new Promise((done) => setTimeout(done, waitMs));
  return send();
}

export const OFFLINE_MESSAGE = 'No connection to the server. Check your internet and try again.';
