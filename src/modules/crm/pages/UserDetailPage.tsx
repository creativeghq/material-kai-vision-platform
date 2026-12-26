import React, { useId, useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Mail,
  Shield,
  CreditCard,
  Calendar,
  User,
  Save,
  Edit2,
  Key,
  FileText,
  Building2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { UserAvatar } from '@/components/core/ui/UserAvatar';
import { CollapsibleCard } from '@/components/business/crm/CollapsibleCard';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Badge } from '@/components/core/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import { useToast } from '@/hooks/use-toast';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { usersAPI, contactsAPI } from '@/services/crm.service';
import { supabase } from '@/integrations/supabase/client';
import { AdminRoleUpgradeRequestsPanel } from '@/modules/crm/components/AdminRoleUpgradeRequestsPanel';
import { PROFESSIONAL_TYPE_LABELS } from '@/lib/materialCategories';
import { roleLabel } from '@/modules/crm/crmConstants';
import { crmCategoriesService } from '@/services/crmCategoriesService';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';

interface UserProfile {
  id: string;
  user_id: string;
  email: string;
  role_id?: string;
  subscription_tier?: string;
  status?: string;
  professional_type?: string | null;
  credits?: number;
  created_at: string;
  roles?: { id: string; name: string; level: number };
  user_profiles?: {
    full_name?: string;
    avatar_url?: string;
    phone?: string;
    company?: string;
    job_title?: string;
  };
}

interface AIUsageLog {
  id: string;
  operation_type: string;
  model_name: string;
  input_tokens: number;
  output_tokens: number;
  raw_cost_usd?: number;
  billed_cost_usd: number;
  credits_debited: number;
  created_at: string;
}

interface AIUsageTotals {
  total_calls: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_raw_cost_usd: number;
  total_billed_cost_usd: number;
  total_credits_debited: number;
}

interface ModelUsage {
  model: string;
  calls: number;
  cost: number;
  credits: number;
}

