/** `<materialkai-assistant>` — the platform's tools on a merchant's page (#382 Phase 3). */
import { formatMoney } from '@/utils/decimal';
import { referralLink } from './appOrigin';
import { brandStyle, loadBrandFonts } from './theme';
import { createTileCalculator, TILE_CALCULATOR_STYLE, TILE_CALCULATOR_TOOL } from './tileCalculator';
import { ASSISTANT_COPY, SHOWN_OPTIONAL_FIELDS, resolveAssistantLang, type AssistantCopy } from './assistantCopy';

const DEFAULT_API_BASE = 'https://bgbavxtjlbvgplozizxu.supabase.co';

/** One input, projected from the TOOL'S OWN zod schema by the server. */
interface PublicToolField {
  name: string;
  type: 'number' | 'boolean' | 'enum' | 'text';
  required: boolean;
  options?: string[];
  description?: string;
}
interface PublicToolInfo { name: string; label: string; writes: boolean; fields?: PublicToolField[] }

/** What the assistant said about the last result, if the key may spend on that. */
interface AskState { asking: boolean; answer: string | null; pending: boolean }

const STYLE = brandStyle(`
.card { padding:22px; display:grid; gap:16px; }
p.hint { margin:0; font-size:14px; line-height:1.55; }
.actions { display:flex; flex-wrap:wrap; gap:8px; }
.form { display:grid; gap:10px; }
button.go { justify-self:start; }
.result { border-top:1px solid var(--mk-line); padding-top:16px; display:grid; gap:10px; animation:mk-in .25s ease both; }
.headline { font-family:var(--mk-display); font-size:34px; line-height:1.05; font-variant-numeric:tabular-nums; }
.sub { font-size:13px; }
ul.rows { list-style:none; margin:0; padding:0; display:grid; gap:6px; }
ul.rows li { display:flex; justify-content:space-between; gap:10px; font-size:13.5px; padding-bottom:6px; border-bottom:1px solid var(--mk-line); }
ul.rows .n { font-variant-numeric:tabular-nums; color:var(--mk-ink-2); }
.kv { display:grid; gap:4px; font-size:13px; }
.kv div { display:flex; justify-content:space-between; gap:10px; }
.kv .k { color:var(--mk-ink-2); }
.attrib { margin:0; font-size:11px; color:var(--mk-ink-2); }
.attrib a { color:inherit; }
${TILE_CALCULATOR_STYLE}`);

