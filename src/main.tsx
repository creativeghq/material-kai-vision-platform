import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import './index.css';
import { reportRefusedCopies } from './utils/clipboardNotice';
import { initializeGlobalErrorHandlers } from './utils/globalErrorHandler';
import { NOISE_PATTERNS, isNoiseMessage, rebuildConsoleMessage } from './utils/sentryConsoleMessage';

function tolerateTranslatedDom(): void {
  if (typeof Node !== 'function' || !Node.prototype) return;
  const origRemove = Node.prototype.removeChild;
  Node.prototype.removeChild = function removeChild<T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return origRemove.call(this, child) as T;
  };
  const origInsert = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function insertBefore<T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return origInsert.call(this, node, null) as T;
    return origInsert.call(this, node, ref) as T;
  };
}
tolerateTranslatedDom();
reportRefusedCopies();

// Initialize global error handlers (sends errors to backend database)
initializeGlobalErrorHandlers();

// Auto-recover from stale chunk references. After a new deploy the hashed chunk
// filenames change; a browser still holding the previous index.html will 404 on a lazy
// import ("Failed to fetch dynamically imported module") and otherwise hit the
// critical error boundary. Reload once to pull the fresh index + chunks. The 5-minute
// guard prevents a reload loop if the failure is genuine (not a stale deploy).
window.addEventListener('vite:preloadError', (e) => {
  try {
    const last = Number(sessionStorage.getItem('mk-chunk-reload-at') || 0);
    if (Date.now() - last < 300000) return;
    sessionStorage.setItem('mk-chunk-reload-at', String(Date.now()));
    e.preventDefault();
    window.location.reload();
  } catch {
    window.location.reload();
  }
});

// Sentry loads as its own chunk; errors thrown before it is ready are queued and replayed.
const earlySentryErrors: unknown[] = [];
const queueEarlyError = (e: ErrorEvent) => { earlySentryErrors.push(e.error ?? e.message); };
const queueEarlyRejection = (e: PromiseRejectionEvent) => { earlySentryErrors.push(e.reason); };
window.addEventListener('error', queueEarlyError);
window.addEventListener('unhandledrejection', queueEarlyRejection);

