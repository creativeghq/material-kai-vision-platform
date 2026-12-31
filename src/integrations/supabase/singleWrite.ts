const ONE_ROW_BY: Record<string, string> = {
  finance_settings: 'workspace_id',
  user_profiles: 'user_id',
  system_settings: 'setting_key',
  email_settings: 'setting_key',
  modules: 'slug',
};

export const NOTHING_CHANGED = 'Nothing was changed. This record no longer exists, was changed since you opened it, or you do not have permission.';

export function isSingleRowWrite(url: string, method: string, headers: Headers): boolean {
  if (method !== 'PATCH' && method !== 'DELETE') return false;
  if (/return=representation/.test(headers.get('prefer') ?? '')) return false;
  const [path, query = ''] = url.split('?');
  const table = path.split('/rest/v1/')[1];
  if (!table) return false;
  const filters = [...new URLSearchParams(query)].filter(([k]) => k !== 'columns' && k !== 'select');
  const key = filters.some(([k]) => k === 'id') ? 'id' : ONE_ROW_BY[table];
  return !!key && filters.some(([k]) => k === key)
    && filters.every(([, v]) => v.startsWith('eq.'));
}

export function withRowCount(headers: Headers): Headers {
  const asked = headers.get('prefer');
  headers.set('prefer', [asked, asked?.includes('count=') ? null : 'count=exact'].filter(Boolean).join(','));
  return headers;
}

export function refuseEmptyWrite(res: Response): Response {
  if (!res.ok || !/\/0$/.test(res.headers.get('content-range') ?? '')) return res;
  const body = { code: 'NOTHING_CHANGED', message: NOTHING_CHANGED, details: null, hint: null };
  return new Response(JSON.stringify(body), { status: 404, headers: { 'content-type': 'application/json' } });
}
