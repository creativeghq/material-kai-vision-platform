import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Input } from '@/components/core/ui/input';
import { MoneyInput } from '@/components/core/ui/money-input';
import { Label } from '@/components/core/ui/label';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import { Checkbox } from '@/components/core/ui/checkbox';
import { B2B_COMPANY_TYPES } from '@/config/b2bCompanyTypes';
import { riskyVariablesIn, SENSITIVITY_PRESENTATION } from '@/services/flows/triggerVariables';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/core/ui/select';
import type {
  ActionNodeData,
  SendSmsConfig,
  SendWhatsAppConfig,
  SendCampaignConfig,
  SendPriceAlertConfig,
  SendEmailConfig,
  SendQuoteConfig,
  BuildQuoteConfig,
  HttpRequestConfig,
  CreateNotificationConfig,
  SendPushConfig,
  ApproveQuoteConfig,
  AssignUserConfig,
  AddTagConfig,
  AddNoteConfig,
  CreateLeadConfig,
  UpdateContactConfig,
  UpdateProductConfig,
  CreateTaskConfig,
  GmailModifyConfig,
  ForwardMessageConfig,
  LabelMessageConfig,
  CommentReplyConfig,
  AdvanceDealStageConfig,
  CreatePlannedPaymentConfig,
  LinkDocumentConfig,
  RunEdgeFunctionConfig,
  LogEventConfig,
  SendAgentMessageConfig,
  CreateMoodboardConfig,
  AddToMoodboardConfig,
  WebSearchConfig,
  FirecrawlScrapeConfig,
  ApolloEnrichConfig,
  HunterFindContactsConfig,
  ZeroBounceValidateConfig,
} from '@/services/flows/types';
import { EntityPicker } from './EntityPicker';
import { EmailTemplateSelect } from './EmailTemplateSelect';

/**
 * A pre-save hint for the HTTP Request URL (#357 AE-10).
 *
 * Deliberately NOT the gate — `assertSafeUrl` in flow-engine is, and it resolves DNS, which a
 * form cannot. This catches the shapes a person can see they typed: a non-https scheme, and the
 * literal private/loopback/metadata hosts. Returns null when there is nothing useful to say,
 * including for a URL carrying a `{{template}}` whose real value is unknowable here.
 */
/**
 * Names the risky variables an outbound field is about to send (#357 AE-14).
 *
 * The variables helper says what each token IS; this says what THIS message is about to do with
 * one. A capability link pasted into a body that goes to a different recipient hands them the
 * capability — the flow saves cleanly, the send succeeds, and nothing anywhere says so.
 *
 * Read out of the text, not out of what was clicked: a config can be typed, pasted, or restored
 * from a saved flow, and only the text itself says what will actually be sent.
 */
const OutboundVariableWarning: React.FC<{ text: string | undefined }> = ({ text }) => {
  const risky = riskyVariablesIn(text || '');
  if (risky.length === 0) return null;
  return (
    <div className="rounded-sm border border-hairline bg-surface-sunken px-2 py-1.5 text-[10px] leading-tight">
      {risky.map((r) => (
        <div key={r.key} className="flex items-start gap-1.5">
          <ShieldAlert className="h-3 w-3 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden />
          <span className="text-muted-foreground">
            <code className="font-mono text-foreground">{r.key}</code> — {SENSITIVITY_PRESENTATION[r.sensitivity].note}
          </span>
        </div>
      ))}
    </div>
  );
};

function httpUrlHint(url: string | undefined): string | null {
  const v = String(url ?? '').trim();
  if (!v) return null;
  if (v.includes('{{')) return null;
  if (!/^https:\/\//i.test(v)) {
    return /^https?:\/\//i.test(v)
      ? 'Only https:// is accepted — this will be refused when the flow runs.'
      : 'Enter a full https:// URL.';
  }
  const host = v.replace(/^https:\/\//i, '').split(/[/?#]/)[0].toLowerCase();
  const privateHost = host === 'localhost'
    || host === '169.254.169.254'
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || host.endsWith('.internal') || host.endsWith('.local');
  return privateHost
    ? 'That looks like a private or internal address — it will be refused when the flow runs.'
    : null;
}

/** JSON editor for a `Record<string,string>` fields map. Keeps a free-text draft so typing invalid
 *  intermediate JSON doesn't reset the cursor; commits to onChange only when the draft parses to an
 *  object. Used by update_contact / update_product. */
function FieldsJsonEditor({ value, onChange, label, hint }: {
  value: Record<string, string> | undefined;
  onChange: (fields: Record<string, string>) => void;
  label: string;
  hint?: string;
}) {
  const [draft, setDraft] = React.useState(() => JSON.stringify(value ?? {}, null, 2));
  const [valid, setValid] = React.useState(true);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Textarea
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          try {
            const parsed = JSON.parse(next);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) { setValid(true); onChange(parsed); }
            else setValid(false);
          } catch { setValid(false); }
        }}
        rows={4}
        className={`text-xs font-mono ${valid ? '' : 'border-destructive'}`}
        placeholder={'{\n  "status": "active"\n}'}
      />
      {!valid && <p className="text-[10px] text-destructive">Enter a valid JSON object.</p>}
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

interface ActionConfigFormProps {
  data: ActionNodeData;
  onChange: (config: Record<string, unknown>) => void;
}