void import('@sentry/react')
  .then((Sentry) => {
    Sentry.init({
      dsn: 'https://3f930a475eb29d63b5e78b1ebabaef78@o4509716458045440.ingest.de.sentry.io/4510301517316176',
      // A dev event is an agent driving localhost, and it files REAL issues beside production.
      // DEV, not MODE: a built preview is a real build. See tests/unit/sentryReporting.test.ts.
      // A scripted browser is a test run; the smoke job fails by itself, so it files nothing here.
      enabled: !import.meta.env.DEV && !navigator.webdriver,
      sendDefaultPii: true,
      tracePropagationTargets: ['localhost', /^https:\/\/materialshub\.gr/, /^https:\/\/.*\.materialshub\.gr/],
      // Production: sample 10% of transactions to reduce overhead (~50-100ms per page)
      tracesSampleRate: import.meta.env.MODE === 'production' ? 0.1 : 1.0,
      profilesSampleRate: import.meta.env.MODE === 'production' ? 0.1 : 1.0,
      // Capture Replay for 10% of all sessions,
      // plus for 100% of sessions with an error
      replaysSessionSampleRate: 0.1,
      replaysOnErrorSampleRate: 1.0,
      // Only the CHEAP integrations start eagerly. Browser tracing and session replay are the two
      // heavy ones and neither is needed to capture an error — they are added after first paint,
      // below. vendor-sentry was 135 KiB gzip / 406 KiB raw, the largest chunk in the initial payload
      // and bigger than React itself (59 KiB), loading on every page including anonymous ones
      // (/, /tools/*, /quote/:id, /storefront).
      integrations: [
        Sentry.captureConsoleIntegration({
          levels: ['error', 'assert'],
        }),

        // 401-404, 409, 422 and 503 are answers the screen shows the user (no access, no credit,
        // not found, already done, refused input, busy), not bugs.
        Sentry.httpClientIntegration({
          failedRequestStatusCodes: [[400, 400], [405, 408], [410, 421], [423, 499], [500, 502], [504, 599]],
        }),
      ],

      // Environment tracking
      environment: import.meta.env.MODE,

      // Automatically capture unhandled errors and promise rejections
      beforeSend(event, hint) {
        const ex = (hint?.originalException ?? hint?.syntheticException) as
          | { name?: string; message?: string }
          | undefined;

        // Drop Supabase auth refresh-token noise. Happens whenever a session
        // expires; the SDK retries silently and the UI redirects to /login.
        // Not a bug, not actionable — just fills the dashboard.
        const message = ex?.message ?? event.message ?? '';
        if (
          ex?.name === 'AuthApiError' &&
          typeof message === 'string' &&
          /Refresh Token Not Found|Invalid Refresh Token/i.test(message)
        ) {
          return null;
        }

        // A wrong password or an expired code is a 400 from the sign-in server.
        if (/\/auth\/v1\//.test(event.request?.url ?? '') && / 4\d\d$/.test(event.exception?.values?.[0]?.value ?? '')) {
          return null;
        }

        // A console event's title is the arguments joined with String(), so an error object lands as
        // "[object Object]" — unreadable, and invisible to `ignoreErrors`, which matches the title.
        // The reason is on the event already, under extra.arguments; put it back in the title, then
        // re-apply the noise list by hand: the SDK's own title filter has already run by now.
        if (event.logger === 'console') {
          const rebuilt = rebuildConsoleMessage((event.extra as { arguments?: unknown } | undefined)?.arguments);
          if (rebuilt) {
            if (isNoiseMessage(rebuilt)) return null;
            event.message = rebuilt;
            if (event.logentry) event.logentry.message = rebuilt;
          }
        }

        return event;
      },

      // Not actionable: browser extensions, network conditions, layout-observer chatter and expired
      // sessions the SDK already retries. One list, shared with the console-title check above.
      ignoreErrors: [...NOISE_PATTERNS],
    });
    window.removeEventListener('error', queueEarlyError);
    window.removeEventListener('unhandledrejection', queueEarlyRejection);
    for (const err of earlySentryErrors.splice(0)) Sentry.captureException(err);
    scheduleHeavySentryIntegrations();
  })
  .catch(() => {});

// Register the PWA service worker so the app is installable to the home screen
// (Chrome/Edge require an SW with a fetch handler to fire `beforeinstallprompt`).
// Production only — the dev server runs its own SW/HMR machinery and a stale
// pass-through worker just adds noise locally.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Auto-update: when a new deploy's service worker activates and claims the
  // page, reload once into the fresh build so mobile clients are never stuck on
  // a stale version. Guarded so it ONLY fires for a real update (the page was
  // already controlled by a worker) and never loops or reloads on first install.
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Non-fatal: install-to-home-screen is a progressive enhancement.
    });
  });
}

const container = document.getElementById('root');
if (!container) throw new Error('Root element not found');

const root = createRoot(container);
root.render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Answers the boot watchdog in index.html, which treats an empty #root as a dead
// bundle and purges the client once. Reaching this line means the bundle evaluated,
// so the one-shot guard is released too — a client that recovers today must still be
// able to recover from a different fault tomorrow.
(window as unknown as { __mkBooted?: boolean }).__mkBooted = true;
try {
  sessionStorage.removeItem('mk-boot-recovered');
  // The network-fault retry is released for the same reason: a client that recovers from one
  // half-propagated deploy must still get its free reload the next time a chunk goes missing.
  sessionStorage.removeItem('mk-boot-retried');
} catch {
  /* storage blocked — the watchdog falls back to its visible panel */
}

/** Attach the HEAVY Sentry integrations after first paint. */
function attachHeavySentryIntegrations() {
  void import('@sentry/react')
    .then(({ browserTracingIntegration, replayIntegration, addIntegration }) => {
      addIntegration(browserTracingIntegration());
      addIntegration(replayIntegration({ maskAllText: false, blockAllMedia: false }));
    })
    .catch(() => {
      // Non-fatal: tracing and replay are diagnostics. Error reporting is already live and
      // unaffected, so a failure here must never surface to the user.
    });
}

function scheduleHeavySentryIntegrations() {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(attachHeavySentryIntegrations, { timeout: 5000 });
  } else {
    window.setTimeout(attachHeavySentryIntegrations, 2000);
  }
}
