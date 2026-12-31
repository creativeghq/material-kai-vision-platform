/** What the WhatsApp screens read. */
import { jsonResponse } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { zernioApi } from '../../_shared/zernio.ts';
import { resolveChannel } from '../lib/channels.ts';
import { parseRangeBound, summariseMessagingLogs, type AnalyticsLogRow } from '../lib/analytics.ts';
import type { Action } from '../lib/context.ts';

export const channels: Action = async ({ supabaseClient, readScopeWorkspaceIds }) => {
  const chScope = await readScopeWorkspaceIds();
  if (chScope && chScope.length === 0) return jsonResponse({ channels: [] });
  let chQuery = supabaseClient
    .from('messaging_channels').select('*')
    .eq('channel_type', 'whatsapp');
  if (chScope) chQuery = chQuery.in('workspace_id', chScope);
  const { data, error } = await chQuery.order('is_default', { ascending: false });
  if (error) throw error;
  return jsonResponse({ channels: data });
};

export const templates: Action = async ({ supabaseClient, readScopeWorkspaceIds }) => {
  const tplScope = await readScopeWorkspaceIds();
  if (tplScope && tplScope.length === 0) return jsonResponse({ templates: [] });
  let tplQuery = supabaseClient
    .from('messaging_templates').select('*')
    .eq('channel_type', 'whatsapp')
    .order('name', { ascending: true });
  if (tplScope) tplQuery = tplQuery.in('workspace_id', tplScope);
  const { data, error } = await tplQuery;
  if (error) throw error;
  return jsonResponse({ templates: data });
};

export const logs: Action = async ({ supabaseClient, requestBody, readScopeWorkspaceIds }) => {
  const logScope = await readScopeWorkspaceIds();
  if (logScope && logScope.length === 0) return jsonResponse({ logs: [], total: 0 });
  const limit = Math.min(Math.max(Number(requestBody.limit) || 50, 1), 1000);
  const offset = Math.max(Number(requestBody.offset) || 0, 0);
  const { status } = requestBody;
  let query = supabaseClient
    .from('messaging_logs').select('*', { count: 'exact' })
    .eq('channel_type', 'whatsapp')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (logScope) query = query.in('workspace_id', logScope);
  if (status) query = query.eq('status', status);
  const { data, count, error } = await query;
  if (error) throw error;
  return jsonResponse({ logs: data, total: count });
};

export const analytics: Action = async ({ supabaseClient, requestBody, readScopeWorkspaceIds }) => {
  const anScope = await readScopeWorkspaceIds();
  const range = requestBody.dateRange ?? {};
  const start = parseRangeBound(range.start ?? requestBody.startDate, false) ?? new Date(Date.now() - 30 * 86400000);
  const end = parseRangeBound(range.end ?? requestBody.endDate, true) ?? new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    throw new HttpError(400, 'dateRange needs a valid start and end, with start before end');
  }
  const timeZone = typeof requestBody.timeZone === 'string' ? requestBody.timeZone : 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
  } catch {
    throw new HttpError(400, `Unknown timeZone: ${timeZone}`);
  }

  const rows: AnalyticsLogRow[] = [];
  if (!anScope || anScope.length > 0) {
    for (let from = 0; ; from += 1000) {
      let anQuery = supabaseClient
        .from('messaging_logs').select('status, cost, currency, created_at')
        .eq('channel_type', 'whatsapp')
        .gte('created_at', start.toISOString()).lte('created_at', end.toISOString())
        .order('id').range(from, from + 999);
      if (anScope) anQuery = anQuery.in('workspace_id', anScope);
      const { data, error } = await anQuery;
      if (error) throw error;
      rows.push(...((data ?? []) as AnalyticsLogRow[]));
      if (!data || data.length < 1000) break;
    }
  }
  return jsonResponse({
    from: start.toISOString(),
    to: end.toISOString(),
    timeZone,
    ...summariseMessagingLogs(rows, timeZone),
  });
};

export const inboxAnalytics: Action = async ({ supabaseClient, requestBody, readScopeWorkspaceIds }) => {
  const { from, fromDate, toDate } = requestBody;
  const channel = await resolveChannel(supabaseClient, await readScopeWorkspaceIds(), from);
  if (!channel?.zernio_account_id) throw new HttpError(409, 'No WhatsApp channel configured');

  // Zernio requires fromDate and caps the range at 365 days.
  const start = fromDate || new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const qs = new URLSearchParams({ fromDate: start, accountId: channel.zernio_account_id });
  if (toDate) qs.set('toDate', toDate);

  const [volume, responseTime] = await Promise.allSettled([
    zernioApi('GET', `/analytics/inbox/volume?${qs.toString()}`),
    zernioApi('GET', `/analytics/inbox/response-time?${qs.toString()}`),
  ]);

  return jsonResponse({
    success: true,
    from: start,
    to: toDate ?? null,
    volume: volume.status === 'fulfilled' ? volume.value : null,
    responseTime: responseTime.status === 'fulfilled' ? responseTime.value : null,
    errors: [volume, responseTime]
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => String(r.reason)),
  });
};

export const accountInfo: Action = async ({ supabaseClient, requestBody, readScopeWorkspaceIds }) => {
  const channel = await resolveChannel(supabaseClient, await readScopeWorkspaceIds(), requestBody.from);
  if (!channel?.zernio_account_id) return jsonResponse({});
  try {
    const data = await zernioApi('GET', `/whatsapp/number-info?accountId=${encodeURIComponent(channel.zernio_account_id)}`);
    return jsonResponse(data);
  } catch {
    return jsonResponse({});
  }
};
