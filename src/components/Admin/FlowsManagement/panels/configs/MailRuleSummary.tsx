import React from 'react';
import { Link } from 'react-router-dom';
import { countryName } from '@/lib/vatCountries';
import { INBOX_DOCUMENT_KIND_LABELS, type InboxDocumentKind } from '@/modules/messaging/inboxDocumentKinds';
import { ruleConditions, type MailRuleSpec } from '@/modules/messaging/mailRules';

/** Which emails start the automation. The conditions are edited in Inbox → Rules. */
export const MailRuleSummary: React.FC<{ config: Record<string, unknown> }> = ({ config }) => {
  const rule = config.rule as MailRuleSpec | undefined;
  const conditions = rule ? ruleConditions(rule, {
    kind: (k) => INBOX_DOCUMENT_KIND_LABELS[k as InboxDocumentKind] ?? k,
    country: (c) => countryName(c) ?? c,
  }) : [];
  return (
    <div className="space-y-2 text-xs">
      <span className="font-semibold text-foreground">Starts When an Email</span>
      {conditions.length ? (
        <ul className="list-disc pl-4 space-y-1 text-foreground">
          {conditions.map((c) => <li key={c.key}>{c.text}</li>)}
        </ul>
      ) : <p className="text-muted-foreground">Arrives in the platform Inbox.</p>}
      {rule?.ask_first && <p className="text-muted-foreground">Each match waits for your approval.</p>}
      <p className="text-muted-foreground">
        Change the mailboxes and conditions in <Link to="/inbox" className="text-primary hover:underline">Inbox → Rules</Link>.
      </p>
    </div>
  );
};
