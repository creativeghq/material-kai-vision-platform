/**
 * Email Analytics Tab
 * Display email performance metrics and charts
 */

import React, { useState, useEffect } from 'react';
import { TrendingUp, Mail, AlertTriangle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { HubLead } from '@/components/core/hub';
import { formatNumber } from '@/utils/decimal';
import { getErrorMessage } from '@/utils/errorText';

export const EmailAnalyticsTab: React.FC = () => {
  const [analytics, setAnalytics] = useState({
    totalSent: 0,
    totalDelivered: 0,
    totalBounced: 0,
    totalComplained: 0,
    totalOpened: 0,
    totalClicked: 0,
    deliveryRate: 0,
    bounceRate: 0,
    complaintRate: 0,
    openRate: 0,
    clickRate: 0,
  });
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    loadAnalytics();
  }, []);

  const loadAnalytics = async () => {
    try {
      setLoading(true);
      const fromDate = new Date();
      fromDate.setDate(fromDate.getDate() - 30);

      const { data: logs, error } = await supabase
        .from('email_logs')
        .select('status, delivered_at, opened_at, clicked_at')
        .gte('created_at', fromDate.toISOString());

      if (error) throw error;

      const rows = logs || [];
      // Only count emails that were actually submitted to Resend (not queued/failed attempts)
      const totalSent = rows.filter(r => ['sent', 'delivered', 'bounced', 'complained'].includes(r.status)).length;
      // 'sent' = accepted by Resend; 'delivered' = confirmed via webhook
      const totalDelivered = rows.filter(r => r.status === 'delivered' || r.status === 'sent' || r.delivered_at).length;
      const totalBounced = rows.filter(r => r.status === 'bounced').length;
      const totalComplained = rows.filter(r => r.status === 'complained').length;
      const totalOpened = rows.filter(r => r.opened_at).length;
      const totalClicked = rows.filter(r => r.clicked_at).length;

      setAnalytics({
        totalSent,
        totalDelivered,
        totalBounced,
        totalComplained,
        totalOpened,
        totalClicked,
        deliveryRate: totalSent > 0 ? parseFloat(((totalDelivered / totalSent) * 100).toFixed(2)) : 0,
        bounceRate: totalSent > 0 ? parseFloat(((totalBounced / totalSent) * 100).toFixed(2)) : 0,
        complaintRate: totalSent > 0 ? parseFloat(((totalComplained / totalSent) * 100).toFixed(2)) : 0,
        // Opens and clicks are measured against delivered mail, not everything submitted.
        openRate: totalDelivered > 0 ? parseFloat(((totalOpened / totalDelivered) * 100).toFixed(2)) : 0,
        clickRate: totalDelivered > 0 ? parseFloat(((totalClicked / totalDelivered) * 100).toFixed(2)) : 0,
      });
    } catch (error) {
      console.error('Error loading analytics:', error);
      toast({
        title: 'Could not load analytics',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const chartData = [
    { name: 'Sent', value: analytics.totalSent },
    { name: 'Delivered', value: analytics.totalDelivered },
    { name: 'Bounced', value: analytics.totalBounced },
    { name: 'Complained', value: analytics.totalComplained },
  ];

  const rateData = [
    { name: 'Delivery Rate', value: analytics.deliveryRate },
    { name: 'Open Rate', value: analytics.openRate },
    { name: 'Click Rate', value: analytics.clickRate },
    { name: 'Bounce Rate', value: analytics.bounceRate },
    { name: 'Complaint Rate', value: analytics.complaintRate },
  ];

  if (loading) {
    return (
      <div className="dashboard-card">
        <div className="py-8 text-center text-muted-foreground">
          Loading analytics...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <HubLead
        lead={{ label: 'Total Sent', value: formatNumber(analytics.totalSent), note: 'Last 30 days' }}
        figures={[
          { label: 'Delivery Rate', value: `${analytics.deliveryRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalDelivered)} delivered` },
          { label: 'Open Rate', value: `${analytics.openRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalOpened)} opens` },
          { label: 'Bounce Rate', value: `${analytics.bounceRate.toFixed(1)}%`, note: `${formatNumber(analytics.totalBounced)} bounced`, tone: analytics.bounceRate > 5 ? 'bad' : 'default' },
          { label: 'Complaint Rate', value: `${analytics.complaintRate.toFixed(2)}%`, note: `${formatNumber(analytics.totalComplained)} complaints${analytics.complaintRate > 0.1 ? ', high' : ''}`, tone: analytics.complaintRate > 0.1 ? 'bad' : 'default' },
          { label: 'Click Rate', value: `${analytics.clickRate.toFixed(2)}%`, note: `${formatNumber(analytics.totalClicked)} of ${formatNumber(analytics.totalDelivered)} delivered` },
        ]}
      />

      <div className="grid gap-4 md:grid-cols-2">
        {/* Email Volume Chart */}
        <div className="dashboard-card">
          <div className="mb-4">
            <h3 className="text-lg font-medium">Email Volume</h3>
            <p className="text-sm text-muted-foreground">Total emails by status (Last 30 days)</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="name" stroke="hsl(var(--muted-foreground))" />
              <YAxis stroke="hsl(var(--muted-foreground))" />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'hsl(var(--card))',
                  border: '1px solid hsl(var(--border))',
                  borderRadius: 'var(--radius)',
                }}
              />
              <Bar dataKey="value" fill="hsl(var(--accent-text))" />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Performance Rates Chart */}
        <div className="dashboard-card">
          <div className="mb-4">
            <h3 className="text-lg font-medium">Performance Rates</h3>
            <p className="text-sm text-muted-foreground">Delivery, bounce, and complaint rates</p>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={rateData}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="name" stroke="hsl(var(--muted-foreground))" />
              <YAxis stroke="hsl(var(--muted-foreground))" />
              <Tooltip
                formatter={(value) => `${value}%`}
                contentStyle={{
                  backgroundColor: 'hsl(var(--card))',
                  border: '1px solid hsl(var(--border))',
                  borderRadius: 'var(--radius)',
                }}
              />
              <Bar dataKey="value" fill="hsl(var(--accent-text))" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recommendations */}
      <div className="dashboard-card">
        <div className="mb-4">
          <h3 className="text-lg font-medium">Recommendations</h3>
          <p className="text-sm text-muted-foreground">Tips to improve your email deliverability</p>
        </div>
        <ul className="space-y-3 text-sm">
          {analytics.bounceRate > 5 && (
            <li className="flex items-start gap-3 p-3 rounded-lg bg-[hsl(var(--accent-soft))] border border-primary/40">
              <AlertTriangle className="h-5 w-5 text-[hsl(var(--accent-text))] mt-0.5 flex-shrink-0" />
              <span className="text-[hsl(var(--accent-text))]">Your bounce rate is high. Consider cleaning your email list and removing invalid addresses.</span>
            </li>
          )}
          {analytics.complaintRate > 0.1 && (
            <li className="flex items-start gap-3 p-3 rounded-lg bg-destructive/10 border border-destructive/40">
              <AlertTriangle className="h-5 w-5 text-[hsl(var(--text-failed))] mt-0.5 flex-shrink-0" />
              <span className="text-[hsl(var(--text-failed))]">Your complaint rate is elevated. Review your email content and ensure recipients have opted in.</span>
            </li>
          )}
          {analytics.deliveryRate >= 95 && analytics.bounceRate < 5 && analytics.complaintRate < 0.1 && (
            <li className="flex items-start gap-3 p-3 rounded-lg bg-surface-sunken border border-hairline">
              <TrendingUp className="h-5 w-5 text-foreground mt-0.5 flex-shrink-0" />
              <span className="text-foreground">Great job! Your email metrics are healthy. Keep maintaining good email practices.</span>
            </li>
          )}
          {analytics.deliveryRate < 95 && analytics.bounceRate <= 5 && analytics.complaintRate <= 0.1 && (
            <li className="flex items-start gap-3 p-3 rounded-lg bg-surface-sunken border border-hairline">
              <Mail className="h-5 w-5 text-muted-foreground mt-0.5 flex-shrink-0" />
              <span className="text-muted-foreground">Your metrics are good. Continue monitoring and optimizing your email campaigns.</span>
            </li>
          )}
        </ul>
      </div>
    </div>
  );
};

export default EmailAnalyticsTab;

