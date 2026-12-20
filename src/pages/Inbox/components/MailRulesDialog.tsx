import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Lock, Pencil, Sparkles, Trash2, Workflow, X } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useEntitlements } from '@/hooks/useEntitlements';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card } from '@/components/core/ui/card';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Switch } from '@/components/core/ui/switch';
import { Textarea } from '@/components/core/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { HubEmptyState } from '@/components/core/hub';
import { INBOX_DOCUMENT_KIND_LABELS, type InboxDocumentKind } from '@/modules/messaging/inboxDocumentKinds';
import {
  MAIL_RULE_RUN_CREDITS, mailRuleProblem, ruleConditions, ruleSteps,
  type MailRuleSpec, type MailRuleStep, type MailRuleWhen, type RuleWords,
} from '@/modules/messaging/mailRules';
import { INBOX_MAILBOX, mailRulesApi, type MailRule, type MailRuleMailbox, type MailRuleMatch } from '@/services/mailRulesApi';
import { countryName } from '@/lib/vatCountries';
import { stamp } from './SendLater';

const EXAMPLES = [
  'When an invoice arrives from outside Greece, email a copy to my accountant',
  'File every invoice from a supplier in Supplier Documents and label it Accounting',
  'Notify me when an email mentions a delivery delay',
];

const words: RuleWords = {
  kind: (k) => INBOX_DOCUMENT_KIND_LABELS[k as InboxDocumentKind] ?? k,
  country: (c) => countryName(c) ?? c,
};

interface Editing { id?: string; name: string; rule: MailRuleSpec; steps: MailRuleStep[]; active: boolean; missing: string | null }

const Chip: React.FC<{ children: React.ReactNode; onRemove?: () => void }> = ({ children, onRemove }) => (
  <span className="inline-flex items-center gap-1 rounded-sm border border-hairline bg-surface-sunken px-2 py-0.5 text-sm">
    {children}
    {onRemove && <button type="button" onClick={onRemove} className="text-muted-foreground hover:text-foreground" title="Remove" aria-label="Remove"><X className="w-3 h-3" /></button>}
  </span>
);

const Sentence: React.FC<{ rule: MailRuleSpec; steps: MailRuleStep[] | null; onDropCondition?: (k: keyof MailRuleWhen) => void; onDropStep?: (i: number) => void; workflow?: string }> = ({ rule, steps, workflow, onDropCondition, onDropStep }) => (
  <div className="flex flex-wrap items-center gap-1.5 text-sm">
    <span className="text-muted-foreground">{ruleConditions(rule, words).length ? 'When an email' : 'When any email arrives'}</span>
    {ruleConditions(rule, words).map((c, i) => (
      <React.Fragment key={c.key}>
        {i > 0 && <span className="text-muted-foreground">and</span>}
        <Chip onRemove={onDropCondition && (() => onDropCondition(c.key))}>{c.text}</Chip>
      </React.Fragment>
    ))}
    <span className="text-muted-foreground">then</span>
    {steps ? ruleSteps(steps).map((s, i) => (
      <React.Fragment key={i}>
        {i > 0 && <span className="text-muted-foreground">and</span>}
        <Chip onRemove={onDropStep && (() => onDropStep(i))}>{s}</Chip>
      </React.Fragment>
    )) : <Link to={workflow ?? '/automations'} className="text-primary hover:underline">do what is set in Automations</Link>}
  </div>
);