export function ActionConfigForm({ data, onChange }: ActionConfigFormProps) {
  const uid = React.useId();
  const config = data.config;

  switch (data.actionType) {
    case 'send_sms': {
      const cfg = config as SendSmsConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-to`} className="text-xs">To (Phone Number)</Label>
            <Input id={`${uid}-to`}
              value={cfg.to || ''}
              onChange={(e) => onChange({ ...cfg, to: e.target.value })}
              placeholder="{{trigger.data.phone}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-message`} className="text-xs">Message</Label>
            <Textarea id={`${uid}-message`}
              value={cfg.message || ''}
              onChange={(e) => onChange({ ...cfg, message: e.target.value })}
              placeholder="Hello {{trigger.data.name}}!"
              rows={3}
              className="text-sm"
            />
          </div>
        </div>
      );
    }

    case 'send_whatsapp': {
      const cfg = config as SendWhatsAppConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Sends via your connected WhatsApp number (Zernio). Cold/marketing sends outside the
            24h window require a Meta-approved template name.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-to-2`} className="text-xs">To (Phone Number)</Label>
            <Input id={`${uid}-to-2`}
              value={cfg.to || ''}
              onChange={(e) => onChange({ ...cfg, to: e.target.value })}
              placeholder="{{trigger.data.phone}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-message-2`} className="text-xs">Message</Label>
            <Textarea id={`${uid}-message-2`}
              value={cfg.message || ''}
              onChange={(e) => onChange({ ...cfg, message: e.target.value })}
              placeholder="Hi {{trigger.data.name}}, ..."
              rows={3}
              className="text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-template-id`} className="text-xs">Template Name (optional)</Label>
            <Input id={`${uid}-template-id`}
              value={cfg.template_id || ''}
              onChange={(e) => onChange({ ...cfg, template_id: e.target.value })}
              placeholder="order_update"
              className="h-8 text-sm"
            />
          </div>
        </div>
      );
    }

    case 'send_email': {
      const cfg = config as SendEmailConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-to-3`} className="text-xs">To (Email)</Label>
            <Input id={`${uid}-to-3`}
              value={cfg.to || ''}
              onChange={(e) => onChange({ ...cfg, to: e.target.value })}
              placeholder="{{trigger.data.email}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-from`} className="text-xs">From (optional)</Label>
            <Input id={`${uid}-from`}
              value={cfg.from || ''}
              onChange={(e) => onChange({ ...cfg, from: e.target.value })}
              placeholder="noreply@example.com"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-subject`} className="text-xs">Subject</Label>
            <Input id={`${uid}-subject`}
              value={cfg.subject || ''}
              onChange={(e) => onChange({ ...cfg, subject: e.target.value })}
              placeholder="Welcome to our platform!"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-body`} className="text-xs">Body</Label>
            <Textarea id={`${uid}-body`}
              value={cfg.body || ''}
              onChange={(e) => onChange({ ...cfg, body: e.target.value })}
              placeholder="Hello {{trigger.data.name}}..."
              rows={4}
              className="text-sm"
            />
            {/* Subject and body are read together: the warning is about what this email SENDS,
                and a capability link is no safer for being in the subject line. */}
            <OutboundVariableWarning text={`${cfg.subject || ''}\n${cfg.body || ''}`} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-template-id-2`} className="text-xs">Template (optional)</Label>
            <EmailTemplateSelect id={`${uid}-template-id-2`}
              value={cfg.template_id || ''}
              onChange={(slug) => onChange({ ...cfg, template_id: slug })}
            />
            <p className="text-[10px] text-muted-foreground">
              Pick a template you designed in Email Marketing, or a platform one. Its {'{{tag}}'}
              placeholders are filled from the variables below, and Subject/Body above are ignored.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-variables`} className="text-xs">Template variables (JSON, optional)</Label>
            <Textarea id={`${uid}-variables`}
              value={cfg.variables || ''}
              onChange={(e) => onChange({ ...cfg, variables: e.target.value })}
              placeholder={'{ "firstName": "{{trigger.data.client_name}}" }'}
              rows={3}
              className="text-sm font-mono"
            />
            {/* A template's variables end up in the same email — mapping a capability link into a
                tag is the same act as pasting it into the body. */}
            <OutboundVariableWarning text={cfg.variables} />
            <p className="text-[10px] text-muted-foreground">
              Maps the template's {'{{tag}}'} names to values. Values can use {'{{trigger.data.*}}'} —
              see Available variables above.
            </p>
          </div>
        </div>
      );
    }

    case 'send_push': {
      const cfg = config as SendPushConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-user-id`} className="text-xs">User</Label>
            <EntityPicker id={`${uid}-user-id`}
              entityType="user"
              value={cfg.user_id || ''}
              onSelect={(id) => onChange({ ...cfg, user_id: id })}
              placeholder="Select user..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title`} className="text-xs">Title</Label>
            <Input id={`${uid}-title`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="New update!"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-body-2`} className="text-xs">Body</Label>
            <Textarea id={`${uid}-body-2`}
              value={cfg.body || ''}
              onChange={(e) => onChange({ ...cfg, body: e.target.value })}
              placeholder="Push notification message..."
              rows={2}
              className="text-sm"
            />
          </div>
        </div>
      );
    }

    case 'send_quote': {
      const cfg = config as SendQuoteConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-quote-id`} className="text-xs">Quote</Label>
            <EntityPicker id={`${uid}-quote-id`}
              entityType="quote"
              value={cfg.quote_id || ''}
              onSelect={(id) => onChange({ ...cfg, quote_id: id })}
              placeholder="Select quote..."
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${uid}-send-email`} className="text-xs">Send via Email</Label>
            <Switch id={`${uid}-send-email`}
              checked={cfg.send_email ?? true}
              onCheckedChange={(val) => onChange({ ...cfg, send_email: val })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${uid}-send-sms`} className="text-xs">Send via SMS</Label>
            <Switch id={`${uid}-send-sms`}
              checked={cfg.send_sms ?? false}
              onCheckedChange={(val) => onChange({ ...cfg, send_sms: val })}
            />
          </div>
        </div>
      );
    }

    case 'build_quote': {
      const cfg = config as BuildQuoteConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-user-id-2`} className="text-xs">User</Label>
            <EntityPicker id={`${uid}-user-id-2`}
              entityType="user"
              value={cfg.user_id || ''}
              onSelect={(id) => onChange({ ...cfg, user_id: id })}
              placeholder="Select user..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-name`} className="text-xs">Quote Name</Label>
            <Input id={`${uid}-name`}
              value={cfg.name || ''}
              onChange={(e) => onChange({ ...cfg, name: e.target.value })}
              placeholder="Auto-generated Quote"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-items`} className="text-xs">Items (JSON Path)</Label>
            <Input id={`${uid}-items`}
              value={cfg.items || ''}
              onChange={(e) => onChange({ ...cfg, items: e.target.value })}
              placeholder="{{trigger.data.items}}"
              className="h-8 text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    case 'approve_quote': {
      const cfg = config as ApproveQuoteConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-quote-id-2`} className="text-xs">Quote</Label>
            <EntityPicker id={`${uid}-quote-id-2`}
              entityType="quote"
              value={cfg.quote_id || ''}
              onSelect={(id) => onChange({ ...cfg, quote_id: id })}
              placeholder="Select quote..."
            />
          </div>
        </div>
      );
    }

    case 'http_request': {
      const cfg = config as HttpRequestConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-url`} className="text-xs">URL</Label>
            <Input id={`${uid}-url`}
              value={cfg.url || ''}
              onChange={(e) => onChange({ ...cfg, url: e.target.value })}
              placeholder="https://api.example.com/webhook"
              className="h-8 text-sm"
            />
            {/*
              #357 AE-10. The engine refuses a non-public or non-https URL through the shared
              SSRF guard, and that is the enforcement. This says so BEFORE saving, because the
              alternative is a flow that looks fine, saves fine, and fails at run time inside a
              run log — the point at which nobody is watching. It is a hint, never the gate.
            */}
            {httpUrlHint(cfg.url) && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">{httpUrlHint(cfg.url)}</p>
            )}
            <p className="text-[11px] text-muted-foreground">
              Must be a public <code>https://</code> address. Internal and private addresses are
              refused when the flow runs.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-method`} className="text-xs">Method</Label>
            <Select
              value={cfg.method || 'POST'}
              onValueChange={(val) => onChange({ ...cfg, method: val })}
            >
              <SelectTrigger id={`${uid}-method`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="GET">GET</SelectItem>
                <SelectItem value="POST">POST</SelectItem>
                <SelectItem value="PUT">PUT</SelectItem>
                <SelectItem value="PATCH">PATCH</SelectItem>
                <SelectItem value="DELETE">DELETE</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-body-3`} className="text-xs">Body (JSON)</Label>
            <Textarea id={`${uid}-body-3`}
              value={cfg.body || ''}
              onChange={(e) => onChange({ ...cfg, body: e.target.value })}
              placeholder='{"key": "{{trigger.data.value}}"}'
              rows={3}
              className="text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-timeout-ms`} className="text-xs">Timeout (ms)</Label>
            <Input id={`${uid}-timeout-ms`}
              type="number"
              value={cfg.timeout_ms || 30000}
              onChange={(e) => onChange({ ...cfg, timeout_ms: parseInt(e.target.value) || 30000 })}
              className="h-8 text-sm"
            />
          </div>
        </div>
      );
    }

    case 'create_notification': {
      const cfg = config as CreateNotificationConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-user-id-3`} className="text-xs">User</Label>
            <EntityPicker id={`${uid}-user-id-3`}
              entityType="user"
              value={cfg.user_id || ''}
              onSelect={(id) => onChange({ ...cfg, user_id: id })}
              placeholder="Select user..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title-2`} className="text-xs">Title</Label>
            <Input id={`${uid}-title-2`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="Notification title"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-body-4`} className="text-xs">Body</Label>
            <Textarea id={`${uid}-body-4`}
              value={cfg.body || ''}
              onChange={(e) => onChange({ ...cfg, body: e.target.value })}
              placeholder="Notification message..."
              rows={2}
              className="text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-type`} className="text-xs">Type</Label>
            <Select
              value={cfg.type || 'info'}
              onValueChange={(val) => onChange({ ...cfg, type: val })}
            >
              <SelectTrigger id={`${uid}-type`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="info">Info</SelectItem>
                <SelectItem value="success">Success</SelectItem>
                <SelectItem value="warning">Warning</SelectItem>
                <SelectItem value="error">Error</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      );
    }

    case 'assign_user': {
      const cfg = config as AssignUserConfig;
      const entityPickerType = cfg.entity_type === 'quote' ? 'quote' as const
        : cfg.entity_type === 'contact' ? 'contact' as const
        : 'product' as const;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-type`} className="text-xs">Entity Type</Label>
            <Select
              value={cfg.entity_type || 'contact'}
              onValueChange={(val) => onChange({ ...cfg, entity_type: val, entity_id: '' })}
            >
              <SelectTrigger id={`${uid}-entity-type`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="contact">Contact</SelectItem>
                <SelectItem value="quote">Quote</SelectItem>
                <SelectItem value="product">Product</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-id`} className="text-xs">Entity</Label>
            <EntityPicker id={`${uid}-entity-id`}
              entityType={entityPickerType}
              value={cfg.entity_id || ''}
              onSelect={(id) => onChange({ ...cfg, entity_id: id })}
              placeholder={`Select ${cfg.entity_type || 'contact'}...`}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-assign-to`} className="text-xs">Assign To (Team Member)</Label>
            <EntityPicker id={`${uid}-assign-to`}
              entityType="user"
              value={cfg.assign_to || ''}
              onSelect={(id) => onChange({ ...cfg, assign_to: id })}
              placeholder="Select team member..."
            />
          </div>
        </div>
      );
    }

    case 'add_tag': {
      const cfg = config as AddTagConfig;
      const tagEntityType = cfg.entity_type === 'product' ? 'product' as const
        : cfg.entity_type === 'quote' ? 'quote' as const
        : 'contact' as const;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-type-2`} className="text-xs">Entity Type</Label>
            <Select
              value={cfg.entity_type || 'contact'}
              onValueChange={(val) => onChange({ ...cfg, entity_type: val, entity_id: '' })}
            >
              <SelectTrigger id={`${uid}-entity-type-2`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="contact">Contact</SelectItem>
                <SelectItem value="product">Product</SelectItem>
                <SelectItem value="quote">Quote</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-id-2`} className="text-xs">Entity</Label>
            <EntityPicker id={`${uid}-entity-id-2`}
              entityType={tagEntityType}
              value={cfg.entity_id || ''}
              onSelect={(id) => onChange({ ...cfg, entity_id: id })}
              placeholder={`Select ${cfg.entity_type || 'contact'}...`}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-tag`} className="text-xs">Tag</Label>
            <Input id={`${uid}-tag`}
              value={cfg.tag || ''}
              onChange={(e) => onChange({ ...cfg, tag: e.target.value })}
              placeholder="e.g., vip, priority"
              className="h-8 text-sm"
            />
          </div>
        </div>
      );
    }

    case 'add_note': {
      const cfg = config as AddNoteConfig;
      const noteEntityType = cfg.entity_type === 'quote' ? 'quote' as const
        : 'contact' as const;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-type-3`} className="text-xs">Entity Type</Label>
            <Select
              value={cfg.entity_type || 'contact'}
              onValueChange={(val) => onChange({ ...cfg, entity_type: val, entity_id: '' })}
            >
              <SelectTrigger id={`${uid}-entity-type-3`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="contact">Contact</SelectItem>
                <SelectItem value="quote">Quote</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-entity-id-3`} className="text-xs">Entity</Label>
            <EntityPicker id={`${uid}-entity-id-3`}
              entityType={noteEntityType}
              value={cfg.entity_id || ''}
              onSelect={(id) => onChange({ ...cfg, entity_id: id })}
              placeholder={`Select ${cfg.entity_type || 'contact'}...`}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-note`} className="text-xs">Note</Label>
            <Textarea id={`${uid}-note`}
              value={cfg.note || ''}
              onChange={(e) => onChange({ ...cfg, note: e.target.value })}
              placeholder="Auto-generated note..."
              rows={3}
              className="text-sm"
            />
          </div>
        </div>
      );
    }

    case 'create_lead': {
      const cfg = config as CreateLeadConfig;
      const fields: Array<[keyof CreateLeadConfig, string]> = [
        ['name', 'Name'], ['email', 'Email'], ['phone', 'Phone'], ['title', 'Interest'], ['request', 'Request'],
      ];
      return (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Creates the lead for the conversation in <code>{'{{trigger.data.source_ref}}'}</code>. Running it again for the
            same conversation returns the existing lead. Outputs <code>lead_id</code>, <code>created</code> and <code>owner_user_id</code>.
          </p>
          {fields.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label className="text-xs">{label}</Label>
              <Input value={cfg[key] || ''} onChange={(e) => onChange({ ...cfg, [key]: e.target.value })} className="h-8 text-sm" />
            </div>
          ))}
        </div>
      );
    }

    case 'update_contact': {
      const cfg = config as UpdateContactConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-contact-id`} className="text-xs">Contact</Label>
            <EntityPicker id={`${uid}-contact-id`}
              entityType="contact"
              value={cfg.contact_id || ''}
              onSelect={(id) => onChange({ ...cfg, contact_id: id })}
              placeholder="Select contact..."
            />
          </div>
          <FieldsJsonEditor
            label="Fields to Update (JSON)"
            value={cfg.fields}
            onChange={(fields) => onChange({ ...cfg, fields })}
            hint="Allowlisted contact fields only (name, email, phone, status, lead_status…). Values may use {{trigger.data.x}}."
          />
        </div>
      );
    }

    case 'link_document': {
      const cfg = config as LinkDocumentConfig;
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-document-kind`} className="text-xs">Document</Label>
              <Select
                value={cfg.document_kind || 'invoice'}
                onValueChange={(v) => onChange({ ...cfg, document_kind: v as LinkDocumentConfig['document_kind'] })}
              >
                <SelectTrigger id={`${uid}-document-kind`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="invoice">Invoice</SelectItem>
                  <SelectItem value="order">Order</SelectItem>
                  <SelectItem value="quote">Quote</SelectItem>
                  <SelectItem value="expense">Expense</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-target-kind`} className="text-xs">Attach to</Label>
              <Select
                value={cfg.target_kind || 'deal'}
                onValueChange={(v) => onChange({ ...cfg, target_kind: v as LinkDocumentConfig['target_kind'] })}
              >
                <SelectTrigger id={`${uid}-target-kind`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="deal">A deal</SelectItem>
                  <SelectItem value="project">A project</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-document-id`} className="text-xs">Document Id</Label>
            <Input id={`${uid}-document-id`}
              value={cfg.document_id || ''}
              onChange={(e) => onChange({ ...cfg, document_id: e.target.value })}
              placeholder="{{trigger.data.invoice_id}}"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-target-id`} className="text-xs">Target Id</Label>
            <Input id={`${uid}-target-id`}
              value={cfg.target_id || ''}
              onChange={(e) => onChange({ ...cfg, target_id: e.target.value })}
              placeholder="{{trigger.data.deal_id}} — leave blank to detach"
            />
            <p className="text-[11px] text-muted-foreground">
              Attaching to a PROJECT is usually unnecessary: the document chain already carries the
              job down from its parent. This is mainly for the deal, which nothing derives.
            </p>
          </div>
        </div>
      );
    }

    case 'create_planned_payment': {
      const cfg = config as CreatePlannedPaymentConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title-3`} className="text-xs">What it is for</Label>
            <Input id={`${uid}-title-3`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="e.g. Chase {{trigger.data.invoice_number}}"
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-amount`} className="text-xs">Amount</Label>
              <MoneyInput id={`${uid}-amount`}
                value={cfg.amount}
                onValueChange={(v) => onChange({ ...cfg, amount: v ?? undefined })}
                placeholder="0.00"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-direction`} className="text-xs">Direction</Label>
              <Select
                value={cfg.direction || 'out'}
                onValueChange={(v) => onChange({ ...cfg, direction: v as 'in' | 'out' })}
              >
                <SelectTrigger id={`${uid}-direction`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">Money In</SelectItem>
                  <SelectItem value="out">Money Out</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-currency`} className="text-xs">Currency</Label>
              <Input id={`${uid}-currency`}
                value={cfg.currency || ''}
                onChange={(e) => onChange({ ...cfg, currency: e.target.value })}
                placeholder="EUR"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-scheduled-for`} className="text-xs">Scheduled For</Label>
            <Input id={`${uid}-scheduled-for`}
              type="date"
              value={cfg.scheduled_for || ''}
              onChange={(e) => onChange({ ...cfg, scheduled_for: e.target.value })}
            />
            <p className="text-[11px] text-muted-foreground">
              Required. Nothing here derives &quot;today&quot; — a schedule with no date is not a schedule.
            </p>
          </div>
          <p className="text-[11px] text-muted-foreground">
            This adds a forecast entry and moves no money. Settling it is still a recorded payment.
          </p>
        </div>
      );
    }

    case 'advance_deal_stage': {
      const cfg = config as AdvanceDealStageConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-deal-id`} className="text-xs">Deal</Label>
            <Input id={`${uid}-deal-id`}
              value={cfg.deal_id || ''}
              onChange={(e) => onChange({ ...cfg, deal_id: e.target.value })}
              placeholder="Deal id, or {{trigger.data.deal_id}}"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-stage`} className="text-xs">Move to stage</Label>
            <Input id={`${uid}-stage`}
              value={cfg.stage || ''}
              onChange={(e) => onChange({ ...cfg, stage: e.target.value })}
              placeholder="Stage key, e.g. won"
            />
            <p className="text-[11px] text-muted-foreground">
              Stages belong to the deal&apos;s TYPE. A stage from another pipeline is refused by the
              database, so the run log will say so rather than moving it somewhere impossible.
            </p>
          </div>
        </div>
      );
    }

    case 'comment_reply':
    case 'comment_private_reply': {
      const cfg = config as CommentReplyConfig;
      return (
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">
            {data.actionType === 'comment_private_reply'
              ? 'Sends the commenter a direct message. Instagram and Facebook allow one per comment, within a limited time after it was posted.'
              : 'Posts a reply under the comment, visible to everyone who can see the post. Keep order details and personal information out of it.'}
            {' '}Use it after a &ldquo;Social Comment Received&rdquo; trigger, with a condition on the comment text for keywords.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-message-3`} className="text-xs">Message</Label>
            <Textarea id={`${uid}-message-3`} rows={3} value={cfg.message || ''} onChange={(e) => onChange({ ...cfg, message: e.target.value })} placeholder="Thanks! We've sent you the details by message." />
          </div>
        </div>
      );
    }

    case 'forward_message': {
      const cfg = config as ForwardMessageConfig;
      return (
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">Works after an &ldquo;Email Arrived&rdquo; trigger.</p>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-copy-to`} className="text-xs">Send To</Label>
            <Input id={`${uid}-copy-to`} type="text" inputMode="email" value={cfg.to || ''} onChange={(e) => onChange({ ...cfg, to: e.target.value })} placeholder="accounts@example.com, office@example.com" />
            <p className="text-[11px] text-muted-foreground">Separate several addresses with a comma.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-copy-note`} className="text-xs">Note (optional)</Label>
            <Textarea id={`${uid}-copy-note`} rows={2} value={cfg.note || ''} onChange={(e) => onChange({ ...cfg, note: e.target.value })} placeholder="A line above the forwarded email" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={cfg.with_attachments !== false} onChange={(e) => onChange({ ...cfg, with_attachments: e.target.checked })} />
            Include the attachments
          </label>
        </div>
      );
    }

    case 'label_message': {
      const cfg = config as LabelMessageConfig;
      return (
        <div className="space-y-1.5">
          <Label htmlFor={`${uid}-message-label`} className="text-xs">Label</Label>
          <Input id={`${uid}-message-label`} value={cfg.label || ''} onChange={(e) => onChange({ ...cfg, label: e.target.value })} placeholder="Accounting" />
          <p className="text-[11px] text-muted-foreground">Works after an &ldquo;Email Arrived&rdquo; trigger. A label that does not exist yet is made.</p>
        </div>
      );
    }

    case 'file_supplier_document':
      return <p className="text-xs text-muted-foreground">Files every PDF or photo on the email that started this flow. Nothing is booked until you review it.</p>;

    case 'gmail_modify': {
      const cfg = config as GmailModifyConfig;
      const flag = (key: 'archive' | 'mark_read' | 'star', label: string) => (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!cfg[key]} onChange={(e) => onChange({ ...cfg, [key]: e.target.checked })} />
          {label}
        </label>
      );
      return (
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground">
            Acts on the thread that started this flow. Use it after an &ldquo;Email Received (Shared Gmail)&rdquo; trigger; it
            refuses any mailbox that is not a shared one of this workspace.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-add-labels`} className="text-xs">Add labels</Label>
            <Input id={`${uid}-add-labels`} value={cfg.add_labels || ''} onChange={(e) => onChange({ ...cfg, add_labels: e.target.value })} placeholder="Suppliers, Orders" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-remove-labels`} className="text-xs">Remove labels (optional)</Label>
            <Input id={`${uid}-remove-labels`} value={cfg.remove_labels || ''} onChange={(e) => onChange({ ...cfg, remove_labels: e.target.value })} placeholder="Inbox, Unread" />
          </div>
          {flag('archive', 'Archive (skip the inbox)')}
          {flag('mark_read', 'Mark as read')}
          {flag('star', 'Star')}
        </div>
      );
    }

    case 'create_task': {
      const cfg = config as CreateTaskConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-project-id`} className="text-xs">Project</Label>
            <Input id={`${uid}-project-id`}
              value={cfg.project_id || ''}
              onChange={(e) => onChange({ ...cfg, project_id: e.target.value })}
              placeholder="Project id, or {{trigger.data.project_id}}"
            />
            <p className="text-[11px] text-muted-foreground">
              Checked against this workspace before anything is written — a flow naming another
              tenant&apos;s project creates nothing and says so in the run log.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title-4`} className="text-xs">Title</Label>
            <Input id={`${uid}-title-4`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="What needs doing. May use {{trigger.data.x}}."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-description`} className="text-xs">Description (optional)</Label>
            <Input id={`${uid}-description`}
              value={cfg.description || ''}
              onChange={(e) => onChange({ ...cfg, description: e.target.value })}
              placeholder="Details for whoever picks it up"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-due-date`} className="text-xs">Due Date</Label>
              <Input id={`${uid}-due-date`}
                type="date"
                value={cfg.due_date || ''}
                onChange={(e) => onChange({ ...cfg, due_date: e.target.value })}
              />
              <p className="text-[11px] text-muted-foreground">Left blank = no due date.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-visibility`} className="text-xs">Visible To</Label>
              <Select
                value={cfg.visibility || 'internal'}
                onValueChange={(v) => onChange({ ...cfg, visibility: v as 'internal' | 'client_visible' })}
              >
                <SelectTrigger id={`${uid}-visibility`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="internal">The Team Only</SelectItem>
                  <SelectItem value="client_visible">The Client Too</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
      );
    }

    case 'update_product': {
      const cfg = config as UpdateProductConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-product-id`} className="text-xs">Product</Label>
            <EntityPicker id={`${uid}-product-id`}
              entityType="product"
              value={cfg.product_id || ''}
              onSelect={(id) => onChange({ ...cfg, product_id: id })}
              placeholder="Select product..."
            />
          </div>
          <FieldsJsonEditor
            label="Fields to Update (JSON)"
            value={cfg.fields}
            onChange={(fields) => onChange({ ...cfg, fields })}
            hint="Allowlisted product fields only (name, description, status, sku, category…). Values may use {{trigger.data.x}}."
          />
        </div>
      );
    }

    case 'run_edge_function': {
      const cfg = config as RunEdgeFunctionConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-function-name`} className="text-xs">Function</Label>
            <EntityPicker id={`${uid}-function-name`}
              entityType="edge_function"
              value={cfg.function_name || ''}
              onSelect={(id) => onChange({ ...cfg, function_name: id })}
              placeholder="Select edge function..."
              allowTemplateValue={false}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-payload`} className="text-xs">Payload (JSON)</Label>
            <Textarea id={`${uid}-payload`}
              value={cfg.payload || '{}'}
              onChange={(e) => onChange({ ...cfg, payload: e.target.value })}
              placeholder='{"key": "value"}'
              rows={3}
              className="text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    case 'log_event': {
      const cfg = config as LogEventConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-table`} className="text-xs">Table</Label>
            <Input id={`${uid}-table`}
              value={cfg.table || ''}
              onChange={(e) => onChange({ ...cfg, table: e.target.value })}
              placeholder="e.g., quote_activities"
              className="h-8 text-sm font-mono"
            />
            <p className="text-[10px] text-muted-foreground">
              Writes an audit / dedup-marker row. Pair with an If/Else + Stop to de-duplicate recurring flows.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-row`} className="text-xs">Row (JSON)</Label>
            <Textarea id={`${uid}-row`}
              value={cfg.row || ''}
              onChange={(e) => onChange({ ...cfg, row: e.target.value })}
              placeholder='{"quote_id": "{{trigger.data.quote_id}}", "type": "reminder_sent"}'
              rows={3}
              className="text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    case 'send_agent_message': {
      const cfg = config as SendAgentMessageConfig;
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label htmlFor={`${uid}-use-active-conversation`} className="text-xs">Use Active Conversation</Label>
            <Switch id={`${uid}-use-active-conversation`}
              checked={cfg.use_active_conversation ?? false}
              onCheckedChange={(val) => onChange({ ...cfg, use_active_conversation: val, conversation_id: '', target_user_id: '' })}
            />
          </div>
          {cfg.use_active_conversation ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-target-user-id`} className="text-xs">Target User</Label>
              <EntityPicker id={`${uid}-target-user-id`}
                entityType="user"
                value={cfg.target_user_id || ''}
                onSelect={(id) => onChange({ ...cfg, target_user_id: id })}
                placeholder="Select user..."
              />
              <p className="text-[10px] text-muted-foreground">
                Will use this user's most recent conversation
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-conversation-id`} className="text-xs">Conversation</Label>
              <EntityPicker id={`${uid}-conversation-id`}
                entityType="conversation"
                value={cfg.conversation_id || ''}
                onSelect={(id) => onChange({ ...cfg, conversation_id: id })}
                placeholder="Select conversation..."
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-role`} className="text-xs">Message Role</Label>
            <Select
              value={cfg.role || 'user'}
              onValueChange={(val) => onChange({ ...cfg, role: val })}
            >
              <SelectTrigger id={`${uid}-role`} className="h-8 text-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="user">User</SelectItem>
                <SelectItem value="system">System</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-message-4`} className="text-xs">Message</Label>
            <Textarea id={`${uid}-message-4`}
              value={cfg.message || ''}
              onChange={(e) => onChange({ ...cfg, message: e.target.value })}
              placeholder="Message to inject into the conversation..."
              rows={3}
              className="text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-agent-id`} className="text-xs">Agent</Label>
            <Select
              value={cfg.agent_id || ''}
              onValueChange={(val) => onChange({ ...cfg, agent_id: val })}
            >
              <SelectTrigger id={`${uid}-agent-id`} className="h-8 text-sm">
                <SelectValue placeholder="Select agent (optional)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="search">Search Agent</SelectItem>
                <SelectItem value="interior-designer">Interior Designer</SelectItem>
                <SelectItem value="insights">Insights Agent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${uid}-trigger-agent-response`} className="text-xs">Trigger Agent Response</Label>
            <Switch id={`${uid}-trigger-agent-response`}
              checked={cfg.trigger_agent_response ?? false}
              onCheckedChange={(val) => onChange({ ...cfg, trigger_agent_response: val })}
            />
          </div>
        </div>
      );
    }

    case 'create_moodboard': {
      const cfg = config as CreateMoodboardConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title-5`} className="text-xs">Title</Label>
            <Input id={`${uid}-title-5`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="My Moodboard"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-description-2`} className="text-xs">Description (optional)</Label>
            <Input id={`${uid}-description-2`}
              value={cfg.description || ''}
              onChange={(e) => onChange({ ...cfg, description: e.target.value })}
              placeholder="Collection of materials..."
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-user-id-4`} className="text-xs">Owner</Label>
            <EntityPicker id={`${uid}-user-id-4`}
              entityType="user"
              value={cfg.user_id || ''}
              onSelect={(id) => onChange({ ...cfg, user_id: id })}
              placeholder="Select owner..."
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${uid}-is-public`} className="text-xs">Public</Label>
            <Switch id={`${uid}-is-public`}
              checked={cfg.is_public ?? false}
              onCheckedChange={(val) => onChange({ ...cfg, is_public: val })}
            />
          </div>
        </div>
      );
    }

    case 'add_to_moodboard': {
      const cfg = config as AddToMoodboardConfig;
      return (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-moodboard-id`} className="text-xs">Moodboard</Label>
            <EntityPicker id={`${uid}-moodboard-id`}
              entityType="moodboard"
              value={cfg.moodboard_id || ''}
              onSelect={(id) => onChange({ ...cfg, moodboard_id: id })}
              placeholder="Select moodboard..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-product-id-2`} className="text-xs">Product</Label>
            <EntityPicker id={`${uid}-product-id-2`}
              entityType="product"
              value={cfg.product_id || ''}
              onSelect={(id) => onChange({ ...cfg, product_id: id })}
              placeholder="Select product..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-notes`} className="text-xs">Notes (optional)</Label>
            <Input id={`${uid}-notes`}
              value={cfg.notes || ''}
              onChange={(e) => onChange({ ...cfg, notes: e.target.value })}
              placeholder="Material notes..."
              className="h-8 text-sm"
            />
          </div>
        </div>
      );
    }

    case 'web_search': {
      const cfg = config as WebSearchConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            AI-powered B2B company search using Claude web search. Pick the kind of company to find; specify a country for focused results or leave blank for a broad global search.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-category`} className="text-xs">Product Category</Label>
            <Input id={`${uid}-category`}
              value={cfg.category || ''}
              onChange={(e) => onChange({ ...cfg, category: e.target.value })}
              placeholder="e.g., ceramic tiles, bathroom furniture"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <span className="font-semibold text-foreground text-xs">Company Types</span>
            <div className="grid grid-cols-2 gap-1.5">
              {B2B_COMPANY_TYPES.map((type) => {
                const selected = cfg.company_types?.length ? cfg.company_types : ['manufacturer'];
                return (
                  <label key={type} className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={selected.includes(type)}
                      onCheckedChange={(on) => {
                        const next = on ? [...new Set([...selected, type])] : selected.filter((t) => t !== type);
                        onChange({ ...cfg, company_types: next.length ? next : undefined });
                      }}
                    />
                    {type.replace(/_/g, ' ')}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-keywords-optional-comma-separate`} className="text-xs">Keywords (optional, comma-separated)</Label>
            <Input id={`${uid}-keywords-optional-comma-separate`}
              defaultValue={(cfg.keywords ?? []).join(', ')}
              onBlur={(e) => onChange({ ...cfg, keywords: e.target.value.split(',').map((k) => k.trim()).filter(Boolean) })}
              placeholder="e.g., outlet, stock lots, container export"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-region`} className="text-xs">Region (optional)</Label>
            <Select
              value={cfg.region || ''}
              onValueChange={(val) => onChange({ ...cfg, region: val || undefined, country: val ? undefined : cfg.country })}
            >
              <SelectTrigger id={`${uid}-region`} className="h-8 text-sm">
                <SelectValue placeholder="All Markets (30 Countries)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Markets (30 Countries)</SelectItem>
                <SelectItem value="cee">Central & Eastern Europe</SelectItem>
                <SelectItem value="balkans">Balkans & Turkey</SelectItem>
                <SelectItem value="baltic_nordic">Baltic & Nordic</SelectItem>
                <SelectItem value="western_southern">Western & Southern Europe</SelectItem>
                <SelectItem value="global">Global Manufacturing Hubs</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[10px] text-muted-foreground">
              Leave empty for broad global search
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-country`} className="text-xs">Country (optional)</Label>
            <Input id={`${uid}-country`}
              value={cfg.country || ''}
              onChange={(e) => onChange({ ...cfg, country: e.target.value, region: e.target.value ? undefined : cfg.region })}
              placeholder="Leave empty for all markets"
              className="h-8 text-sm"
            />
            <p className="text-[10px] text-muted-foreground">
              Overrides region. Use for focused single-country results.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-limit`} className="text-xs">Max Results</Label>
            <Input id={`${uid}-limit`}
              type="number"
              value={cfg.limit ?? 30}
              onChange={(e) => onChange({ ...cfg, limit: parseInt(e.target.value) || 30 })}
              className="h-8 text-sm"
              min={1}
              max={50}
            />
          </div>
        </div>
      );
    }

    case 'firecrawl_scrape': {
      const cfg = config as FirecrawlScrapeConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Scrape a company website and extract structured data (about, products, contact info, certifications).
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-url-2`} className="text-xs">Website URL</Label>
            <Input id={`${uid}-url-2`}
              value={cfg.url || ''}
              onChange={(e) => onChange({ ...cfg, url: e.target.value })}
              placeholder="https://company-website.com"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-extract`} className="text-xs">Sections to Extract (optional)</Label>
            <Input id={`${uid}-extract`}
              value={cfg.extract || ''}
              onChange={(e) => onChange({ ...cfg, extract: e.target.value })}
              placeholder="about, products, contact, certifications"
              className="h-8 text-sm"
            />
            <p className="text-[10px] text-muted-foreground">
              Comma-separated. Leave empty to extract all sections.
            </p>
          </div>
        </div>
      );
    }

    case 'apollo_enrich': {
      const cfg = config as ApolloEnrichConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Enrich company data via Apollo.io. Returns industry, employee count, HQ, technologies, revenue, and more.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-company-name`} className="text-xs">Company Name</Label>
            <Input id={`${uid}-company-name`}
              value={cfg.company_name || ''}
              onChange={(e) => onChange({ ...cfg, company_name: e.target.value })}
              placeholder="{{trigger.data.company_name}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-domain`} className="text-xs">Domain (optional)</Label>
            <Input id={`${uid}-domain`}
              value={cfg.domain || ''}
              onChange={(e) => onChange({ ...cfg, domain: e.target.value })}
              placeholder="e.g., paradyz.com"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-country-2`} className="text-xs">Country (optional)</Label>
            <Input id={`${uid}-country-2`}
              value={cfg.country || ''}
              onChange={(e) => onChange({ ...cfg, country: e.target.value })}
              placeholder="e.g., Poland"
              className="h-8 text-sm"
            />
          </div>
        </div>
      );
    }

    case 'hunter_find_contacts': {
      const cfg = config as HunterFindContactsConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Find email contacts via Hunter.io with Apollo.io fallback and ZeroBounce validation.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-domain-2`} className="text-xs">Domain</Label>
            <Input id={`${uid}-domain-2`}
              value={cfg.domain || ''}
              onChange={(e) => onChange({ ...cfg, domain: e.target.value })}
              placeholder="e.g., company.com"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-company-name-2`} className="text-xs">Company Name (If No Domain)</Label>
            <Input id={`${uid}-company-name-2`}
              value={cfg.company_name || ''}
              onChange={(e) => onChange({ ...cfg, company_name: e.target.value })}
              placeholder="{{trigger.data.company_name}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-first-name`} className="text-xs">First Name (optional, for specific person)</Label>
            <Input id={`${uid}-first-name`}
              value={cfg.first_name || ''}
              onChange={(e) => onChange({ ...cfg, first_name: e.target.value })}
              placeholder="John"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-last-name`} className="text-xs">Last Name (optional)</Label>
            <Input id={`${uid}-last-name`}
              value={cfg.last_name || ''}
              onChange={(e) => onChange({ ...cfg, last_name: e.target.value })}
              placeholder="Smith"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-roles`} className="text-xs">Priority Roles (optional)</Label>
            <Input id={`${uid}-roles`}
              value={cfg.roles || ''}
              onChange={(e) => onChange({ ...cfg, roles: e.target.value })}
              placeholder="export, sales, director, manager"
              className="h-8 text-sm"
            />
            <p className="text-[10px] text-muted-foreground">
              Comma-separated. Results prioritized by role match.
            </p>
          </div>
        </div>
      );
    }

    case 'zerobounce_validate': {
      const cfg = config as ZeroBounceValidateConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Validate an email address via ZeroBounce. Returns validity status, free email check, MX record info.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-email`} className="text-xs">Email Address</Label>
            <Input id={`${uid}-email`}
              value={cfg.email || ''}
              onChange={(e) => onChange({ ...cfg, email: e.target.value })}
              placeholder="{{trigger.data.email}}"
              className="h-8 text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    case 'send_campaign': {
      const cfg = config as SendCampaignConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Flips an existing Email-Marketing campaign (draft / paused / scheduled) owned by this
            flow's workspace to <em>sending</em>. Tenant-scoped flows only.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-campaign-id`} className="text-xs">Campaign Id</Label>
            <Input id={`${uid}-campaign-id`}
              value={cfg.campaign_id || ''}
              onChange={(e) => onChange({ ...cfg, campaign_id: e.target.value })}
              placeholder="UUID of an existing email campaign"
              className="h-8 text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    case 'send_price_alert': {
      const cfg = config as SendPriceAlertConfig;
      return (
        <div className="space-y-3">
          <div className="text-xs text-muted-foreground">
            Module-gated (<code>price-monitoring-notifications</code>). Writes a bell notification +
            <code>price_alert_log</code> audit row. Identify the subject with a product or tracked-query id.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-user-id-5`} className="text-xs">Recipient User Id</Label>
            <Input id={`${uid}-user-id-5`}
              value={cfg.user_id || ''}
              onChange={(e) => onChange({ ...cfg, user_id: e.target.value })}
              placeholder="{{trigger.data.user_id}}"
              className="h-8 text-sm font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-alert-type`} className="text-xs">Alert Type</Label>
            <Select
              value={cfg.alert_type || 'price_drop'}
              onValueChange={(v) => onChange({ ...cfg, alert_type: v })}
            >
              <SelectTrigger id={`${uid}-alert-type`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="price_drop">Price Drop</SelectItem>
                <SelectItem value="new_retailer">New retailer</SelectItem>
                <SelectItem value="promo_started">Promo Started</SelectItem>
                <SelectItem value="anomaly_detected">Anomaly Detected</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-title-6`} className="text-xs">Title</Label>
            <Input id={`${uid}-title-6`}
              value={cfg.title || ''}
              onChange={(e) => onChange({ ...cfg, title: e.target.value })}
              placeholder="Price dropped on {{trigger.data.product_name}}"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-body-5`} className="text-xs">Body</Label>
            <Textarea id={`${uid}-body-5`}
              value={cfg.body || ''}
              onChange={(e) => onChange({ ...cfg, body: e.target.value })}
              placeholder="Now {{trigger.data.new_price}} at {{trigger.data.retailer_name}}"
              rows={2}
              className="text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-product-id-3`} className="text-xs">Product Id (optional)</Label>
              <Input id={`${uid}-product-id-3`}
                value={cfg.product_id || ''}
                onChange={(e) => onChange({ ...cfg, product_id: e.target.value })}
                placeholder="{{trigger.data.product_id}}"
                className="h-8 text-sm font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-tracked-query-id`} className="text-xs">Tracked-Query Id (optional)</Label>
              <Input id={`${uid}-tracked-query-id`}
                value={cfg.tracked_query_id || ''}
                onChange={(e) => onChange({ ...cfg, tracked_query_id: e.target.value })}
                placeholder="{{trigger.data.tracked_query_id}}"
                className="h-8 text-sm font-mono"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-action-url`} className="text-xs">Action URL (optional)</Label>
            <Input id={`${uid}-action-url`}
              value={cfg.action_url || ''}
              onChange={(e) => onChange({ ...cfg, action_url: e.target.value })}
              placeholder="/monitoring/{{trigger.data.product_id}}"
              className="h-8 text-sm font-mono"
            />
          </div>
        </div>
      );
    }

    default:
      return null;
  }
}
