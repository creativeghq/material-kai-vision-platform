import React, { useEffect, useState } from 'react';
import { Building2, Check, X, Loader2, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from '@/components/core/hub/HubEmptyState';
import { Textarea } from '@/components/core/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { withAuthors, type DisplayProfile } from '@/services/displayProfilesService';
import { flowEventService } from '@/services/flows/flowEventService';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { formatDate } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errorText';

interface RegistrationRequest {
  id: string;
  user_id: string;
  company_name: string;
  factory_claimed_name: string;
  professional_type: string;
  message: string | null;
  status: string;
  rejection_reason: string | null;
  created_at: string;
  author: DisplayProfile | null;
}

export const FactoryRegistrationsTab: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [requests, setRequests] = useState<RegistrationRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectingId, setRejectingId] = useState<string | null>(null);

  useEffect(() => {
    loadRequests();
  }, []);

  const loadRequests = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('factory_registration_requests')
      .select('*')
      .order('created_at', { ascending: false });
    setLoadError(error?.message ?? null);
    if (data) setRequests((await withAuthors(data)) as RegistrationRequest[]);
    setLoading(false);
  };

  const approve = async (req: RegistrationRequest) => {
    if (!user) return;
    setProcessingId(req.id);
    try {
      const { error } = await supabase.rpc('admin_approve_factory_registration', {
        p_request_id: req.id,
        p_reviewer_id: user.id,
      });
      if (error) throw error;
      setRequests((prev) =>
        prev.map((r) => r.id === req.id ? { ...r, status: 'approved' } : r),
      );
      // Delivered by the "Factory Approved" flow (Flows dashboard).
      flowEventService.emit('factory_approved', {
        user_id: req.user_id,
        type: 'factory_approved',
        title: 'Supplier verification approved!',
        body: `Your verification request for ${req.company_name} has been approved. You are now a verified supplier.`,
        action_url: '/profile',
        request_id: req.id,
        company_name: req.company_name,
      });
      toast({ title: 'Approved', description: `${req.company_name} is now a verified supplier.` });
    } catch (error) {
      toast({ title: 'Could not approve request', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setProcessingId(null);
    }
  };

  const reject = async (req: RegistrationRequest) => {
    if (!user) return;
    setProcessingId(req.id);
    try {
      const { error } = await supabase.rpc('admin_reject_factory_registration', {
        p_request_id: req.id,
        p_reviewer_id: user.id,
        p_reason: rejectReason.trim() || null,
      });
      if (error) throw error;
      setRequests((prev) =>
        prev.map((r) => r.id === req.id ? { ...r, status: 'rejected', rejection_reason: rejectReason.trim() || null } : r),
      );
      // Delivered by the "Factory Rejected" flow (Flows dashboard).
      flowEventService.emit('factory_rejected', {
        user_id: req.user_id,
        type: 'factory_rejected',
        title: 'Supplier verification not approved',
        body: rejectReason.trim() || `Your verification request for ${req.company_name} was not approved at this time.`,
        action_url: '/profile?tab=profile',
        request_id: req.id,
        company_name: req.company_name,
      });
      setRejectingId(null);
      setRejectReason('');
      toast({ title: 'Rejected', description: 'Request has been rejected.' });
    } catch (error) {
      toast({ title: 'Could not reject request', description: getErrorMessage(error), variant: 'destructive' });
    } finally {
      setProcessingId(null);
    }
  };

  const statusVariant = (s: string): 'warning' | 'success' | 'error' =>
    s === 'pending' ? 'warning' : s === 'approved' ? 'success' : 'error';

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-[hsl(var(--accent-text))]" aria-hidden="true" />
          <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Supplier Verification Requests</h2>
          {requests.filter((r) => r.status === 'pending').length > 0 && (
            <Badge variant="warning">
              {requests.filter((r) => r.status === 'pending').length} pending
            </Badge>
          )}
        </div>
        <Button size="sm" variant="outline" onClick={loadRequests}><RefreshCw className="h-4 w-4" />Refresh</Button>
      </div>

      {loadError ? (
        <HubEmptyState variant="error" title="Could not load the requests" description={loadError}
          action={<Button variant="outline" onClick={loadRequests}><RefreshCw />Retry</Button>} />
      ) : requests.length === 0 ? (
        <HubEmptyState icon={Building2} title="No brand registrations" description="Requests from manufacturers to list their brand appear here for review." />
      ) : (
        <div>
          {requests.map((req) => (
            <div key={req.id} className="border-b border-hairline">
              <div className="py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-sm">{req.company_name}</p>
                      <span className="text-xs capitalize text-muted-foreground">{req.professional_type}</span>
                      <Badge variant={statusVariant(req.status)} className="capitalize">{req.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Claims: <span className="font-medium text-foreground">{req.factory_claimed_name}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      By: {req.author?.fullName || req.author?.email || 'Unknown user'} · {formatDate(req.created_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {req.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-8"
                          onClick={() => approve(req)}
                          disabled={processingId === req.id}
                        >
                          {processingId === req.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          <span className="ml-1.5">Approve</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-destructive hover:text-destructive hover:border-destructive/50"
                          onClick={() => setRejectingId(req.id)}
                          disabled={processingId === req.id}
                        >
                          <X className="h-3.5 w-3.5" />
                          <span className="ml-1.5">Reject</span>
                        </Button>
                      </>
                    )}
                    {req.message && (
                      <button aria-label="Show or hide details"
                        onClick={() => setExpandedId(expandedId === req.id ? null : req.id)}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {expandedId === req.id ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    )}
                  </div>
                </div>

                {/* Rejection reason display */}
                {req.status === 'rejected' && req.rejection_reason && (
                  <p className="text-xs text-muted-foreground mt-2 italic">Reason: {req.rejection_reason}</p>
                )}

                {/* Message expansion */}
                {expandedId === req.id && req.message && (
                  <div className="mt-3 p-3 rounded-lg bg-muted/40 text-sm text-muted-foreground border">
                    {req.message}
                  </div>
                )}

                {/* Rejection form */}
                {rejectingId === req.id && (
                  <div className="mt-3 space-y-2">
                    <Textarea
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Rejection reason (optional)"
                      rows={2}
                      className="resize-none text-sm"
                    />
                    <div className="flex gap-2 justify-end">
                      <Button size="sm" variant="ghost" onClick={() => { setRejectingId(null); setRejectReason(''); }}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => reject(req)}
                        disabled={processingId === req.id}
                      >
                        {processingId === req.id ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
                        Confirm Reject
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
