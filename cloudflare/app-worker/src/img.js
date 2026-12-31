export const IMG_QUALITY = { 256: 75, 600: 80, 1200: 85 };
const IMG_ROUTE = /^\/img\/(\d+)\/(.+)$/;

export function isImg(pathname) {
  return pathname.startsWith('/img/');
}

export async function img(request, url, env) {
  const [, width, path] = url.pathname.match(IMG_ROUTE) ?? [];
  const quality = IMG_QUALITY[width];
  const base = `${env.SUPABASE_URL}/storage/v1/object/public/`;
  const source = path && URL.canParse(base + path) ? new URL(base + path).href : '';
  if (!quality || !source.startsWith(base) || /%2f|%5c/i.test(path) || !['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const webp = (request.headers.get('Accept') ?? '').includes('image/webp');
  const res = await fetch(source, {
    cf: { image: { width: Number(width), quality, fit: 'scale-down', ...(webp && { format: 'webp' }) } },
  }).catch(() => null);

  if (!res?.ok || !res.headers.get('Content-Type')?.startsWith('image/')) {
    await res?.body?.cancel();
    return new Response(null, { status: 302, headers: { Location: source, 'Cache-Control': 'no-store' } });
  }
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'public, max-age=86400');
  out.headers.set('Vary', 'Accept');
  out.headers.set('Access-Control-Allow-Origin', '*');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.delete('Set-Cookie');
  return out;
}
