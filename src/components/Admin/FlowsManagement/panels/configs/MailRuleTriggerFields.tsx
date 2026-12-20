import React from 'react';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { MailRuleFields } from '@/modules/messaging/components/MailRuleFields';
import type { MailRuleSpec } from '@/modules/messaging/mailRules';
import { useFlowBuilder } from '../../hooks/useFlowBuilder';

export const MailRuleTriggerFields: React.FC<{ config: Record<string, unknown>; onChange: (config: Record<string, unknown>) => void }> = ({ config, onChange }) => {
  const mailboxes = useFlowBuilder((s) => s.mailboxes);
  const uid = React.useId();
  const rule = (config.rule as MailRuleSpec | undefined) ?? { sources: ['inbox'], when: {} };
  const set = (next: MailRuleSpec) => onChange({ ...config, rule: next });
  return (
    <div className="space-y-4">
      <MailRuleFields rule={rule} mailboxes={mailboxes} cols={1} onChange={set} />
      <div className="flex items-start gap-3">
        <Switch id={uid} checked={!!rule.ask_first} onCheckedChange={(v) => set({ ...rule, ask_first: v })} />
        <div>
          <Label htmlFor={uid} className="text-xs">Ask Me First</Label>
          <p className="text-xs text-muted-foreground">Each match waits in Inbox → Settings → Email Rules.</p>
        </div>
      </div>
    </div>
  );
};