const AIUsageTab: React.FC<{ userId: string }> = ({ userId }) => {
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<AIUsageLog[]>([]);
  const [totals, setTotals] = useState<AIUsageTotals | null>(null);
  const [byModel, setByModel] = useState<ModelUsage[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const fetchAIUsage = async () => {
      try {
        setLoading(true);
        setLoadError(null);
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setLoadError('Not signed in'); return; }

        const response = await fetch(
          `${process.env.SUPABASE_URL}/functions/v1/crm-api/users/${userId}/ai-usage`,
          {
            headers: {
              Authorization: `Bearer ${session.access_token}`,
            },
          },
        );

        const contentType = response.headers.get('content-type') || '';
        const result = contentType.includes('application/json') ? await response.json() : null;
        if (!response.ok || !result?.data?.totals) {
          setLoadError(result?.error || `HTTP ${response.status}`);
          return;
        }
        setUsage(result.data.usage || []);
        setTotals(result.data.totals);
        setByModel(result.data.byModel || []);
      } catch (error) {
        console.error('Error fetching AI usage:', error);
        setLoadError((error as Error).message);
      } finally {
        setLoading(false);
      }
    };

    fetchAIUsage();
  }, [userId]);

  if (loading) {
    return (
      <Card>
        <CardContent className="py-8">
          <div className="text-center text-muted-foreground">Loading AI usage data...</div>
        </CardContent>
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-amber-800 dark:text-amber-400">
          Could not load AI usage: {loadError}. Cost and call counts are unknown, not zero.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="text-2xl font-bold text-emerald-600">
              {totals ? `$${Number(totals.total_billed_cost_usd).toFixed(4)}` : '—'}
            </div>
            <p className="text-xs text-muted-foreground">Total AI Cost (Billed)</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-2xl font-bold text-blue-600">
              {totals ? Number(totals.total_credits_debited).toFixed(2) : '—'}
            </div>
            <p className="text-xs text-muted-foreground">Credits Used</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-2xl font-bold">{totals ? totals.total_calls : '—'}</div>
            <p className="text-xs text-muted-foreground">Total API Calls</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-2xl font-bold">
              {totals ? formatNumber(Number(totals.total_input_tokens) + Number(totals.total_output_tokens)) : '—'}
            </div>
            <p className="text-xs text-muted-foreground">Total Tokens</p>
          </CardContent>
        </Card>
      </div>

      {/* Usage by Model */}
      {byModel.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Usage by Model</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {byModel.map((m) => (
                <div key={m.model} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                  <div>
                    <p className="font-medium text-sm">{m.model}</p>
                    <p className="text-xs text-muted-foreground">{m.calls} calls</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-emerald-600">${(m.cost ?? 0).toFixed(4)}</p>
                    <p className="text-xs text-muted-foreground">{(m.credits ?? 0).toFixed(2)} credits</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Recent Usage Logs */}
      <Card>
        <CardHeader>
          <CardTitle>Recent AI Operations</CardTitle>
          <p className="text-xs text-muted-foreground">The latest operations only. The totals above cover every operation ever logged for this user.</p>
        </CardHeader>
        <CardContent>
          {usage.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <FileText className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>No AI usage recorded yet</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {usage.slice(0, 20).map((log) => (
                <div key={log.id} className="flex items-center justify-between p-3 bg-muted/20 rounded-lg text-sm">
                  <div>
                    <p className="font-medium">{log.operation_type}</p>
                    <p className="text-xs text-muted-foreground">
                      {log.model_name} • {log.input_tokens + log.output_tokens} tokens
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-emerald-600">
                      ${(log.billed_cost_usd || 0).toFixed(6)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(log.created_at, { withTime: true })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

interface Role {
  id: string;
  name: string;
  level: number;
}

interface LinkedContact {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  company?: string;
}

/**
 * User Detail Page
 * Full page view for managing a platform user with comprehensive information
 */
export const UserDetailPage: React.FC = () => {
  const uid = useId();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [linkedContact, setLinkedContact] = useState<LinkedContact | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Editable fields
  const [roleId, setRoleId] = useState('');
  const [subscriptionTier, setSubscriptionTier] = useState('free');
  const [status, setStatus] = useState('active');
  const [credits, setCredits] = useState(0);

  useEffect(() => {
    if (id) {
      loadData();
    }
  }, [id]);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    // Roles + the user gate the first paint; the linked contact loads on its own
    // (separate effect) so a slow second round-trip never holds the whole page on
    // the "Loading…" screen.
    try {
      await Promise.all([loadRoles(), loadUser()]);
    } catch (err) {
      console.error('Error loading data:', err);
    } finally {
      setLoading(false);
    }
  };

  // Linked CRM contact loads independently — never blocks the main page paint.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    contactsAPI.getContactByUserId(id)
      .then((r) => { if (!cancelled) setLinkedContact(r?.data ?? null); })
      .catch(() => { if (!cancelled) setLinkedContact(null); });
    return () => { cancelled = true; };
  }, [id]);

  const loadRoles = async () => {
    try {
      const { data, error } = await supabase
        .from('roles')
        .select('id, name, level')
        .order('level', { ascending: true });

      if (error) throw error;
      setRoles(data || []);
      return data || [];
    } catch (error) {
      console.error('Error loading roles:', error);
      return [];
    }
  };

  const loadUser = async () => {
    if (!id) return;
    try {
      const response = await usersAPI.getUser(id);
      // Handle both response.data and direct response formats
      const userData = response.data || response;

      if (!userData) {
        setError('User not found');
        return;
      }

      setUser(userData);

      // Set editable fields from the user data
      setRoleId(userData.role_id || '');
      setSubscriptionTier(userData.subscription_tier || 'free');
      setStatus(userData.status || 'active');
      setCredits(userData.credits || 0);
    } catch (err: any) {
      console.error('Error loading user:', err);
      setError(err.message || 'Failed to load user details');
      toast({
        title: 'Error',
        description: err.message || 'Failed to load user details',
        variant: 'destructive',
      });
    }
  };

  /**
   * Inline-save an admin classification field on user_profiles. Optimistic
   * update + revert on failure. After professional_type changes we also
   * trigger the auto-sync RPC so the user's crm_categories membership picks
   * up the new value immediately (the resync is otherwise only run from the
   * Categories admin page).
   */
  const patchInlineUser = async (updates: { role_id?: string; status?: string; professional_type?: string | null }) => {
    if (!user || !id) return;
    let snapshot: UserProfile | null = null;
    setUser((prev) => { snapshot = prev; return prev ? { ...prev, ...updates } : prev; });
    try {
      await usersAPI.updateUser(id, updates);
      if ('professional_type' in updates) {
        try { await crmCategoriesService.resyncAuto(); } catch (e) {
          console.warn('Category auto-resync after professional_type change failed:', e);
        }
      }
    } catch (error) {
      console.error('Inline patch failed:', error);
      if (snapshot) setUser(snapshot);
      toast({
        title: 'Could not save',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    }
  };

  const handleSave = async () => {
    if (!user || !id) return;

    try {
      setSaving(true);

      // Update user profile
      await usersAPI.updateUser(id, {
        role_id: roleId,
        subscription_tier: subscriptionTier,
        status: status,
      });

      // Update credits if changed
      if (credits !== user.credits) {
        // Checked (#389). This is a CREDIT BALANCE: a silently-refused upsert showed the
        // admin a success toast while the user's balance stayed where it was.
        const { error: creditsError } = await supabase
          .from('user_credits')
          .upsert({
            user_id: id,
            balance: credits,
          }, {
            onConflict: 'user_id',
          });
        if (creditsError) throw creditsError;
      }

      toast({
        title: 'Success',
        description: 'User updated successfully',
      });
      setEditing(false);
      await loadUser();
    } catch (error) {
      console.error('Error saving user:', error);
      toast({
        title: 'Error',
        description: 'Failed to save user',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async () => {
    if (!user?.email) return;

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(user.email, {
        redirectTo: `${window.location.origin}/auth?reset=true`,
      });

      if (error) throw error;

      toast({
        title: 'Success',
        description: 'Password reset email sent',
      });
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to send reset email',
        variant: 'destructive',
      });
    }
  };

  const getStatusBadge = (userStatus: string) => {
    const statusConfig: Record<string, { className: string }> = {
      active: { className: 'bg-green-100 text-green-800' },
      inactive: { className: 'bg-gray-100 text-gray-800' },
      suspended: { className: 'bg-red-100 text-red-800' },
    };
    const config = statusConfig[userStatus] || statusConfig.inactive;
    return <Badge className={config.className}>{userStatus}</Badge>;
  };

  if (loading) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={User}
          title="Loading..."
          description="Fetching user details"
          badge="CRM"
        />
        <div className="p-6">
          <Button variant="ghost" onClick={() => navigate('/crm?tab=users')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to CRM
          </Button>
          <div className="text-center py-12">Loading user details...</div>
        </div>
      </div>
    );
  }

  if (error || !user) {
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={User}
          title="User Not Found"
          description={error || 'The requested user could not be found'}
          badge="CRM"
        />
        <div className="p-6">
          <Button variant="ghost" onClick={() => navigate('/crm?tab=users')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to CRM
          </Button>
          {error && (
            <div className="mt-4 p-4 bg-red-50 text-red-700 rounded-lg">
              <p className="font-medium">Error Details:</p>
              <p className="text-sm">{error}</p>
              <p className="text-xs mt-2 text-muted-foreground">User ID: {id}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <GlobalAdminHeader icon={User}
        title={user.email}
        description={`User Details • ${user.roles?.name || 'No role'}`}
        badge="CRM"
      />

      <div className="p-3 sm:p-6 space-y-6">
        {/* Header Actions */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Button variant="ghost" onClick={() => navigate('/crm?tab=users')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to CRM
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={handleResetPassword}>
              <Key className="h-4 w-4 mr-2" />
              Reset password
            </Button>
            {editing ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setEditing(false);
                    loadUser();
                  }}
                >
                  Cancel
                </Button>
                <Button onClick={handleSave} disabled={saving}>
                  <Save className="h-4 w-4 mr-2" />
                  {saving ? 'Saving...' : 'Save Changes'}
                </Button>
              </>
            ) : (
              <Button onClick={() => setEditing(true)}>
                <Edit2 className="h-4 w-4 mr-2" />
                Edit user
              </Button>
            )}
          </div>
        </div>

        {/* Main Content */}
        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="w-full h-auto flex-wrap justify-start gap-2 bg-transparent p-0">
            <TabsTrigger value="overview">
              <User className="h-4 w-4 mr-2" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="subscription">
              <CreditCard className="h-4 w-4 mr-2" />
              Subscription & Credits
            </TabsTrigger>
            <TabsTrigger value="ai-usage">
              <FileText className="h-4 w-4 mr-2" />
              AI Usage
            </TabsTrigger>
          </TabsList>

          {/* Overview Tab */}
          <TabsContent value="overview" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* User Information — open by default */}
              <CollapsibleCard title="User Information" icon={User} defaultOpen contentClassName="space-y-4">
                  <div>
                    <span className="text-sm font-semibold leading-none text-foreground">Email</span>
                    <div className="flex items-center gap-2 mt-1 p-2 bg-muted/30 rounded-lg">
                      <Mail className="h-4 w-4 text-muted-foreground" />
                      <span className="font-medium">{user.email}</span>
                    </div>
                  </div>
                  {user.user_profiles?.full_name && (
                    <div>
                      <span className="text-sm font-semibold leading-none text-foreground">Full Name</span>
                      <div className="flex items-center gap-2 mt-1 p-2 bg-muted/30 rounded-lg">
                        <UserAvatar
                          userId={user.user_id}
                          name={user.user_profiles.full_name}
                          className="h-6 w-6"
                          fallbackClassName="text-[10px]"
                          fallback={<User className="h-4 w-4 text-muted-foreground" />}
                        />
                        <span className="font-medium">{user.user_profiles.full_name}</span>
                      </div>
                    </div>
                  )}
                  <div>
                    <span className="text-sm font-semibold leading-none text-foreground">User ID</span>
                    <div className="mt-1 p-2 bg-muted/30 rounded-lg overflow-x-auto">
                      <code className="text-xs break-all">{user.user_id}</code>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor={`${uid}-status`}>Status</Label>
                    {editing ? (
                      <Select value={status || 'active'} onValueChange={setStatus}>
                        <SelectTrigger id={`${uid}-status`} className="mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="inactive">Inactive</SelectItem>
                          <SelectItem value="suspended">Suspended</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <div className="mt-1">{getStatusBadge(status || user.status || 'active')}</div>
                    )}
                  </div>
                  <div>
                    <span className="text-sm font-semibold leading-none text-foreground">Created</span>
                    <div className="flex items-center gap-2 mt-1 text-sm text-muted-foreground">
                      <Calendar className="h-4 w-4" />
                      {formatDate(user.created_at, { withTime: true })}
                    </div>
                  </div>

                  {/* Role & classification moved in here (mirrors the business page,
                      where Role lives inside Company Information). Both inline-editable;
                      Professional type drives the auto-synced CRM category. */}
                  <div className="pt-4 border-t space-y-4">
                    <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                      <Shield className="h-3.5 w-3.5" /> Role &amp; classification
                    </div>
                    <div>
                      <Label htmlFor="user-role">Account Tier (Global)</Label>
                      <Select
                        value={user.role_id || ''}
                        onValueChange={(v) => patchInlineUser({ role_id: v })}
                      >
                        <SelectTrigger id="user-role" className="mt-1">
                          <SelectValue placeholder="Select role...">
                            {user.role_id && roles.length > 0
                              ? roleLabel(roles.find(r => r.id === user.role_id)?.name) || 'Select role...'
                              : 'Select role...'}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {roles.map((role) => (
                            <SelectItem key={role.id} value={role.id}>
                              <div className="flex items-center gap-2">
                                <Shield className="h-4 w-4" />
                                {roleLabel(role.name)}
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {/*
                        * #353 CRM-10. This writes `public.roles` — the GLOBAL account tier, which
                        * is true in EVERY workspace the person belongs to. It is NOT
                        * `workspace_members.role`, and it bypasses the workspace role allowlists
                        * entirely. Labelled "Role" with "determines platform permissions", it read
                        * as the workspace role to anyone who had not just read the schema.
                        */}
                      <p className="text-xs text-muted-foreground mt-1">
                        The platform-wide account tier (supplier, architect, admin). It applies in
                        every workspace this person belongs to, so change it only for what someone
                        <em> is</em> across the whole platform.
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        This is <strong>not</strong> their workspace role. Who runs HR, sales or
                        the warehouse is set per workspace in Profile → Team.
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="user-prof-type">Professional Type (Category)</Label>
                      <Select
                        value={user.professional_type ?? '__unset'}
                        onValueChange={(v) =>
                          patchInlineUser({ professional_type: v === '__unset' ? null : v })
                        }
                      >
                        <SelectTrigger id="user-prof-type" className="mt-1">
                          <SelectValue placeholder="Not set" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__unset">Not set</SelectItem>
                          {Object.entries(PROFESSIONAL_TYPE_LABELS).map(([value, label]) => (
                            <SelectItem key={value} value={value}>{label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground mt-1">
                        Drives the auto-synced CRM category. Re-syncs the user's category
                        membership immediately on change.
                      </p>
                    </div>
                  </div>
              </CollapsibleCard>

            {/* Linked CRM Contact — Role + Professional type live inside the User
                Information card on the left (mirrors the business page). */}
            <CollapsibleCard title="Linked CRM Contact" icon={Building2}>
                {linkedContact ? (
                  <div className="flex items-center justify-between p-4 bg-muted/30 rounded-lg">
                    <div>
                      <p className="font-medium">{linkedContact.name}</p>
                      {linkedContact.email && (
                        <p className="text-sm text-muted-foreground">{linkedContact.email}</p>
                      )}
                      {linkedContact.company && (
                        <p className="text-sm text-muted-foreground">{linkedContact.company}</p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate(`/crm/contacts/${linkedContact.id}`)}
                    >
                      View Contact
                    </Button>
                  </div>
                ) : (
                  <div className="text-center py-6 text-muted-foreground">
                    <Building2 className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>No CRM contact linked to this user</p>
                    <p className="text-xs mt-1">
                      Link a contact from the Contacts page to associate customer information
                    </p>
                  </div>
                )}
            </CollapsibleCard>
            </div>

            {/* Role Upgrade Requests — applications for dealer/factory promotion */}
            <AdminRoleUpgradeRequestsPanel
              userId={user.user_id}
              onUpdated={() => loadUser()}
            />
          </TabsContent>

          {/* Subscription & Credits Tab */}
          <TabsContent value="subscription" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Subscription Card */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard className="h-4 w-4" />
                    Subscription
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor={`${uid}-subscription-tier`}>Subscription Tier</Label>
                    {editing ? (
                      <Select value={subscriptionTier || 'free'} onValueChange={setSubscriptionTier}>
                        <SelectTrigger id={`${uid}-subscription-tier`} className="mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="free">Free</SelectItem>
                          <SelectItem value="pro">Pro</SelectItem>
                          <SelectItem value="enterprise">Enterprise</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <div className="mt-1">
                        <Badge variant="secondary" className="capitalize">
                          {subscriptionTier || user.subscription_tier || 'free'}
                        </Badge>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Credits Card */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard className="h-4 w-4" />
                    Credits Balance
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label htmlFor={`${uid}-credits`}>Current Balance</Label>
                    {editing ? (
                      <Input id={`${uid}-credits`}
                        type="number"
                        value={credits}
                        onChange={(e) => setCredits(parseInt(e.target.value) || 0)}
                        className="mt-1"
                        min={0}
                      />
                    ) : (
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-2xl font-bold">{credits ?? user.credits ?? 0}</span>
                        <span className="text-muted-foreground">credits</span>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* AI Usage Tab */}
          <TabsContent value="ai-usage" className="space-y-4">
            <AIUsageTab userId={user.user_id} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
};

export default UserDetailPage;
