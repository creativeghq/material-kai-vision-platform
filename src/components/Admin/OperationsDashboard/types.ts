
export interface UserProfile {
  id: string;
  email: string;
  subscription_tier: string;
  subscription_status: string;
  credits_balance: number;
  created_at: string;
}

export interface ModelUsage {
  model_id: string;
  model_name: string;
  usage_count: number;
  total_cost: number;
  success_rate: number;
}

export interface ExternalServiceUsageData {
  summary: {
    total_credits: number;
    total_cost_usd: number;
    total_operations: number;
  };
  by_service: Array<{
    service: string;
    operations: number;
    credits: number;
    cost_usd: number;
  }>;
  by_user: Array<{
    user_id: string;
    total_credits: number;
    operations: number;
  }>;
  timeline: Array<{
    date: string;
    credits: number;
    operations: number;
  }>;
  time_period: string;
}

export interface ResendEmailStats {
  total: number;
  pending: number;
  delivered: number;
  bounced: number;
  complained: number;
  failed: number;
  opened: number;
  deliveryRate: number | null;
  bounceRate: number | null;
  openRate: number | null;
}
