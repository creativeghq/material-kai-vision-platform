import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Loader2, RefreshCw, Users, AlertTriangle, PenLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/core/ui/button';
import { statusTone } from '@/utils/statusTone';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermissions } from '@/hooks/usePermissions';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { supabaseConfig } from '@/config/apis/supabaseConfig';
import { PlatformIcon, SOCIAL_PLATFORMS, platformLabel } from '@/components/core/icons/PlatformIcon';
import { Switch } from '@/components/core/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { platformHasReviews } from '@/config/socialPlatforms';

const SUPABASE_FUNCTIONS_URL = `${supabaseConfig.projectUrl}/functions/v1`;

interface SocialAccount {
  id: string;
  platform: string;
  handle: string | null;
  display_name: string | null;
  avatar_url: string | null;
  followers_count: number;
  is_active: boolean;
  last_synced_at: string | null;
  connected_at: string;
  website_id: string | null;
}

const DEFAULT_VOICE = '__workspace_default__';

function formatFollowers(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60)  return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)   return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const SocialAccountsTab: React.FC = () => {
  const { user } = useAuth();
  const { activeWorkspaceId: workspaceId } = useWorkspace();
  const { toast } = useToast();
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [websites, setWebsites] = useState<Array<{ id: string; url: string }>>([]);
  const [savingVoice, setSavingVoice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  // null = not asked yet; connecting needs the operator's Zernio key, so ask before offering Connect.
  const [configured, setConfigured] = useState<boolean | null>(null);
  const { isOperator } = usePermissions();
  // NULL publishes nothing — see `user_profiles.public_google_review_account_id`.
  const [publishedAccountId, setPublishedAccountId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    loadAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, workspaceId]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/zernio-api`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'config_status' }),
        });
        const json = await res.json();
        setConfigured(res.ok && json?.success ? Boolean(json.configured) : false);
      } catch {
        setConfigured(false);
      }
    })();
  }, [user]);

  // Zernio redirects the OAuth tab back here with ?connected=<platform>&accountId=<id>.
  // This tab shares the user's Supabase session, so we persist the account via the
  // edge function callback, then clean the URL.
  useEffect(() => {
    if (!user || !workspaceId) return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const accountId = params.get('accountId');

    // Zernio can come back with a failed selection step instead of an account; say so.
    const failure = params.get('error') || params.get('error_description');
    if (failure && !accountId) {
      toast({
        title: 'Could not finish connecting',
        description: failure.replace(/[_-]+/g, ' '),
        variant: 'destructive',
      });
      const clean = new URL(window.location.href);
      ['error', 'error_description', 'connected', 'platform', 'profileId'].forEach(k => clean.searchParams.delete(k));
      window.history.replaceState({}, '', clean.toString());
      return;
    }

    if (!connected || !accountId) return;

    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/zernio-api`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'callback',
            zernio_account_id: accountId,
            platform: connected,
            workspace_id: workspaceId,
          }),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => res.statusText);
          throw new Error(detail || `Connect failed (${res.status})`);
        }
        toast({ title: `${connected} connected` });
        await loadAccounts();
      } catch (err: any) {
        toast({ title: 'Could not finish connecting', description: err?.message ?? String(err), variant: 'destructive' });
      } finally {
        // Strip the Zernio OAuth params from the URL.
        const clean = new URL(window.location.href);
        ['connected', 'accountId', 'username', 'profileId', 'social_connected'].forEach(k => clean.searchParams.delete(k));
        window.history.replaceState({}, '', clean.toString());
      }
    })();
  }, [user, workspaceId]);

  const loadAccounts = async () => {
    setLoading(true);
    // Scoped to the ACTIVE workspace: an account belongs to the workspace it was connected into.
    let q = supabase
      .from('social_accounts')
      .select('*')
      .eq('user_id', user!.id)
      .eq('is_active', true);
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q.order('connected_at', { ascending: false });

    if (error) {
      toast({ title: 'Failed to load accounts', description: error.message, variant: 'destructive' });
    } else {
      setAccounts(data || []);
    }

    if (workspaceId) {
      const { data: sites } = await supabase.from('user_websites').select('id, url').eq('workspace_id', workspaceId).order('url');
      setWebsites(sites ?? []);
    }

    // A failed read keeps the last known value rather than reading as "off".
    const { data: prof, error: profErr } = await supabase
      .from('user_profiles')
      .select('public_google_review_account_id')
      .eq('user_id', user!.id)
      .maybeSingle();
    if (!profErr) setPublishedAccountId(prof?.public_google_review_account_id ?? null);

    setLoading(false);
  };

  const setVoice = async (accountId: string, value: string) => {
    const websiteId = value === DEFAULT_VOICE ? null : value;
    setSavingVoice(accountId);
    const { error } = await supabase.from('social_accounts').update({ website_id: websiteId }).eq('id', accountId);
    setSavingVoice(null);
    if (error) {
      toast({ title: 'Could not change the voice', description: error.message, variant: 'destructive' });
      return;
    }
    setAccounts((prev) => prev.map((a) => (a.id === accountId ? { ...a, website_id: websiteId } : a)));
    toast({ title: 'Voice updated', description: 'Drafts for this account now use that brand profile.' });
  };

  /** Publish (or stop publishing) one location's reviews on the user's public profile. */
  const togglePublished = async (accountId: string, next: boolean) => {
    setPublishing(accountId);
    const previous = publishedAccountId;
    // Only one location can be published at a time — the profile holds a single id, so turning
    // one on turns any other off. Said plainly below rather than discovered.
    setPublishedAccountId(next ? accountId : null);
    const { error } = await supabase.rpc('set_public_google_review_account', {
      p_account_id: next ? accountId : null,
    });
    setPublishing(null);
    if (error) {
      setPublishedAccountId(previous);
      toast({ title: 'Could not change this', description: error.message, variant: 'destructive' });
      return;
    }
    toast({
      title: next ? 'Shown on your public profile' : 'No longer shown on your public profile',
      description: next
        ? 'These Google reviews now appear on your profile, separately from reviews written here.'
        : undefined,
    });
  };

  const handleConnect = async (platform: string, reconnectAccountId?: string) => {
    if (!user) return;
    if (!workspaceId) {
      toast({ title: 'Workspace not found', description: 'Refresh the page and try again.', variant: 'destructive' });
      return;
    }
    setConnecting(reconnectAccountId ?? platform);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/zernio-api`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'connect',
          platform,
          workspace_id: workspaceId,
          ...(reconnectAccountId ? { reconnect_account_id: reconnectAccountId } : {}),
          // MUST land on this tab: it is what processes the ?connected=&accountId= callback.
          redirect_url: `${window.location.origin}${window.location.pathname}?tab=social-accounts`,
        }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Failed to get OAuth URL');

      // Open Zernio OAuth in a new tab
      window.open(result.oauth_url, '_blank', 'noopener,noreferrer');

      toast({
        title: `Connect ${platform}`,
        description: 'Complete the authorisation in the new tab, then refresh this page.',
      });
    } catch (err: any) {
      toast({ title: 'Connection failed', description: err.message, variant: 'destructive' });
    } finally {
      setConnecting(null);
    }
  };

  const handleDisconnect = async (accountId: string, platform: string) => {
    if (!confirm('Disconnect this account? Scheduled posts to it will not go out.')) return;
    setDisconnecting(accountId);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not authenticated');

      const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/zernio-api`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'disconnect', social_account_id: accountId }),
      });

      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Failed to disconnect');

      setAccounts(prev => prev.filter(a => a.id !== accountId));
      toast({ title: `${platform} disconnected` });
    } catch (err: any) {
      toast({ title: 'Failed to disconnect', description: err.message, variant: 'destructive' });
    } finally {
      setDisconnecting(null);
    }
  };

  const connectedPlatformIds = new Set(accounts.map(a => a.platform));

  if (loading) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="dashboard-card h-20 animate-pulse bg-muted/40" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">

      {/* Composing is Hermes's job; the link is checked against the catalog by toolkitCoverage.test.ts. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Social accounts</h3>
          <p className="text-xs text-muted-foreground">
            Connect the accounts you post from. Each person connects their own.
          </p>
        </div>
        <Button asChild size="sm" disabled={configured === false}>
          <Link to="/agent-hub?capability=social-post&quickstart=social:Publish%20a%20Post">
            <PenLine className="h-4 w-4" /> New Post
          </Link>
        </Button>
      </div>

      {configured === false && (
        <div className="dashboard-card flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning))]" />
          <div className="text-sm">
            <p className="font-medium">Social publishing isn&rsquo;t switched on yet</p>
            <p className="text-muted-foreground mt-1">
              Connecting an account needs the platform&rsquo;s Zernio credentials, which aren&rsquo;t set.
              {isOperator
                ? ' Add them on the module settings page, then register event delivery there too.'
                : ' Ask your administrator to finish the setup — nothing here will work until then.'}
            </p>
            {isOperator && (
              <Link
                to="/admin/modules/social-media/settings"
                className="mt-2 inline-block text-sm underline underline-offset-2"
              >
                Open Social Media settings
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Connected accounts */}
      {accounts.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium text-muted-foreground">Connected</h3>
          {accounts.map(account => {
            const label = platformLabel(account.platform);
            const canPublish = platformHasReviews(account.platform);
            return (
              <div key={account.id} className="dashboard-card">
              <div className="flex items-center gap-4">
                <PlatformIcon platform={account.platform} className="h-6 w-6 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-sm">{label}</p>
                    <span className={`text-xs capitalize ${statusTone('connected')}`}>
                      Connected
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {account.handle ? `@${account.handle}` : account.display_name ?? '—'}
                    {account.followers_count > 0 && (
                      <span className="ml-2 inline-flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        {formatFollowers(account.followers_count)}
                      </span>
                    )}
                    <span className="ml-2">· synced {timeAgo(account.last_synced_at)}</span>
                  </p>
                </div>
                <Button
                  variant="outline" size="sm" title="Sign in again to this same account. Another account is refused."
                  onClick={() => handleConnect(account.platform, account.id)} disabled={connecting === account.id}
                >
                  {connecting === account.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  Connect Again
                </Button>
                <Button aria-label="Delete"
                  variant="outline"
                  size="sm"
                  className="text-destructive border-destructive/30 hover:bg-destructive/10"
                  onClick={() => handleDisconnect(account.id, label)}
                  disabled={disconnecting === account.id}
                >
                  {disconnecting === account.id
                    ? <Loader2 className="h-3 w-3 animate-spin" />
                    : <Trash2 className="h-3 w-3" />}
                </Button>
              </div>

              {websites.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Writes in the voice of</p>
                    <p className="text-xs text-muted-foreground">The brand profile drafts for this account use.</p>
                  </div>
                  <Select
                    value={account.website_id ?? DEFAULT_VOICE}
                    onValueChange={(v) => setVoice(account.id, v)}
                    disabled={savingVoice === account.id}
                  >
                    <SelectTrigger className="w-64" aria-label={`Voice for ${label}`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={DEFAULT_VOICE}>Workspace Default</SelectItem>
                      {websites.map((w) => <SelectItem key={w.id} value={w.id}>{w.url.replace(/^https?:\/\//, '')}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* Publishing a place's reviews on a personal profile is a disclosure, so it is an
                  explicit choice that defaults to off — never something connecting an account
                  does on the owner's behalf. */}
              {canPublish && (
                <div className="mt-3 flex items-start justify-between gap-4 border-t border-hairline pt-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Show these reviews on my public profile</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      They appear in their own section, clearly marked as Google reviews, and are
                      never mixed into the rating clients leave here.
                      {publishedAccountId && publishedAccountId !== account.id && (
                        // The opt-in is per USER and this list is per WORKSPACE, so the location
                        // currently published may be one connected in a workspace that is not the
                        // active one — in which case no toggle here is on and the replacement
                        // would otherwise be silent. Say it either way; naming the other location
                        // is not possible from this read.
                        <>
                          {' '}Another Google location is published on your profile right now
                          {accounts.some((a) => a.id === publishedAccountId)
                            ? ''
                            : ', connected in a different workspace'}
                          {' '}— turning this on replaces it.
                        </>
                      )}
                    </p>
                  </div>
                  <Switch
                    checked={publishedAccountId === account.id}
                    disabled={publishing === account.id}
                    onCheckedChange={(next) => togglePublished(account.id, next)}
                    aria-label="Show these reviews on my public profile"
                  />
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}

      {/* Available platforms to connect */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium text-muted-foreground">
          {accounts.length > 0 ? 'Add another account' : 'Connect an account'}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SOCIAL_PLATFORMS.filter(p => !connectedPlatformIds.has(p.id)).map(platform => (
            <div key={platform.id} className="dashboard-card flex items-center gap-3">
              <PlatformIcon platform={platform.id} className="h-6 w-6 shrink-0" />
              <div className="flex-1">
                <p className="font-medium text-sm">{platform.label}</p>
                <p className="text-xs text-muted-foreground">Not connected</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleConnect(platform.id)}
                disabled={connecting === platform.id}
              >
                {connecting === platform.id
                  ? <Loader2 className="h-3 w-3 animate-spin mr-1" />
                  : <Plus className="h-3 w-3" />}
                Connect
              </Button>
            </div>
          ))}
        </div>

        {SOCIAL_PLATFORMS.every(p => connectedPlatformIds.has(p.id)) && (
          <p className="text-sm text-muted-foreground text-center py-4">
            All platforms connected! 🎉
          </p>
        )}
      </div>

      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={loadAccounts}
      >
        <RefreshCw className="h-3 w-3" />
        Refresh
      </Button>
    </div>
  );
};
