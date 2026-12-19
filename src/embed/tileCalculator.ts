import { formatMoney } from '@/utils/decimal';
import {
  computeTileQuantity, layoutsForSize, parseTileSizes, tilePriceBand, TILE_MAX_OVERAGE_PCT, TILE_OVERAGE_PCT,
  type TileQuantityResult, type TileSize,
} from '@/lib/calculators/tileQuantity';
import { TILE_LAYOUT_ICON_PATHS, type TileLayoutChoice as Choice } from '@/lib/calculators/tileLayoutIcons';
import type { AssistantCopy } from './assistantCopy';

export const TILE_CALCULATOR_TOOL = 'calculate_tile_quantity';

export const TILE_CALCULATOR_STYLE = `
:host([hide-title]) h3 { display:none; }
.tile { container-type:inline-size; }
.tile .cols, .tile .side { display:grid; gap:18px; align-content:start; min-width:0; }
.tile .step { display:grid; gap:8px; min-width:0; }
.tile .step > .q { font-size:13px; color:var(--mk-ink-2); }
.tile .pair { display:grid; grid-template-columns:1fr auto 1fr; gap:10px; align-items:center; }
.tile .pair > i { font-style:normal; color:var(--mk-ink-2); }
.tile .unit { position:relative; display:block; }
.tile .unit input { padding-right:76px; font-size:16px; font-variant-numeric:tabular-nums; }
.tile .unit > span { position:absolute; right:12px; top:50%; transform:translateY(-50%); font-size:13px; color:var(--mk-ink-2); pointer-events:none; }
.tile .lays { display:grid; grid-template-columns:repeat(auto-fill,minmax(92px,1fr)); gap:8px; }
.tile .lay { display:grid; justify-items:center; align-content:center; gap:4px; padding:10px 4px; min-height:84px; border:1px solid var(--mk-line-strong); border-radius:var(--mk-radius-sm); background:transparent; color:var(--mk-ink); cursor:pointer; font-size:12.5px; line-height:1.2; transition:border-color .15s ease, background .15s ease; }
.tile .lay:hover { border-color:var(--mk-ink); }
.tile .lay[aria-pressed="true"] { border-color:var(--mk-ink); background:var(--mk-accent-soft); }
.tile .lay:focus-visible { outline:2px solid var(--mk-ink); outline-offset:2px; }
.tile .lay svg { width:24px; height:24px; fill:none; stroke:currentColor; stroke-width:1.3; }
.tile .lay small { font-size:11.5px; color:var(--mk-ink-2); }
.tile .answer { display:grid; gap:6px; border-top:1px solid var(--mk-line); padding-top:16px; }
.tile .total { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:2px 14px; margin-top:6px; padding-top:12px; border-top:1px solid var(--mk-line); }
.tile .total b { font-family:var(--mk-display); font-weight:400; font-size:28px; font-variant-numeric:tabular-nums; }
.tile .check { display:flex; align-items:center; gap:10px; font-size:14px; cursor:pointer; }
.tile .check input { width:18px; height:18px; flex:none; accent-color:var(--mk-ink); }
.tile [hidden] { display:none; }
@container (min-width: 820px) {
  .tile .cols { grid-template-columns:minmax(0,1.25fr) minmax(0,1fr); gap:40px; }
  .tile .side + .side { border-left:1px solid var(--mk-line); padding-left:40px; }
  .tile .answer { border-top:0; padding-top:0; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function icon(choice: Choice): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', TILE_LAYOUT_ICON_PATHS[choice]);
  svg.appendChild(path);
  return svg;
}

const parse = (raw: string): number => Number(raw.trim().replace(',', '.'));
const plain = (n: number): string => String(Math.round(n * 100) / 100);

export function quoteLink(raw: string | null, params: Record<string, string>): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return url.toString();
  } catch {
    return null;
  }
}

/** Builds the calculator once; it updates in place, so typing never loses focus to a re-render. */
export function createTileCalculator(host: HTMLElement, copy: AssistantCopy): HTMLElement {
  const t = copy.tile;
  const attr = (name: string) => host.getAttribute(name)?.trim() || null;
  const product = attr('product');
  const currency = attr('currency') ?? 'EUR';
  const fixedPrice = tilePriceBand(Number(attr('price')), Number(attr('price-max')), currency);
  const priceFrom = host.hasAttribute('price-from');
  const vat = attr('vat');
  const sizes = parseTileSizes(attr('sizes'));
  const canQuote = quoteLink(attr('quote-url'), {}) !== null;

  let size: TileSize = sizes[0] ?? { widthCm: 60, lengthCm: 120 };
  let choice: Choice = 'straight';
  let lastEdited: 'area' | 'pieces' = 'area';
  let result: TileQuantityResult | null = null;

  const num = (n: number, digits = 2) => new Intl.NumberFormat(copy.locale, { maximumFractionDigits: digits }).format(n);
  const symbol = formatMoney(0, currency, { decimals: 0, maxDecimals: 0 }).replace('0', '');
  const money = (n: number, digits = 0) =>
    symbol + new Intl.NumberFormat(copy.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const rate = (n: number) => money(n, Number.isInteger(n) ? 0 : 2);
  const band = (low: number, high: number, show: (n: number) => string) =>
    priceFrom ? t.from(show(low)) : high > low ? `${show(low)}–${show(high)}` : show(low);
  const sizeText = (s: TileSize) => `${num(s.widthCm)}×${num(s.lengthCm)} cm`;
  const layoutText = (c: Choice) => (c === 'straight' && size.hexagon ? t.honeycomb : t.layouts[c]);

  const box = el('div', 'tile');

  const numberField = (label: string, unit: string, value = '') => {
    const wrap = el('label', 'unit');
    const input = el('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.value = value;
    input.setAttribute('aria-label', label);
    wrap.append(input, el('span', '', unit));
    return { wrap, input };
  };

  const sizeStep = el('div', 'step');
  sizeStep.appendChild(el('span', 'q', t.size));
  if (sizes.length > 1) {
    const select = el('select');
    select.setAttribute('aria-label', t.size);
    sizes.forEach((s, i) => {
      const o = el('option', '', sizeText(s));
      o.value = String(i);
      select.appendChild(o);
    });
    select.addEventListener('change', () => { size = sizes[Number(select.value)]; sizeChanged(); });
    sizeStep.appendChild(select);
  } else if (sizes.length === 1) {
    sizeStep.appendChild(el('span', '', sizeText(size)));
  } else {
    const pair = el('div', 'pair');
    const w = numberField(t.width, 'cm', '60');
    const l = numberField(t.length, 'cm', '120');
    const read = () => { size = { widthCm: parse(w.input.value), lengthCm: parse(l.input.value) }; sizeChanged(); };
    w.input.addEventListener('input', read);
    l.input.addEventListener('input', read);
    pair.append(w.wrap, el('i', '', '×'), l.wrap);
    sizeStep.appendChild(pair);
  }

  const areaStep = el('div', 'step');
  areaStep.appendChild(el('span', 'q', t.areaStep));
  const pair = el('div', 'pair');
  const area = numberField(t.area, 'm²', attr('area') ?? '');
  const count = numberField(t.count, t.tiles);
  area.input.placeholder = t.areaExample;
  area.input.addEventListener('input', () => { lastEdited = 'area'; update(); });
  count.input.addEventListener('input', () => { lastEdited = 'pieces'; update(); });
  pair.append(area.wrap, el('i', '', '⇄'), count.wrap);
  areaStep.append(pair, el('span', 'sub', t.countHint));

  const layStep = el('div', 'step');
  layStep.appendChild(el('span', 'q', t.layoutStep));
  const lays = el('div', 'lays');
  const other = numberField(t.otherPct, '%', '12');
  other.wrap.hidden = true;
  other.input.addEventListener('input', () => update());
  layStep.append(lays, other.wrap);

  const ownPrice = !fixedPrice && !product ? numberField(t.ownPrice, '€/m²') : null;
  const priceStep = el('div', 'step');
  if (ownPrice) {
    priceStep.append(el('span', 'q', t.ownPrice), ownPrice.wrap);
    ownPrice.input.addEventListener('input', () => update());
  }

  const answer = el('div', 'answer');
  answer.setAttribute('aria-live', 'polite');

  const extras = el('label', 'check');
  const adhesive = el('input');
  adhesive.type = 'checkbox';
  extras.append(adhesive, el('span', '', t.adhesive));
  const quote = el('button', 'go', t.quote);
  quote.type = 'button';
  quote.addEventListener('click', sendQuote);

  const cols = el('div', 'cols');
  const inputs = el('div', 'side');
  const outcome = el('div', 'side');
  inputs.append(sizeStep, areaStep, layStep);
  if (ownPrice) inputs.appendChild(priceStep);
  outcome.appendChild(answer);
  if (canQuote) outcome.append(extras, quote);
  cols.append(inputs, outcome);
  box.appendChild(cols);

  function overage(): number {
    return choice === 'other' ? parse(other.input.value || 'x') : TILE_OVERAGE_PCT[choice];
  }

  function drawLayouts() {
    const valid = size.widthCm > 0 && size.lengthCm > 0;
    const offered: Choice[] = [...(valid ? layoutsForSize(size) : (['straight', 'none'] as const)), 'other'];
    if (!offered.includes(choice)) choice = 'straight';
    lays.replaceChildren(...offered.map((c) => {
      const b = el('button', 'lay');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c === choice));
      b.append(icon(c), el('span', '', layoutText(c)), el('small', '', c === 'other' ? '…%' : `${TILE_OVERAGE_PCT[c]}%`));
      b.addEventListener('click', () => {
        choice = c;
        [...lays.children].forEach((n) => n.setAttribute('aria-pressed', String(n === b)));
        other.wrap.hidden = c !== 'other';
        update();
      });
      return b;
    }));
    other.wrap.hidden = choice !== 'other';
  }

  function sizeChanged() {
    drawLayouts();
    update();
  }

  function update() {
    const own = ownPrice ? tilePriceBand(parse(ownPrice.input.value), null, currency) : null;
    const base = { size, overagePct: overage(), price: fixedPrice ?? own };
    result = lastEdited === 'area'
      ? computeTileQuantity({ ...base, areaM2: parse(area.input.value) })
      : computeTileQuantity({ ...base, pieces: parse(count.input.value) });
    if (lastEdited === 'area') count.input.value = result ? String(Math.ceil(result.netM2 / result.pieceM2 - 1e-6)) : '';
    else area.input.value = result ? plain(result.netM2) : '';
    quote.disabled = !result;

    if (!result) {
      answer.replaceChildren(el('div', 'sub', overage() <= TILE_MAX_OVERAGE_PCT ? t.empty : t.badOverage));
      return;
    }
    answer.replaceChildren(
      el('div', 'headline', t.pieces(num(result.pieces, 0))),
      el('div', 'sub', result.overagePct > 0
        ? t.withOverage(num(result.orderM2), num(result.netM2), num(result.overagePct))
        : t.noOverage(num(result.orderM2))),
    );
    if (result.price && result.totalLow !== null && result.totalHigh !== null) {
      const total = el('div', 'total');
      total.append(el('span', 'sub', t.total), el('b', '', band(result.totalLow, result.totalHigh, (n) => money(n))));
      const vatText = vat === 'included' ? t.vatIncluded : vat === 'excluded' ? t.vatExcluded : '';
      answer.append(total, el('div', 'sub', `${band(result.price.low, result.price.high, rate)}/m²${vatText}. ${t.priceNote}`));
    } else if (canQuote) {
      answer.appendChild(el('div', 'sub', t.priceOnRequest));
    }
  }

  function sendQuote() {
    if (!result) return;
    const total = result.totalLow !== null && result.totalHigh !== null
      ? band(result.totalLow, result.totalHigh, (n) => money(n)) : null;
    const lines: Array<[string, string | null]> = [
      [t.summary.product, product],
      [t.summary.size, sizeText(size)],
      [t.summary.area, `${num(result.netM2)} m²`],
      [t.summary.layout, `${layoutText(choice)}, +${num(result.overagePct)}%`],
      [t.summary.quantity, `${t.pieces(num(result.pieces, 0))} (${num(result.orderM2)} m²)`],
      [t.summary.total, total],
      [t.summary.adhesive, adhesive.checked ? t.summary.yes : null],
    ];
    const message = lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
    const event = new CustomEvent('materialkai:quote', {
      bubbles: true, composed: true, cancelable: true,
      detail: { product, layout: choice, adhesive: adhesive.checked, message, ...result },
    });
    if (!host.dispatchEvent(event)) return;
    const href = quoteLink(attr('quote-url'), { topic: t.topic(product ?? sizeText(size)), message });
    if (href) location.assign(href);
  }

  drawLayouts();
  update();
  return box;
}
