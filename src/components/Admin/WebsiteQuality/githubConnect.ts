import type { GithubStatus } from '@/services/websiteQualityService';

const STATE_KEY = 'website-github-state';

export const appManifest = (origin: string) => ({
  name: `Website Quality ${Math.random().toString(36).slice(2, 7)}`,
  url: origin,
  hook_attributes: { url: `${origin}/unused`, active: false },
  redirect_url: `${origin}/admin/website-quality?tab=runs`,
  public: false,
  default_permissions: { actions: 'write', contents: 'write', pull_requests: 'write', metadata: 'read' },
  default_events: [],
});

/** GitHub takes the manifest only as a form the person's own browser posts. */
export function startGithubConnect(status: GithubStatus) {
  const state = crypto.randomUUID();
  sessionStorage.setItem(STATE_KEY, state);
  const form = document.createElement('form');
  form.method = 'post';
  form.action = `https://github.com/organizations/${encodeURIComponent(status.owner)}/settings/apps/new?state=${state}`;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'manifest';
  field.value = JSON.stringify(appManifest(window.location.origin));
  form.appendChild(field);
  document.body.appendChild(form);
  form.submit();
}

export function takeGithubCode(params: URLSearchParams): string | null {
  const code = params.get('code');
  const state = params.get('state');
  const mine = sessionStorage.getItem(STATE_KEY);
  if (!code || !state || state !== mine) return null;
  sessionStorage.removeItem(STATE_KEY);
  return code;
}
