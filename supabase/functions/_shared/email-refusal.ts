export interface EmailRefusal { status: number; error: string; code?: string }

/** `functions.invoke` keeps a refusal's reason in an unread body. Null when the email was sent. */
export async function emailRefusal(dispatch: unknown, error: unknown): Promise<EmailRefusal | null> {
  const sent = dispatch as { success?: boolean; error?: string; code?: string } | null;
  if (!error && sent?.success) return null;
  const ctx = (error as { context?: { status?: number; json?: () => Promise<unknown> } } | null)?.context;
  const said = (typeof ctx?.json === 'function' ? await ctx.json().catch(() => null) : sent) as { error?: string; code?: string } | null;
  const code = said?.code;
  return {
    status: code === 'workspace_sender_required' ? 503 : ctx?.status === 429 ? 429 : 502,
    error: said?.error ?? 'The email could not be sent.',
    ...(code ? { code } : {}),
  };
}