export class MaterialKaiAssistant extends HTMLElement {
  private root: ShadowRoot;
  private tools: PublicToolInfo[] = [];
  private active: string | null = null;
  private result: Record<string, unknown> | null = null;
  private busy = false;
  private ask: AskState = { asking: false, answer: null, pending: false };
  /**
   * The embedder's referral code, when their workspace has one enabled.
   *
   * This is the half of attribution the key cannot do on its own. A visitor who requests a quote
   * today already belongs to the embedder; this is the one who reads a calculator, leaves, and
   * signs up later — the code makes them the embedder's CLIENT rather than an anonymous arrival.
   */
  private referralCode: string | null = null;
  private failure = '';
  private lastArgs: Record<string, unknown> = {};
  private started = false;
  private disposed = false;
  private observer: IntersectionObserver | null = null;
  private tileCalculator: HTMLElement | null = null;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  connectedCallback() {
    loadBrandFonts();
    if (this.pinnedTool === TILE_CALCULATOR_TOOL) {
      this.showTileCalculator();
      return;
    }
    this.render();
    this.observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        this.observer?.disconnect();
        void this.start();
      }
    }, { rootMargin: '200px' });
    this.observer.observe(this);
  }

  disconnectedCallback() {
    this.disposed = true;
    this.observer?.disconnect();
  }

  private get apiBase(): string {
    return (this.getAttribute('api-base') || DEFAULT_API_BASE).replace(/\/$/, '');
  }

  private get apiKey(): string {
    return this.getAttribute('api-key') || '';
  }

  private get copy(): AssistantCopy {
    return ASSISTANT_COPY[resolveAssistantLang(this)];
  }

  private get pinnedTool(): string | null {
    return this.getAttribute('tool')?.trim() || null;
  }

  private money(value: number, currency = 'EUR'): string {
    return formatMoney(value, currency, { locale: this.copy.locale });
  }

  private num(value: unknown): string {
    return new Intl.NumberFormat(this.copy.locale, { maximumFractionDigits: 2 }).format(Number(value ?? 0));
  }

  private toolLabel(t: PublicToolInfo): string {
    return this.copy.tools[t.name] ?? t.label;
  }

  private url(action: string): string {
    return `${this.apiBase}/functions/v1/embed-agent?action=${action}&key=${encodeURIComponent(this.apiKey)}`;
  }

  /** Pure arithmetic, so it renders at once; the key is read when the visitor starts using it. */
  private showTileCalculator() {
    this.active = TILE_CALCULATOR_TOOL;
    this.tools = [{ name: TILE_CALCULATOR_TOOL, label: this.copy.tile.title, writes: false }];
    this.render();
    this.root.addEventListener('focusin', () => void this.checkKey(), { once: true });
  }

  private async checkKey() {
    const res = this.apiKey ? await fetch(this.url('capabilities')).catch(() => null) : null;
    if (!this.apiKey || res?.status === 401 || res?.status === 403) {
      this.failure = !this.apiKey ? this.copy.missingKey : res?.status === 403 ? this.copy.originRefused : this.copy.invalidKey;
      this.render();
      return;
    }
    const body = res?.ok ? await res.json().catch(() => null) : null;
    this.referralCode = typeof body?.referral_code === 'string' ? body.referral_code : null;
    const link = this.root.querySelector<HTMLAnchorElement>('.attrib a');
    if (link) link.href = referralLink('/tools', this.referralCode);
  }

  private async start() {
    if (this.started || this.disposed) return;
    this.started = true;
    if (!this.apiKey) { this.failure = this.copy.missingKey; this.render(); return; }
    try {
      const res = await fetch(this.url('capabilities'));
      if (!res.ok) {
        this.failure = res.status === 403 ? this.copy.originRefused
          : res.status === 401 ? this.copy.invalidKey
            : this.copy.unavailable;
        this.render();
        return;
      }
      const body = await res.json();
      // The one WRITE is not offered as a bare button here. It needs a name and an email, which is
      // a form, and a form the visitor did not ask for is noise on a product page — it appears
      // after a result, where asking for it makes sense.
      this.tools = (body?.tools ?? []).filter((t: PublicToolInfo) => !t.writes);
      this.referralCode = typeof body?.referral_code === 'string' ? body.referral_code : null;
      const pinned = this.pinnedTool;
      if (pinned) {
        this.tools = this.tools.filter((t) => t.name === pinned);
        if (this.tools.length === 0) this.failure = this.copy.toolUnavailable;
        else this.active = pinned;
      }
    } catch {
      this.failure = this.copy.unreachable;
    }
    this.render();
  }

  private async run(name: string, args: Record<string, unknown>) {
    this.busy = true; this.failure = ''; this.lastArgs = args; this.render();
    try {
      const res = await fetch(this.url('run'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: name, args }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error ?? 'failed');
      this.result = (body?.result ?? null) as Record<string, unknown> | null;
      // A new result invalidates the previous explanation — it described the old one.
      this.ask = { asking: false, answer: null, pending: false };
    } catch {
      this.failure = this.copy.runFailed;
      this.result = null;
    } finally {
      this.busy = false;
      this.render();
    }
  }

  // ── Renderers, one per tool, plus a backstop ─────────────────────────────────────────────────

  private renderSpecResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const product = r.product as Record<string, unknown> | null;

    if (product) {
      const h = document.createElement('div');
      h.className = 'headline';
      const price = (product.price ?? product.net_price) as number | null;
      h.textContent = price == null
        ? String(product.name ?? 'Match found')
        : this.money(Number(price), String(product.currency ?? 'EUR'));
      const s = document.createElement('div');
      s.className = 'sub';
      s.textContent = `We have exactly that — ${String(product.name ?? '')}`;
      box.append(h, s);
    } else {
      const s = document.createElement('div');
      s.className = 'sub';
      // A miss is an OFFER, not a refusal — the same rule the design-to-quote skill states.
      s.textContent = 'Nothing in the catalogue matches that exactly, so we will quote it for you.';
      box.appendChild(s);

      const near = (r.near_matches ?? []) as Array<Record<string, unknown>>;
      if (near.length) {
        const ul = document.createElement('ul');
        ul.className = 'rows';
        // Deliberately UNPRICED, matching the endpoint: putting a number on a near match quotes
        // something the merchant never agreed to.
        for (const n of near.slice(0, 5)) {
          const li = document.createElement('li');
          const l = document.createElement('span');
          l.textContent = String(n.name ?? '');
          li.appendChild(l);
          ul.appendChild(li);
        }
        box.appendChild(ul);
      }
    }
    return box;
  }

  private renderKitchenResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const currency = String(r.currency ?? 'EUR');
    const range = r.indicative_range as Record<string, unknown> | null | undefined;
    if (range && Number(range.high) > 0) {
      const whole = (v: unknown) => formatMoney(Number(v), currency, { locale: this.copy.locale, decimals: 0, maxDecimals: 0 });
      const h = document.createElement('div');
      h.className = 'headline';
      h.textContent = `${whole(range.low)} – ${whole(range.high)}`;
      const s = document.createElement('div');
      s.className = 'sub';
      s.textContent = this.copy.kitchen.range(whole(range.per_metre_low), whole(range.per_metre_high), range.vat_included === true);
      box.append(h, s);
      return box;
    }

    const h = document.createElement('div');
    h.className = 'headline';
    h.textContent = this.money(Number(r.subtotal ?? 0), currency);
    const s = document.createElement('div');
    s.className = 'sub';
    const dims = (r.dimensions ?? []) as Array<Record<string, unknown>>;
    const kitchen = this.copy.kitchen;
    s.textContent = kitchen.note
      ? `${kitchen.estimated}. ${kitchen.note}`
      : dims.map((d) => `${d.label}: ${d.value}${d.unit ? ` ${d.unit}` : ''}`).join(' · ') || kitchen.estimated;
    box.append(h, s);

    const sections = (kitchen.note ? [] : (r.sections ?? [])) as Array<Record<string, unknown>>;
    if (sections.length) {
      const ul = document.createElement('ul');
      ul.className = 'rows';
      for (const sec of sections) {
        const li = document.createElement('li');
        const l = document.createElement('span');
        l.textContent = String(sec.section ?? '');
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = this.money(Number(sec.total ?? 0), currency);
        li.append(l, n);
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    return box;
  }

  private renderHeatPumpResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const range = (r.recommendedRange ?? {}) as Record<string, unknown>;

    const h = document.createElement('div');
    h.className = 'headline';
    // The RANGE is the answer, not the raw load: nobody buys a 7.3 kW heat pump.
    h.textContent = range.minKW != null
      ? `${this.num(range.minKW)}–${this.num(range.maxKW)} kW`
      : `${this.num(r.totalDesignKW)} kW`;
    const sub = document.createElement('div');
    sub.className = 'sub';
    const hp = this.copy.heatPump;
    sub.textContent = hp.designLoad(this.num(r.totalDesignKW), this.num(r.flowTempC));
    box.append(h, sub);

    const ul = document.createElement('ul');
    ul.className = 'rows';
    for (const [label, value] of [
      [hp.spaceHeating, `${this.num(r.spaceHeatingKW)} kW`],
      [hp.hotWater, Number(r.dhwKW ?? 0) > 0 ? `${this.num(r.dhwKW)} kW` : ''],
      [hp.specificLoad, `${this.num(r.effectiveWattsPerM2)} W/m²`],
    ] as Array<[string, string]>) {
      if (!value) continue;
      const li = document.createElement('li');
      const l = document.createElement('span');
      l.textContent = label;
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = value;
      li.append(l, n);
      ul.appendChild(li);
    }
    box.appendChild(ul);

    // The caveat travels with the number. A sizing figure shown without what it assumed is the
    // kind of confident answer that gets somebody the wrong unit.
    const emitterNote = hp.emitterNotes
      ? hp.emitterNotes[String(this.lastArgs.emitter ?? '')]
      : (typeof r.emitterNote === 'string' ? r.emitterNote : '');
    for (const text of [emitterNote, hp.estimateNote]) {
      if (!text) continue;
      const note = document.createElement('div');
      note.className = 'sub';
      note.textContent = text;
      box.appendChild(note);
    }
    return box;
  }

  private renderHeatingCostResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const methods = (r.methods ?? []) as Array<Record<string, unknown>>;
    const cheapest = (r.cheapest ?? {}) as Record<string, unknown>;

    const h = document.createElement('div');
    h.className = 'headline';
    h.textContent = cheapest.annualCostEur != null
      ? this.money(Number(cheapest.annualCostEur))
      : '—';
    const hc = this.copy.heatingCost;
    const methodLabel = (m: Record<string, unknown>) => hc.methods?.[String(m.key ?? '')] ?? String(m.label ?? '');
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = cheapest.label
      ? hc.cheapest(methodLabel(cheapest))
      : hc.annual;
    box.append(h, sub);

    if (methods.length) {
      const ul = document.createElement('ul');
      ul.className = 'rows';
      // Ranked, with the gap to the cheapest — the comparison IS the tool.
      for (const m of methods.slice(0, 6)) {
        const li = document.createElement('li');
        const l = document.createElement('span');
        const pct = Number(m.pctVsCheapest ?? 0);
        l.textContent = pct > 0 ? `${methodLabel(m)} (+${pct}%)` : methodLabel(m);
        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = this.money(Number(m.annualCostEur ?? 0));
        li.append(l, n);
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    const note = document.createElement('div');
    note.className = 'sub';
    note.textContent = hc.note;
    box.appendChild(note);
    return box;
  }

  private renderInteriorCostResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const copy = this.copy.interiorCost;
    const currency = String(r.currency ?? 'EUR');
    const selected = r.selected as Record<string, unknown> | null;
    const line = (cls: string, text: string) => {
      const el = document.createElement('div');
      el.className = cls;
      el.textContent = text;
      box.appendChild(el);
    };

    if (!selected) {
      line('headline', copy.individually);
      line('sub', copy.houseNote);
      return box;
    }
    line('headline', copy.from(this.money(Number(selected.total), currency)));
    line('sub', copy.weeks(this.num(selected.weeksMin), this.num(selected.weeksMax)));
    if (Number(r.discountPct) > 0) line('sub', copy.discount(this.num(r.discountPct)));

    const ul = document.createElement('ul');
    ul.className = 'rows';
    for (const p of (r.packages ?? []) as Array<Record<string, unknown>>) {
      const li = document.createElement('li');
      const l = document.createElement('span');
      l.textContent = this.copy.options.design_package?.[String(p.key)] ?? String(p.label ?? '');
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = copy.from(this.money(Number(p.total), currency));
      li.append(l, n);
      ul.appendChild(li);
    }
    box.appendChild(ul);
    line('sub', copy.note);
    return box;
  }

  private renderSearchResult(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    // The search tool proxies MIVAA, whose payload shape is its own; take the first array of
    // objects with a name and show it rather than assuming one key.
    const rows = (Array.isArray(r.results) ? r.results
      : Array.isArray((r as { data?: unknown }).data) ? (r as { data: unknown[] }).data
        : []) as Array<Record<string, unknown>>;
    if (!rows.length) {
      // An empty corpus is the honest, common case on a young catalogue — and dumping
      // `corpus_size` / `processing_time` at a shopper is not an answer. Say it plainly and let
      // the other buttons carry the visit.
      const box2 = document.createElement('div');
      box2.className = 'result';
      const p = document.createElement('p');
      p.className = 'sub';
      p.textContent = r.corpus_empty
        ? 'There is nothing in this catalogue to search yet.'
        : 'Nothing matched that. Try fewer words, or a material name.';
      box2.appendChild(p);
      return box2;
    }

    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = `${rows.length} match${rows.length === 1 ? '' : 'es'}`;
    const ul = document.createElement('ul');
    ul.className = 'rows';
    for (const row of rows.slice(0, 8)) {
      const li = document.createElement('li');
      const l = document.createElement('span');
      l.textContent = String(row.name ?? row.title ?? row.label ?? 'Result');
      li.appendChild(l);
      ul.appendChild(li);
    }
    box.append(s, ul);
    return box;
  }

  /**
   * THE BACKSTOP. A result shape nobody anticipated still shows its own contents.
   *
   * This is the difference between "the tool returned something we do not recognise" and the
   * platform's worst habit — a branch that logs to the console under a comment saying the reply
   * will summarise it, leaving the visitor a blank panel. Scalars only: an object dumped raw is
   * not information either.
   */
  private renderUnknown(r: Record<string, unknown>): HTMLElement {
    const box = document.createElement('div');
    box.className = 'result';
    const kv = document.createElement('div');
    kv.className = 'kv';
    let shown = 0;
    for (const [k, v] of Object.entries(r)) {
      if (k === 'success' || k === 'guidance' || v == null) continue;
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue;
      const row = document.createElement('div');
      const key = document.createElement('span');
      key.className = 'k';
      key.textContent = k.replace(/_/g, ' ');
      const val = document.createElement('span');
      val.textContent = String(v);
      row.append(key, val);
      kv.appendChild(row);
      shown++;
    }
    if (shown === 0) {
      const p = document.createElement('p');
      p.className = 'sub';
      p.textContent = this.copy.nothingBack;
      box.appendChild(p);
      return box;
    }
    box.appendChild(kv);
    return box;
  }

  /**
   * "Ask about this" — the one place the visitor can type.
   *
   * Deliberately AFTER a result, never before. A blank box asking an open question is what this
   * surface was built to avoid; a box asking about something already on screen is a follow-up,
   * which is a question people know how to write.
   */
  private renderAsk(host: HTMLElement) {
    if (!this.result) return;

    if (this.ask.answer) {
      const p = document.createElement('p');
      p.className = 'sub';
      p.textContent = this.ask.answer;
      host.appendChild(p);
      return;
    }

    if (!this.ask.asking) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'act';
      b.textContent = this.copy.askAbout;
      b.addEventListener('click', () => { this.ask.asking = true; this.render(); });
      host.appendChild(b);
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'form';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = this.copy.askPlaceholder;
    input.maxLength = 500;
    const go = document.createElement('button');
    go.className = 'go';
    go.type = 'button';
    go.textContent = this.ask.pending ? this.copy.thinking : this.copy.ask;
    go.disabled = this.ask.pending;
    const submit = () => {
      const q = input.value.trim();
      if (q) void this.submitAsk(q);
    };
    go.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') submit(); });
    wrap.append(input, go);
    host.appendChild(wrap);
  }

  private async submitAsk(question: string) {
    this.ask.pending = true;
    this.render();
    try {
      const res = await fetch(this.url('ask'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The RESULT travels with the question — the model has no tools and cannot look anything
        // up, so what it is given is the whole of what it can say.
        body: JSON.stringify({ question, result: this.result }),
      });
      const body = await res.json();
      // `available: false` is the merchant's billing, not the visitor's business: the box simply
      // stops being offered rather than showing an error about somebody else's cap.
      this.ask.answer = body?.available && typeof body.answer === 'string' ? body.answer : null;
      this.ask.asking = false;
    } catch {
      this.ask.answer = null;
      this.ask.asking = false;
    } finally {
      this.ask.pending = false;
      this.render();
    }
  }

  private renderResult(): HTMLElement | null {
    if (!this.result) return null;
    if (this.result.error) {
      const p = document.createElement('p');
      p.className = 'err';
      p.textContent = String(this.result.error);
      return p;
    }
    switch (this.active) {
      case 'price_my_spec': return this.renderSpecResult(this.result);
      case 'calculate_kitchen_cost': return this.renderKitchenResult(this.result);
      case 'material_search': return this.renderSearchResult(this.result);
      case 'calculate_heat_pump_sizing': return this.renderHeatPumpResult(this.result);
      case 'calculate_heating_cost_comparison': return this.renderHeatingCostResult(this.result);
      case 'calculate_interior_design_cost': return this.renderInteriorCostResult(this.result);
      default: return this.renderUnknown(this.result);
    }
  }

  /** The inputs a quick-start needs, rendered from the TOOL'S OWN SCHEMA. */
  private renderInput(host: HTMLElement) {
    if (!this.active) return;
    switch (this.active) {
      case 'calculate_tile_quantity':
        this.tileCalculator ??= createTileCalculator(this, this.copy);
        host.appendChild(this.tileCalculator);
        return;
    }
    const tool = this.tools.find((t) => t.name === this.active);
    const optional = SHOWN_OPTIONAL_FIELDS[this.active] ?? {};
    const fields = (tool?.fields ?? []).filter((f) => f.required || f.name in optional);
    const copy = this.copy;

    const form = document.createElement('div');
    form.className = 'form';
    const values: Record<string, string> = {};

    for (const f of fields) {
      const l = document.createElement('label');
      l.className = 'f';
      const span = document.createElement('span');
      // The schema's own description, trimmed to something a label can hold.
      span.textContent = copy.fields[f.name]
        ?? (f.description ? f.description.split(/[.;]/)[0].slice(0, 90) : f.name.replace(/_/g, ' '));

      let input: HTMLInputElement | HTMLSelectElement;
      if (f.type === 'enum' && f.options?.length) {
        const sel = document.createElement('select');
        for (const opt of f.options) {
          const o = document.createElement('option');
          o.value = opt;
          o.textContent = copy.options[f.name]?.[opt] ?? opt.replace(/_/g, ' ');
          sel.appendChild(o);
        }
        const preset = this.lastArgs[f.name] ?? optional[f.name];
        const initial = typeof preset === 'string' && f.options.includes(preset) ? preset : f.options[0];
        sel.value = initial;
        // Pre-seed: a select shows its first option, so the value must match from the start or a
        // visitor who does not touch it submits nothing.
        values[f.name] = initial;
        sel.addEventListener('change', () => { values[f.name] = sel.value; });
        input = sel;
      } else {
        const i = document.createElement('input');
        i.type = f.type === 'number' ? 'number' : 'text';
        if (f.type === 'number') { i.min = '0'; i.step = 'any'; i.inputMode = 'decimal'; }
        const prior = this.lastArgs[f.name];
        if (prior !== undefined) { i.value = String(prior); values[f.name] = i.value; }
        i.addEventListener('input', () => { values[f.name] = i.value; });
        input = i;
      }
      l.append(span, input);
      form.appendChild(l);
    }

    const go = document.createElement('button');
    go.className = 'go';
    go.type = 'button';
    go.textContent = this.busy ? copy.working : copy.go;
    go.disabled = this.busy;
    go.addEventListener('click', () => {
      const active = this.active!;
      // Coerced by the field's declared type, so a number field does not arrive as a string and
      // fail the schema for a second, sillier reason.
      const args: Record<string, unknown> = {};
      for (const f of fields) {
        const raw = values[f.name];
        if (raw === undefined || raw === '') continue;
        args[f.name] = f.type === 'number' ? Number(raw) : raw;
      }
      void this.run(active, args);
    });
    form.appendChild(go);
    host.appendChild(form);
  }

  private render() {
    const style = document.createElement('style');
    style.textContent = STYLE;
    const card = document.createElement('div');
    card.className = 'card';

    const h = document.createElement('h3');
    const pinned = this.pinnedTool ? this.tools.find((t) => t.name === this.pinnedTool) : undefined;
    h.textContent = pinned ? this.toolLabel(pinned) : this.copy.title;
    card.appendChild(h);

    if (this.failure) {
      const p = document.createElement('p');
      p.className = 'err';
      p.textContent = this.failure;
      card.appendChild(p);
      this.root.replaceChildren(style, card);
      return;
    }

    if (this.tools.length === 0) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = this.copy.loading;
      card.appendChild(p);
      this.root.replaceChildren(style, card);
      return;
    }

    const actions = document.createElement('div');
    actions.className = 'actions';
    for (const t of pinned ? [] : this.tools) {
      const b = document.createElement('button');
      b.className = 'act';
      b.type = 'button';
      b.setAttribute('aria-pressed', String(this.active === t.name));
      b.textContent = this.toolLabel(t);
      b.disabled = this.busy;
      b.addEventListener('click', () => {
        this.active = this.active === t.name ? null : t.name;
        this.result = null;
        this.lastArgs = {};
        this.render();
      });
      actions.appendChild(b);
    }
    if (!pinned) card.appendChild(actions);

    this.renderInput(card);

    const result = this.renderResult();
    if (result) card.appendChild(result);
    if (result) this.renderAsk(card);

    card.appendChild(this.renderAttribution());
    this.root.replaceChildren(style, card);
  }

  /**
   * The quid pro quo of the free tools, stated on the page.
   *
   * The embedder gets working tools and every lead they produce; we get an attributed way back.
   * Rendered plainly rather than hidden — a visitor should be able to see whose calculator this is,
   * and an embedder should be able to see what they are giving in exchange for it.
   */
  private renderAttribution(): HTMLElement {
    const p = document.createElement('p');
    p.className = 'attrib';
    const a = document.createElement('a');
    a.href = referralLink('/tools', this.referralCode);
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'MaterialsHub';
    p.append(document.createTextNode(this.copy.poweredBy), a);
    return p;
  }
}

if (!customElements.get('materialkai-assistant')) {
  customElements.define('materialkai-assistant', MaterialKaiAssistant);
}
