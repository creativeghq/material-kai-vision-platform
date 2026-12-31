import type { Capability } from '@/auth/roleCapabilities';

export interface AgentToolEntry {
  id: string;
  name: string;
  desc: string;
  category: string;
  adminOnly?: boolean;
  moduleSlug?: string;
  credits?: number;
  examples?: string[];
  imageRequired?: boolean;
  /**
   * Group this tool with other steps of a multi-step workflow. Tools sharing
   * the same `workflowOf` value render as a numbered strip in the picker
   * with a "Select entire workflow" preset button.
   */
  workflowOf?: string;
  /** 1-based step number within `workflowOf`. Used for ordering + display. */
  workflowStep?: number;
}

export interface AgentDescriptor {
  id: string;
  name: string;
  description: string;
  /** Roles that can invoke this agent. */
  allowedRoles: Array<'viewer' | 'member' | 'admin' | 'owner'>;
  /** Tools available on this agent. */
  tools: AgentToolEntry[];
}

/**
 * One field in a quick-start's collect-then-send form. Rendered generically by
 * ToolkitFormModal. The `key` is referenced from `promptTemplate` as `{{key}}`.
 */
export type ToolkitFormFieldKind = 'text' | 'textarea' | 'number' | 'select' | 'country' | 'country_code' | 'tags' | 'image' | 'clip' | 'website';

export interface ToolkitFormFieldOption {
  value: string;
  label: string;
}

export interface ToolkitFormField {
  /** Template key — referenced as `{{key}}` in `promptTemplate`. */
  key: string;
  /** Label shown above the input. */
  label: string;
  kind: ToolkitFormFieldKind;
  placeholder?: string;
  /** Help text under the field. */
  help?: string;
  /** Required fields block submit until filled. */
  required?: boolean;
  /** Default value (string for all kinds; comma-joined for `tags`). */
  default?: string;
  /** Options for kind='select'. */
  options?: ToolkitFormFieldOption[];
}

/**
 * Deterministic-run descriptor. When a quick-start carries `run`, submitting its
 * form does NOT inject a prompt for the LLM to interpret — instead the collected
 * field values are mapped to the target tool's structured arguments and the tool
 * is invoked directly (mode:'direct_tool' on agent-chat), bypassing the model.
 * RBAC + toolkit gating still apply server-side (the owning toolkit is sent in
 * selected_toolkits; admin-only tools never bind for non-admins).
 */
export interface ToolkitQuickStartRun {
  /** Target agent tool id (must match a registered tool name). */
  tool: string;
  /**
   * Map form-field `key` → tool argument name. Fields not listed map to a tool
   * arg of the same name (identity). Fields that map to nothing are dropped.
   */
  argMap?: Record<string, string>;
  /** Static args merged into every run (e.g. a fixed `action: 'start'`). */
  fixedArgs?: Record<string, unknown>;
  /**
   * Per-tool-arg value coercion (keyed by the RESOLVED tool-arg name):
   *  - 'number'  → Number(value)
   *  - 'boolean' → 'true'/'false' → true/false
   *  - 'csv'     → split on commas → string[]
   *  - 'lines'   → split on newlines/commas → string[]
   * Text fields without a coercion pass through as trimmed strings.
   */
  coerce?: Record<string, 'number' | 'boolean' | 'csv' | 'lines'>;
}

/**
 * Image-generation handoff descriptor for a toolkit quick-start (interior flows).
 */
export interface ToolkitQuickStartGeneration {
  /**
   * Form `image`-field keys whose captured photos become the sent message's
   * attached images, in order (e.g. ['photo'] or ['inspiration','room']).
   */
  imageKeys: string[];
  /**
   * Generation pipeline to force as `selectedGenerationMode` on the send:
   * 'image-edit' | 'redesign' | 'copy-style' | 'floor-plan-render'. Omit to let
   * the interior agent route from the rendered prompt (used by re-light → the
   * lighting tool).
   */
  mode?: string;
  /**
   * Instead of auto-sending, seed the captured photo into a guided builder and
   * open it (the staging wizard collects style/furniture; the gemini-edit canvas
   * collects edit categories). The photo is attached first either way.
   */
  opensModal?: 'virtual-staging' | 'gemini-edit';
}

