import { img, isImg } from './img.js';
import { kbPrerender } from './kbPrerender.js';
import { sitemap } from './sitemap.js';

const KB_ARTICLE = /^\/knowledge-base\/(?!brands\/?$)([^/]+)\/?$/;

export const SPA_ROUTE =
  /^\/(?!api|img\/|assets|avatars|covers|models|static|documentation|embed|fonts|favicon\.ico|robots\.txt|sitemap\.xml|llms\.txt|site\.webmanifest|sw\.js|wp-admin|wp-content|wp-includes|wp-json|xmlrpc|phpmyadmin|cgi-bin|actuator|server-status)(?!\.(?!well-known))(?!.*\/\.)(?!.*\.(?:html|htm|php|phtml|asp|aspx|jsp|cgi|pl|sql|bak|old|swp|zip|rar|7z|tar|tgz|gz|env)(?:$|\/)).*$/;

function decodeSlug(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (isImg(url.pathname)) return img(request, url, env);
    if (url.pathname === '/sitemap.xml') return sitemap(url, env);

    const kb = url.pathname.match(KB_ARTICLE);
    if (kb) return kbPrerender(request, url, decodeSlug(kb[1]), env);

    const res = await env.ASSETS.fetch(request);
    if (res.status !== 404) return res;
    if (!SPA_ROUTE.test(url.pathname)) {
      const miss = new Response(res.body, res);
      miss.headers.set('Cache-Control', 'no-store');
      return miss;
    }

    return env.ASSETS.fetch(new Request(new URL('/', url), request));
  },
};
