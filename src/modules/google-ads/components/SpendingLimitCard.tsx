import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';

import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';

import { errorSentence } from '../services/googleAdsService';
import { socialAdsService, type SocialAdsStatus } from '../services/socialAdsService';
import { money } from './shared';

export const SpendingLimitCard: React.FC<{
  workspaceId: string;
  status: SocialAdsStatus;
  currencies: Array<string | null | undefined>;
  onChanged: () => void;
}> = ({ workspaceId, status, currencies, onChanged }) => {
  const { toast } = useToast();
  const { limit, can_manage: canManage } = status;
  const options = [...new Set([...currencies.filter((c): c is string => !!c), limit?.currency_code ?? 'EUR'])];
  const [value, setValue] = useState<number | null>(limit?.max_daily_budget ?? null);
  const [currency, setCurrency] = useState(limit?.currency_code ?? options[0]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValue(limit?.max_daily_budget ?? null);
    if (limit) setCurrency(limit.currency_code);
  }, [limit]);

  const dirty = (value ?? null) !== (limit?.max_daily_budget ?? null) || (!!limit && currency !== limit.currency_code);

  const save = async () => {
    setSaving(true);
    try {
      await socialAdsService.setLimit(workspaceId, value, currency);
      toast({ title: value ? 'Daily spending limit saved' : 'Daily spending limit cleared' });
      onChanged();
    } catch (e) {
      toast({ title: 'Could not save the limit', description: errorSentence(e), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Daily Spending Limit</CardTitle>
        <CardDescription>
          One limit for all networks together. Until it is set, nothing can be started from here. It does not stop
          campaigns that someone starts directly in Google, Facebook or TikTok, and a network may spend more than the daily budget
          on a busy day.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <FormGrid cols={2}>
          <FormField
            label="Limit per Day"
            hint={limit?.max_daily_budget ? `Currently ${money(limit.max_daily_budget, limit.currency_code)} per day.` : 'Not set: starting is refused.'}
          >
            <MoneyInput value={value} onValueChange={setValue} disabled={!canManage} />
          </FormField>
          <FormField label="Currency" hint="It must be the currency your ad accounts spend in.">
            <Select value={currency} onValueChange={setCurrency} disabled={!canManage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{options.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        </FormGrid>
        {canManage ? (
          <Button disabled={saving || !dirty} onClick={() => { void save(); }}>
            {saving ? <Loader2 className="animate-spin" /> : <Check />} Save Limit
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Only a workspace owner or admin can change this limit.</p>
        )}
      </CardContent>
    </Card>
  );
};
