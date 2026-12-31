/**
 * Action Statistics Modal
 * Display statistics for a specific email action
 */

import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { Button } from '@/components/core/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { HubFigures } from '@/components/core/hub';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

interface EmailAction {
  id: string;
  action_key: string;
  action_name: string;
}

interface ActionStatisticsModalProps {
  action: EmailAction;
  onClose: () => void;
}

interface Statistics {
  totalSent: number;
  totalDelivered: number;
  totalBounced: number;
  totalComplained: number;
  totalOpened: number;
  totalClicked: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
  complaintRate: number;
}

export const ActionStatisticsModal: React.FC<ActionStatisticsModalProps> = ({
  action,
  onClose,
}) => {
  const [statistics, setStatistics] = useState<Statistics>({
    totalSent: 0,
    totalDelivered: 0,
    totalBounced: 0,
    totalComplained: 0,
    totalOpened: 0,
    totalClicked: 0,
    deliveryRate: 0,
    openRate: 0,
    clickRate: 0,
    bounceRate: 0,
    complaintRate: 0,
  });
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    loadStatistics();
  }, [action.id]);

  const loadStatistics = async () => {
    try {
      setLoading(true);

      // Query email_logs for this action
      const { data, error } = await supabase
        .from('email_logs')
        .select('status, opened_at, clicked_at')
        .eq('metadata->>action_key', action.action_key);

      if (error) throw error;

      const logs = data || [];
      const totalSent = logs.length;
      const totalDelivered = logs.filter(log => log.status === 'delivered').length;
      const totalBounced = logs.filter(log => log.status === 'bounced').length;
      const totalComplained = logs.filter(log => log.status === 'complained').length;
      const totalOpened = logs.filter(log => log.opened_at).length;
      const totalClicked = logs.filter(log => log.clicked_at).length;

      const deliveryRate = totalSent > 0 ? (totalDelivered / totalSent) * 100 : 0;
      const openRate = totalDelivered > 0 ? (totalOpened / totalDelivered) * 100 : 0;
      const clickRate = totalOpened > 0 ? (totalClicked / totalOpened) * 100 : 0;
      const bounceRate = totalSent > 0 ? (totalBounced / totalSent) * 100 : 0;
      const complaintRate = totalSent > 0 ? (totalComplained / totalSent) * 100 : 0;

      setStatistics({
        totalSent,
        totalDelivered,
        totalBounced,
        totalComplained,
        totalOpened,
        totalClicked,
        deliveryRate,
        openRate,
        clickRate,
        bounceRate,
        complaintRate,
      });
    } catch (error) {
      console.error('Error loading statistics:', error);
      toast({
        title: 'Could not load statistics',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span>Statistics: {action.action_name}</span>
            <Button aria-label="Close" variant="ghost" size="sm" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center text-muted-foreground">
            Loading statistics...
          </div>
        ) : (
          <div className="space-y-6">
            <HubFigures
              figures={[
                { label: 'Total Sent', value: formatNumber(statistics.totalSent) },
                { label: 'Delivered', value: formatNumber(statistics.totalDelivered), note: `${statistics.deliveryRate.toFixed(1)}%` },
                { label: 'Opened', value: formatNumber(statistics.totalOpened), note: `${statistics.openRate.toFixed(1)}%` },
                { label: 'Bounced', value: formatNumber(statistics.totalBounced), note: `${statistics.bounceRate.toFixed(1)}%` },
                { label: 'Complaints', value: formatNumber(statistics.totalComplained), note: `${statistics.complaintRate.toFixed(1)}%` },
                { label: 'Clicked', value: formatNumber(statistics.totalClicked), note: `${statistics.clickRate.toFixed(1)}%` },
              ]}
            />

            {/* Performance Summary */}
            <div className="p-4 rounded-lg border bg-muted/50">
              <h4 className="font-medium mb-2">Performance Summary</h4>
              <div className="space-y-2 text-sm">
                {statistics.deliveryRate >= 95 && (
                  <p className="text-foreground">✓ Excellent delivery rate</p>
                )}
                {statistics.bounceRate > 5 && (
                  <p className="text-[hsl(var(--text-failed))]">⚠ High bounce rate - consider cleaning email list</p>
                )}
                {statistics.complaintRate > 0.1 && (
                  <p className="text-[hsl(var(--accent-text))]">⚠ Elevated complaint rate - review email content</p>
                )}
                {statistics.openRate < 20 && statistics.totalSent > 10 && (
                  <p className="text-[hsl(var(--accent-text))]">⚠ Low open rate - consider improving subject lines</p>
                )}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ActionStatisticsModal;