const AskFirst: React.FC<{ id: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = ({ id, checked, disabled, onChange }) => (
  <div className="flex items-start gap-3">
    <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    <div>
      <Label htmlFor={id} className="text-sm">Ask me first</Label>
      <p className="text-xs text-muted-foreground">Each time the rule matches, it waits under To Approve.</p>
    </div>
  </div>
);

/** The workspace's email rules, the mailboxes each works on, and what waits for a decision. */
export const MailRulesDialog: React.FC<{
  workspaceId: string; canManage: boolean; onClose: () => void; onWaitingChanged: () => void;
}> = ({ workspaceId, canManage, onClose, onWaitingChanged }) => {
  const { toast } = useToast();
  const { isModuleAvailable } = useEntitlements();
  const [rules, setRules] = useState<MailRule[] | null>(null);
  const [mailboxes, setMailboxes] = useState<MailRuleMailbox[]>([INBOX_MAILBOX]);
  const [waiting, setWaiting] = useState<MailRuleMatch[]>([]);
  const [said, setSaid] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, w, m] = await Promise.all([mailRulesApi.list(workspaceId), mailRulesApi.waiting(workspaceId), mailRulesApi.mailboxes(workspaceId)]);
      setRules(r); setWaiting(w); setMailboxes(m);
    } catch (e) {
      toast({ title: 'Could not load the rules', description: (e as Error).message, variant: 'destructive' });
      setRules((cur) => cur ?? []);
    }
  }, [workspaceId, toast]);
  useEffect(() => { void load(); }, [load]);

  const act = async (key: string, failed: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) {
      toast({ title: failed, description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(null); }
  };

  const draft = () => act('draft', 'Could not make the rule', async () => {
    const d = await mailRulesApi.draft(workspaceId, said.trim());
    if (!d.understood) { toast({ title: 'That is not clear enough yet', description: d.problem ?? 'Say which emails, and what should happen.', variant: 'destructive' }); return; }
    setEditing({ id: editing?.id, name: d.name, rule: { ...d.rule, sources: editing?.rule.sources ?? mailboxes.map((m) => m.id) }, steps: d.steps, active: editing?.active ?? true, missing: d.missing_address_for });
  });

  const save = () => act('save', 'Could not save the rule', async () => {
    if (!editing) return;
    await mailRulesApi.save(workspaceId, editing);
    toast({ title: editing.id ? 'Rule saved' : 'Rule is on', description: editing.id ? undefined : 'It works on emails that arrive from now on.' });
    setEditing(null); setSaid('');
    await load();
  });

  const decide = (m: MailRuleMatch, approve: boolean) => act(m.id, approve ? 'It did not finish' : 'Could not dismiss it', async () => {
    try { await mailRulesApi.decide(m.id, approve); } finally { await load(); onWaitingChanged(); }
    toast({ title: approve ? 'Done' : 'Dismissed' });
  });

  const problem = editing ? mailRuleProblem(editing.rule, editing.steps) : null;
  const patch = (p: Partial<Editing>) => setEditing((e) => (e ? { ...e, ...p } : e));
  const mailboxNames = (r: MailRuleSpec) => r.sources.map((s) => mailboxes.find((m) => m.id === s)?.label ?? 'A mailbox you cannot see').join(', ');
  const patchStep = (i: number, s: MailRuleStep) => editing && patch({ steps: editing.steps.map((x, j) => (j === i ? s : x)) });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Email Rules</DialogTitle>
          <DialogDescription>Say what should happen to emails that arrive. Each email a rule acts on costs {MAIL_RULE_RUN_CREDITS} credits.</DialogDescription>
        </DialogHeader>

        {waiting.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">To Approve</h3>
            <Card className="divide-y divide-hairline">
              {waiting.map((m) => (
                <div key={m.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    {m.action_url
                      ? <Link to={m.action_url} onClick={onClose} className="font-medium hover:underline break-words">{m.title}</Link>
                      : <span className="font-medium break-words">{m.title}</span>}
                    <div className="text-xs text-muted-foreground">{[m.from_label, m.rule_name, stamp(m.created_at)].filter(Boolean).join(' · ')}</div>
                    {m.reason && <div className="text-xs text-muted-foreground">{m.reason}</div>}
                  </div>
                  {canManage && (
                    <>
                      <Button size="sm" variant="ghost" disabled={busy === m.id} onClick={() => { void decide(m, false); }}>Dismiss</Button>
                      <Button size="sm" variant="secondary" disabled={busy === m.id} onClick={() => { void decide(m, true); }}>
                        {busy === m.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Approve'}
                      </Button>
                    </>
                  )}
                </div>
              ))}
            </Card>
          </section>
        )}

        {canManage && (
          <section className="space-y-2">
            <Label htmlFor="mail-rule-words">{editing ? 'Your Words' : 'New Rule'}</Label>
            <Textarea id="mail-rule-words" rows={2} value={said} onChange={(e) => setSaid(e.target.value)} placeholder={EXAMPLES[0]} maxLength={1000} />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={editing ? 'outline' : 'default'} disabled={said.trim().length < 8 || rules === null || busy === 'draft'} onClick={() => { void draft(); }}>
                {busy === 'draft' ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 mr-1.5" />}{editing ? 'Read it again' : 'Make the rule'}
              </Button>
            </div>
            {!said && !editing && (
              <div className="flex flex-col items-start gap-1">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" className="text-left text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => setSaid(x)}>{x}</button>
                ))}
              </div>
            )}
          </section>
        )}

        {editing && (
          <Card className="p-4 space-y-4">
            <div className="space-y-1">
              <Label htmlFor="mail-rule-name">Name</Label>
              <Input id="mail-rule-name" value={editing.name} onChange={(e) => patch({ name: e.target.value })} maxLength={120} />
            </div>
            <Sentence rule={editing.rule} steps={editing.steps}
              onDropCondition={(k) => { const when = { ...editing.rule.when }; delete when[k]; patch({ rule: { ...editing.rule, when } }); }}
              onDropStep={(i) => patch({ steps: editing.steps.filter((_, j) => j !== i) })} />
            <div className="space-y-1.5">
              <span className="text-xs font-semibold">Mailboxes</span>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {mailboxes.map((m) => (
                  <label key={m.id} className="inline-flex items-center gap-1.5 text-sm">
                    <Checkbox checked={editing.rule.sources.includes(m.id)} onCheckedChange={(v) => patch({ rule: { ...editing.rule,
                      sources: v === true ? [...editing.rule.sources, m.id] : editing.rule.sources.filter((x) => x !== m.id) } })} />
                    {m.label}
                  </label>
                ))}
              </div>
              {mailboxes.some((m) => m.personal && editing.rule.sources.includes(m.id)) && (
                <p className="text-xs text-muted-foreground">A rule on your own Gmail is seen and approved only by you.</p>
              )}
            </div>
            {editing.steps.map((s, i) => (s.do === 'forward' ? (
              <div key={i} className="space-y-1">
                <Label htmlFor={`mail-rule-to-${i}`}>Send the Copy To</Label>
                <Input id={`mail-rule-to-${i}`} type="text" inputMode="email" autoComplete="off" value={s.to} onChange={(e) => patchStep(i, { ...s, to: e.target.value })} placeholder="name@company.com, other@company.com" />
                <p className="text-xs text-muted-foreground">Separate several addresses with a comma. Everyone gets the same email and sees the other addresses.</p>
                {!s.to && editing.missing && <p className="text-xs text-muted-foreground">We have no address for {editing.missing}. Type it here.</p>}
              </div>
            ) : s.do === 'label' ? (
              <div key={i} className="space-y-1">
                <Label htmlFor={`mail-rule-label-${i}`}>Label</Label>
                <Input id={`mail-rule-label-${i}`} value={s.label} onChange={(e) => patchStep(i, { ...s, label: e.target.value })} maxLength={60} />
              </div>
            ) : null))}
            <AskFirst id="mail-rule-ask" checked={!!editing.rule.ask_first} onChange={(v) => patch({ rule: { ...editing.rule, ask_first: v } })} />
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={!!problem || !editing.name.trim() || busy === 'save'} onClick={() => { void save(); }}>
                {busy === 'save' && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}{editing.id ? 'Save' : 'Turn it on'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              {problem && <span className="text-xs text-muted-foreground">{problem}</span>}
            </div>
          </Card>
        )}

        <section className="space-y-2">
          {rules === null ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground mx-auto" /> : rules.length === 0 ? !editing && (
            <HubEmptyState icon={Workflow} title="No email rules yet"
              description={canManage ? 'Describe one in your own words above. You check it before it starts.' : 'A workspace owner or admin can add rules.'}
              action={canManage ? <Button size="sm" variant="outline" onClick={() => setSaid(EXAMPLES[0])}>Try an example</Button> : undefined} />
          ) : rules.filter((r) => r.id !== editing?.id).map((r) => (
            <Card key={r.id} className="p-4 space-y-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-base font-semibold"><span className="truncate">{r.name}</span>
                    {r.isPrivate && <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" aria-label="Only you see this rule" />}
                    {!r.active && <Badge variant="neutral">Off</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">{r.rule.sources.length > 1 ? 'Mailboxes' : 'Mailbox'}: {mailboxNames(r.rule)}</p>
                  {r.rule.words && <p className="text-xs text-muted-foreground">Your first words: “{r.rule.words}”</p>}
                </div>
                {canManage && (
                  <>
                    <Switch checked={r.active} disabled={busy === r.id} aria-label={`${r.name} is on`}
                      onCheckedChange={(v) => { void act(r.id, 'Could not change the rule', async () => { await mailRulesApi.setActive(workspaceId, r.id, v); await load(); }); }} />
                    {r.steps && (
                      <Button size="icon" variant="ghost" className="h-7 w-7" title="Edit" aria-label={`Edit ${r.name}`}
                        onClick={() => { setSaid(r.rule.words ?? ''); setEditing({ id: r.id, name: r.name, rule: r.rule, steps: r.steps!, active: r.active, missing: null }); }}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    <Button size={confirmDelete === r.id ? 'sm' : 'icon'} variant={confirmDelete === r.id ? 'destructive' : 'ghost'} className={confirmDelete === r.id ? 'h-7' : 'h-7 w-7'}
                      title="Delete" aria-label={`Delete ${r.name}`} disabled={busy === r.id}
                      onBlur={() => setConfirmDelete(null)}
                      onClick={() => {
                        if (confirmDelete !== r.id) { setConfirmDelete(r.id); return; }
                        void act(r.id, 'Could not delete the rule', async () => { await mailRulesApi.remove(workspaceId, r.id); setConfirmDelete(null); await load(); onWaitingChanged(); });
                      }}>
                      {confirmDelete === r.id ? 'Delete rule' : <Trash2 className="w-3.5 h-3.5" />}
                    </Button>
                  </>
                )}
              </div>
              <Sentence rule={r.rule} steps={r.steps} workflow={`/automations?flow=${r.id}`} />
              <div className="flex flex-wrap items-start justify-between gap-3 border-t border-hairline pt-3">
                <AskFirst id={`ask-${r.id}`} checked={!!r.rule.ask_first} disabled={!canManage || !r.steps || busy === r.id}
                  onChange={(v) => { void act(r.id, 'Could not change the rule', async () => {
                    await mailRulesApi.save(workspaceId, { id: r.id, name: r.name, rule: { ...r.rule, ask_first: v }, steps: r.steps!, active: r.active });
                    await load();
                  }); }} />
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>Last 30 days: {r.matched30d} {r.matched30d === 1 ? 'email' : 'emails'}</span>
                  {canManage && isModuleAvailable('flows-toolkit') && <Link to={`/automations?flow=${r.id}`} onClick={onClose} className="inline-flex items-center gap-1 text-primary hover:underline"><Workflow className="w-3.5 h-3.5" />Open the workflow</Link>}
                </div>
              </div>
            </Card>
          ))}
        </section>
      </DialogContent>
    </Dialog>
  );
};

/** How many emails wait for a decision, for the sidebar row. */
export function useMailRulesWaiting(workspaceId: string | null): { waiting: number; reload: () => void } {
  const [waiting, setWaiting] = useState(0);
  const reload = useCallback(() => {
    if (!workspaceId) return;
    mailRulesApi.waitingCount(workspaceId).then(setWaiting, (e: Error) => console.error('[mail-rules] waiting count', e.message));
  }, [workspaceId]);
  useEffect(() => { reload(); }, [reload]);
  return { waiting, reload };
}
