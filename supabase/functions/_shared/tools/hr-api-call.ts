// deno-lint-ignore-file no-explicit-any
/** Call an hr-api action AS the user, so hr-api's own role and self-service checks apply. */
export async function callHrApi(jwt: string, workspaceId: string, action: string, extra: Record<string, unknown> = {}): Promise<any> {
  try {
    const resp = await fetch(`${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/hr-api`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, workspace_id: workspaceId, ...extra }),
    });
    const bodyText = await resp.text();
    let parsed: any = {};
    try { parsed = bodyText ? JSON.parse(bodyText) : {}; } catch { parsed = { error: bodyText }; }
    if (!resp.ok) return { ok: false, status: resp.status, error: parsed?.error || `hr-api ${action} failed (${resp.status})` };
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, error: `hr-api ${action} call failed: ${(e as Error).message}` };
  }
}