export interface ToolkitQuickStart {
  /**
   * Short button label, 1–4 words. A BUTTON CAPTION, read next to its toolkit —
   * it is never what the chat says. "This week" is a fine caption on the
   * Appointments card and a meaningless chat bubble on its own; `prompt` below
   * is what the conversation shows in both the LLM and the direct-run path.
   */
  label: string;
  /** One-line explanation shown under the label. */
  description: string;
  /**
   * The sentence this quick-start stands for, written as the user would type it.
   * Injected into the composer + auto-sent for a prompt quick-start; for a `run`
   * quick-start (deterministic, no LLM turn) it is not sent anywhere but still
   * becomes the user's chat bubble — so it must read as a request on its own,
   * never as a fragment that only makes sense under the toolkit heading.
   */
  prompt: string;
  /**
   * What the AGENT says back after a `run` quick-start finishes — first person,
   * past tense, no tool names ("I've pulled up your appointments for the next 7
   * days."). REQUIRED on every `run` quick-start and checked by
   * tests/unit/toolkitCoverage.test.ts.
   */
  done?: string;
  /** Lucide icon name. */
  icon?: string;
  /** Optional workflow_id this quick-start kicks off — used by the WorkflowTracker. */
  workflow_id?: string;
  /**
   * Optional declarative form. When present, clicking the quick-start opens
   * ToolkitFormModal to COLLECT these fields first, then renders
   * `promptTemplate` with the collected values and auto-sends — instead of
   * firing `prompt` and having the agent ask follow-up questions in chat.
   */
  form?: ToolkitFormField[];
  /**
   * Derive the form from the target tool's schema instead of hand-writing it
   * (see toolAutoFields.deriveAutoFields). Enum params become selects carrying
   * EVERY option the z.enum declares, so adding an option to a tool surfaces it
   * in the UI with no frontend edit — which is the point.
   */
  autoFields?: boolean;
  /**
   * Template used with `form`. Placeholders `{{key}}` are substituted with the
   * collected values. Falls back to `prompt` when omitted.
   */
  promptTemplate?: string;
  /**
   * When present, this quick-start runs its target tool deterministically from
   * the collected form values instead of sending a prompt. See ToolkitQuickStartRun.
   */
  run?: ToolkitQuickStartRun;
  /**
   * Image-generation handoff for the interior-design flows. When present, the
   * `form` (which MUST include the `image` field(s) named in `imageKeys`) is the
   * step-by-step capture surface; on submit the captured photo(s) become the
   * message's attached images, the generation pipeline is forced via `mode`, the
   * `promptTemplate` is rendered from the remaining text fields, and ONE complete
   * generation message is auto-sent.
   */
  generation?: ToolkitQuickStartGeneration;
  /**
   * When set, clicking this quick-start opens an interactive design modal in
   * AgentHub (a guided canvas) instead of just sending a prompt.
   */
  opensModal?: 'new-design' | 'virtual-staging' | 'gemini-edit';
  /**
   * When set, clicking this quick-start opens the guided SheetWizardModal with
   * this sheet type pre-selected (the moodboard is chosen inside the wizard).
   * Replaces the old "seed a chat prompt and let the agent ask" flow for
   * presentation sheets. Value is a sheet_type slug (e.g. 'material_board').
   */
  opensSheetWizard?: string;
  /** Hint that this process needs an attached image to do its best work. */
  imageRequired?: boolean;
  /** The form's submit caption, when "Generate" / "Run" would misdescribe it. */
  submitLabel?: string;
}

export interface ToolkitDefinition {
  id: string;
  name: string;
  description: string;
  /** Lucide icon name. */
  icon: string;
  tool_ids: string[];
  /** Visible only to admin/owner. */
  adminOnly?: boolean;
  /** Hidden when the module slug is disabled in public.modules. */
  moduleSlug?: string;
  /** The caller's workspace role must hold one of these; agent-chat drops the cluster's tools otherwise. */
  capability?: Capability | readonly Capability[];
  /** When true, this toolkit is always loaded (cannot be disabled by the user). */
  alwaysOn?: boolean;
  /** Which agents' launchers OFFER this toolkit's quick-starts. `alwaysOn` only. */
  starterAgents?: string[];
  /**
   * 1–4 starter actions surfaced in the ToolkitOnboardingCard the moment the
   * toolkit is enabled (or in the empty state when the chat has no messages
   * yet). Each click pre-fills the chat with `prompt` so the agent has a
   * concrete next step. Without these the user enables the toolkit and is
   * left staring at a blank chat wondering what to ask.
   */
  quick_starts?: ToolkitQuickStart[];
}
