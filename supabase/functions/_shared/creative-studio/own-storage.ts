/** A file this platform stores and serves publicly. */
export function ownPublic(url: string): boolean {
  try {
    const base = new URL(Deno.env.get('SUPABASE_URL') ?? '');
    const u = new URL(url);
    return u.protocol === 'https:' && u.host === base.host && u.pathname.startsWith('/storage/v1/object/public/');
  } catch { return false; }
}
