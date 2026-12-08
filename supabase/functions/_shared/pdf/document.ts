/** Shared branded-document renderer — the ONE design every generated PDF uses. */
import { PDFDocument, PDFFont, PDFImage, PDFPage, rgb, RGB } from 'pdf-lib';
import { embedOpenSans } from '../fonts/open-sans.ts';
import { formatMoney, round2 } from '../money.ts';
import { drawProse, parseProseMarkdown } from './prose.ts';

// ── Colors (immutable) ─────────────────────────────────────────────────────────
// Neutral greys + black only — no accent hue, so the table sits on any template.
const COLOR_DARK: RGB = rgb(0.13, 0.13, 0.13);
const COLOR_GRAY: RGB = rgb(0.42, 0.42, 0.42);
const COLOR_LIGHT_GRAY: RGB = rgb(0.75, 0.75, 0.75);
const COLOR_ROW_ALT: RGB = rgb(0.96, 0.96, 0.96);
const COLOR_WHITE: RGB = rgb(1, 1, 1);
const COLOR_BLACK: RGB = rgb(0, 0, 0);
/** Table header bar: the brand black of the default template's side band (#1A130D). */
const COLOR_TABLE_HEAD: RGB = rgb(26 / 255, 19 / 255, 13 / 255);
const COLOR_OVERLAY: RGB = rgb(0, 0, 0);

const A4_LONG = 841.89;
const A4_SHORT = 595.28;
const CELL_PAD = 6; // horizontal padding, shared by header + data so columns line up

// Relative widths, re-scaled to the table. `align` drives header AND cell so they never drift.
type ColumnKey = 'index' | 'thumb' | 'sku' | 'name' | 'room' | 'size_color' | 'unit' | 'qty' | 'price' | 'disc_pct' | 'disc_val' | 'vat_pct' | 'total';
type Align = 'left' | 'right' | 'center';
interface ColumnSpec { key: ColumnKey; label: string; width: number; align: Align; }
const LIST_COLUMNS: ColumnSpec[] = [
  { key: 'index', label: '#', width: 20, align: 'left' },
  { key: 'thumb', label: '', width: 50, align: 'center' },
  { key: 'sku', label: 'Code', width: 30, align: 'left' },
  { key: 'name', label: 'Description', width: 170, align: 'left' },
  { key: 'room', label: 'Room', width: 50, align: 'left' },
  { key: 'size_color', label: 'Size / Color', width: 55, align: 'left' },
  { key: 'unit', label: 'Unit', width: 40, align: 'left' },
  { key: 'qty', label: 'Qty', width: 38, align: 'right' },
  { key: 'price', label: 'Price', width: 52, align: 'right' },
  { key: 'disc_pct', label: 'Disc %', width: 34, align: 'right' },
  { key: 'disc_val', label: 'Discount', width: 54, align: 'right' },
  { key: 'vat_pct', label: 'VAT %', width: 34, align: 'right' },
  { key: 'total', label: 'Net', width: 60, align: 'right' },
];

// ── Geometry derived from the page size ─────────────────────────────────────────
interface Geom {
  PAGE_W: number; PAGE_H: number;
  MARGIN: number; MARGIN_TOP: number; CONTENT_W: number;
  TABLE_MARGIN: number; TABLE_W: number; TABLE_Y_START: number;
  HEADER_ROW_H: number; DATA_ROW_H: number; ROWS_PER_PAGE: number; IMG_CELL: number;
}

/** Page dimensions (points) from the cover image px, preserving aspect + orientation. */
function pageFromCover(coverW?: number | null, coverH?: number | null): { w: number; h: number } {
  if (!coverW || !coverH || coverW <= 0 || coverH <= 0) return { w: A4_SHORT, h: A4_LONG };
  if (coverW >= coverH) return { w: A4_LONG, h: round2(A4_LONG * coverH / coverW) }; // landscape
  return { h: A4_LONG, w: round2(A4_LONG * coverW / coverH) };                        // portrait
}

/**
 * All layout constants scaled to the page. The table is inset generously from every
 * edge so it lands inside the template's "safe area" (clear of the design's border /
 * side bands), with a comfortable bottom gap so the totals never spill onto the frame.
 */
function computeGeom(PAGE_W: number, PAGE_H: number): Geom {
  const MARGIN = Math.round(PAGE_W * 0.084);
  // ~7.5% side inset (≈63pt on landscape, ≈45pt on A4) so the table clears the frame.
  const TABLE_MARGIN = Math.round(PAGE_W * 0.075);
  const TABLE_W = PAGE_W - 2 * TABLE_MARGIN;
  const CONTENT_W = PAGE_W - 2 * MARGIN;
  // Start the table below the template's top band; bottom gap reserved via BOTTOM_GAP.
  const TABLE_Y_START = PAGE_H - Math.round(PAGE_H * 0.15);
  const BOTTOM_GAP = Math.round(PAGE_H * 0.16); // room for totals + template footer
  const HEADER_ROW_H = 26;
  const DATA_ROW_H = 30;
  const ROWS_PER_PAGE = Math.max(4, Math.floor((TABLE_Y_START - HEADER_ROW_H - BOTTOM_GAP) / DATA_ROW_H));
  return { PAGE_W, PAGE_H, MARGIN, MARGIN_TOP: 60, CONTENT_W, TABLE_MARGIN, TABLE_W, TABLE_Y_START, HEADER_ROW_H, DATA_ROW_H, ROWS_PER_PAGE, IMG_CELL: 72 };
}

/** A cell value counts as "present" when it's non-empty and not a bare placeholder. */
function cellPresent(v: unknown): boolean {
  if (v == null) return false;
  const s = String(v).trim();
  return s !== '' && s !== '-';
}

/**
 * Dynamic column set for THIS doc: only render columns that actually carry data, so the
 * table adapts to the source (a plain price list has no Room/Size, an image catalog has
 * thumbnails, etc.) instead of showing a wall of empty "-" columns. Widths are then
 * re-scaled to fill the table width, so the surviving columns spread out and align.
 */
function listColumns(g: Geom, items: BrandedDocItem[], showPriceCols: boolean, hasThumbs: boolean): ColumnSpec[] {
  const keep = (k: ColumnKey): boolean => {
    switch (k) {
      case 'index':
      case 'name': return true;                                   // always
      case 'thumb': return hasThumbs;                             // only when images exist
      case 'room': return items.some((it) => cellPresent(it.room));
      case 'sku': return items.some((it) => cellPresent(it.sku));
      case 'size_color': return items.some((it) => cellPresent(it.size_color));
      case 'disc_pct': case 'disc_val': return showPriceCols && items.some((it) => (it.discount_value ?? 0) > 0 || (it.discount_pct ?? 0) > 0);
      case 'vat_pct': return showPriceCols && items.some((it) => (it.vat_pct ?? 0) > 0);
      case 'qty': case 'unit': case 'price': case 'total': return showPriceCols;
    }
  };
  const cols = LIST_COLUMNS.filter((c) => keep(c.key));
  const used = cols.reduce((a, c) => a + c.width, 0);
  const scale = g.TABLE_W / used;
  return cols.map((c) => ({ ...c, width: c.width * scale }));
}

// ── Model ──────────────────────────────────────────────────────────────────────
export interface BrandedDocItem {
  image_url?: string | null;
  image_key?: string | null;
  name: string;
  description?: string | null;
  sku?: string | null;
  room?: string | null;
  size_color?: string | null;
  quantity?: number | null;
  unit?: string | null;
  unit_price?: number | null;
  discounted_price?: number | null;
  discount_pct?: number | null;
  discount_value?: number | null;
  vat_pct?: number | null;
  line_total?: number | null;   // NET line value (after discount)
  pricing_status?: string;
  specs?: Record<string, unknown> | null;
  installation_requirements?: string | null;
  delivery_date?: string | null;
}
export interface BrandedDocSection { title?: string | null; intro?: string | null; items: BrandedDocItem[]; }
/** One labelled block of key/value specification rows (e.g. "Performance"). */
export interface BrandedSpecTable { title: string; rows: Array<{ label: string; value: string }>; }
export interface BrandedIllustration { image_key: string; title: string; caption?: string | null }
export interface BrandedTotals {
  subtotal: number;               // NET subtotal (after line discounts) — legacy field
  vat_rate: number;
  vat_amount: number;
  grand_total: number;
  cash_discount_pct?: number;
  final_only?: boolean;
  gross_subtotal?: number;        // value BEFORE discount (Σ price×qty) — proforma breakdown
  discount_total?: number;        // Σ line discounts
  currency: string;
}
export interface BrandedClient { contact_name?: string | null; company_name?: string | null; email?: string | null; phone?: string | null; address?: string | null; city?: string | null; postal_code?: string | null; country?: string | null; vat_number?: string | null; extra?: BrandedField[] | null; }
/** A custom field already projected for this document (custom_fields_for_surface). */
export interface BrandedField { label: string; value: string }
export interface BrandedCompany { name?: string | null; address?: string | null; phone?: string | null; email?: string | null; vat?: string | null; }
export interface BrandedDoc {
  doc_label: string;
  number?: string | null;
  subtitle?: string | null;
  created_at?: string | null;
  expires_at?: string | null;
  currency: string;
  /** `prose` prints `body_markdown` on content pages; sections/totals are ignored. */
  layout: 'list' | 'grid' | 'prose';
  body_markdown?: string | null;
  company: BrandedCompany;
  client?: BrandedClient | null;
  show_client_page?: boolean;
  detail_fields?: BrandedField[] | null;
  notes?: string | null;
  /** Terms & Conditions, printed after the totals. */
  terms?: string | null;
  sections: BrandedDocSection[];
  /**
   * Optional technical-specification tables, rendered on their own pages after the
   * item pages. Purely additive — a document that supplies none renders exactly as
   * before, so quotes/invoices are unaffected.
   */
  spec_tables?: BrandedSpecTable[] | null;
  /** Heading for the specification pages. Defaults to "Technical specification". */
  spec_title?: string | null;
  /** Full-width pictures after the items, one per page with a title and a caption; the bytes come in `assets.illustrationImages`. */
  illustrations?: BrandedIllustration[] | null;
  illustrations_title?: string | null;
  totals?: BrandedTotals | null;
  /** Line prices/totals are printed VAT-inclusive, exactly as the author entered them. */
  prices_include_vat?: boolean;
  closing_message?: string | null;
  cover_optional?: boolean;
  /** Cover image pixel dimensions — the page is sized to this aspect/orientation. */
  page_width?: number | null;
  page_height?: number | null;
}
export interface BrandedAssets {
  coverBytes?: Uint8Array | null;
  introBytes?: Uint8Array | null;   // optional page 2 — no page when absent
  contentBgBytes?: Uint8Array | null;
  backCoverBytes?: Uint8Array | null;
  logoBytes?: Uint8Array | null;
  itemImages?: Record<string, Uint8Array>;
  illustrationImages?: Record<string, Uint8Array>;
}

// ── Entry point ─────────────────────────────────────────────────────────────────
export async function renderBrandedDocument(doc: BrandedDoc, assets: BrandedAssets = {}): Promise<{ pdfBytes: Uint8Array; pageCount: number }> {
  const pdfDoc = await PDFDocument.create();
  const { regular: font, bold: fontBold } = await embedOpenSans(pdfDoc);

  const { w: PAGE_W, h: PAGE_H } = pageFromCover(doc.page_width, doc.page_height);
  const g = computeGeom(PAGE_W, PAGE_H);

  const coverImage = await embedImage(pdfDoc, assets.coverBytes ?? null);
  const introImage = await embedImage(pdfDoc, assets.introBytes ?? null);
  const bgImage = await embedImage(pdfDoc, assets.contentBgBytes ?? null);
  const backImage = await embedImage(pdfDoc, assets.backCoverBytes ?? null);
  const logoImage = await embedImage(pdfDoc, assets.logoBytes ?? null);

  const itemImages: Record<string, PDFImage> = {};
  for (const [k, bytes] of Object.entries(assets.itemImages ?? {})) {
    const img = await embedImage(pdfDoc, bytes);
    if (img) itemImages[k] = img;
  }

  let pageCount = 0;

  if (coverImage || !doc.cover_optional) {
    drawCover(pdfDoc, g, doc, coverImage, logoImage, font, fontBold);
    pageCount++;
  }
  // Introduction — optional full-page image (page 2). No page when not uploaded.
  if (introImage) {
    const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]);
    page.drawImage(introImage, { x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H });
    pageCount++;
  }
  if (doc.show_client_page) {
    drawClientPage(pdfDoc, g, doc, font, fontBold);
    pageCount++;
  }
  pageCount += doc.layout === 'prose'
    ? drawProse(parseProseMarkdown(doc.body_markdown ?? ''), {
        left: g.TABLE_MARGIN,
        width: g.TABLE_W,
        top: g.TABLE_Y_START,
        bottom: Math.round(g.PAGE_H * 0.12),
        newPage: () => { const p = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); drawPageBackground(p, g, bgImage); return p; },
      }, font, fontBold)
    : doc.layout === 'grid'
      ? drawGridPages(pdfDoc, g, doc, bgImage, itemImages, font, fontBold)
      : drawListPages(pdfDoc, g, doc, bgImage, itemImages, font, fontBold);

  pageCount += drawSpecPages(pdfDoc, g, doc, bgImage, font, fontBold);

  const pictures: Record<string, PDFImage> = {};
  for (const [k, bytes] of Object.entries(assets.illustrationImages ?? {})) {
    const img = await embedImage(pdfDoc, bytes);
    if (img) pictures[k] = img;
  }
  pageCount += drawIllustrationPages(pdfDoc, g, doc, pictures, bgImage, font, fontBold);

  if (backImage) {
    const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]);
    page.drawImage(backImage, { x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H });
    if (doc.closing_message) {
      page.drawRectangle({ x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H, color: COLOR_OVERLAY, opacity: 0.3 });
      let y = g.PAGE_H * 0.5;
      for (const line of wrapText(doc.closing_message, font, 14, g.CONTENT_W)) { page.drawText(line, { x: g.MARGIN, y, size: 14, font, color: COLOR_WHITE }); y -= 20; }
    }
    pageCount++;
  }

  pdfDoc.setTitle(`${doc.doc_label} ${doc.number ?? ''}`.trim());
  pdfDoc.setCreator('Material Kai');
  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, pageCount };
}

// ── Cover ────────────────────────────────────────────────────────────────────
function drawCover(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, coverImage: PDFImage | null, logoImage: PDFImage | null, font: PDFFont, fontBold: PDFFont): void {
  const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]);
  if (coverImage) {
    page.drawImage(coverImage, { x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H });
    if (logoImage) {
      const scale = Math.min(150 / logoImage.width, 80 / logoImage.height);
      const w = logoImage.width * scale, h = logoImage.height * scale;
      page.drawImage(logoImage, { x: (g.PAGE_W - w) / 2, y: g.PAGE_H - h - 60, width: w, height: h });
    }
  } else {
    page.drawRectangle({ x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H, color: COLOR_DARK });
    const titleSize = 34;
    let y = g.PAGE_H * 0.58;
    for (const line of wrapText(doc.doc_label + (doc.number ? `  ${doc.number}` : ''), fontBold, titleSize, g.CONTENT_W)) { page.drawText(line, { x: g.MARGIN, y, size: titleSize, font: fontBold, color: COLOR_WHITE }); y -= titleSize + 6; }
    if (doc.subtitle) for (const line of wrapText(doc.subtitle, font, 16, g.CONTENT_W)) { page.drawText(line, { x: g.MARGIN, y, size: 16, font, color: COLOR_WHITE }); y -= 20; }
    if (doc.client?.company_name || doc.client?.contact_name) page.drawText(`Prepared for: ${doc.client.company_name || doc.client.contact_name}`, { x: g.MARGIN, y: 110, size: 12, font, color: COLOR_WHITE });
    page.drawText(formatDate(doc.created_at), { x: g.MARGIN, y: 90, size: 10, font, color: COLOR_WHITE });
  }
}

// ── Client / company details page ─────────────────────────────────────────────
function drawClientPage(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, font: PDFFont, fontBold: PDFFont): void {
  const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]);
  let y = g.PAGE_H - g.MARGIN_TOP;
  page.drawText(doc.doc_label, { x: g.MARGIN, y, size: 28, font: fontBold, color: COLOR_DARK });
  y -= 30;
  if (doc.number) page.drawText(doc.number, { x: g.MARGIN, y, size: 14, font: fontBold, color: COLOR_GRAY });

  const dateX = g.PAGE_W - g.MARGIN;
  drawRightAligned(page, `Date: ${formatDate(doc.created_at)}`, dateX, g.PAGE_H - g.MARGIN_TOP, 10, font, COLOR_GRAY);
  if (doc.expires_at) drawRightAligned(page, `Expires: ${formatDate(doc.expires_at)}`, dateX, g.PAGE_H - g.MARGIN_TOP - 16, 10, font, COLOR_GRAY);

  y -= 20;
  page.drawLine({ start: { x: g.MARGIN, y }, end: { x: g.PAGE_W - g.MARGIN, y }, thickness: 1, color: COLOR_LIGHT_GRAY });

  y -= 35;
  const colLeftX = g.MARGIN;
  const colRightX = g.MARGIN + g.CONTENT_W / 2 + 15;
  const client = doc.client ?? {};

  let leftY = y;
  leftY = sectionHeader(page, 'CLIENT DETAILS', colLeftX, leftY, fontBold);
  leftY = labelValue(page, 'Contact', client.contact_name ?? null, colLeftX, leftY, font, fontBold);
  leftY = labelValue(page, 'Email', client.email ?? null, colLeftX, leftY, font, fontBold);
  leftY = labelValue(page, 'Phone', client.phone ?? null, colLeftX, leftY, font, fontBold);
  if (client.address || client.city || client.postal_code || client.country) {
    leftY -= 8;
    page.drawText('Address', { x: colLeftX, y: leftY, size: 8, font, color: COLOR_GRAY }); leftY -= 14;
    if (client.address) { page.drawText(client.address, { x: colLeftX, y: leftY, size: 10, font: fontBold, color: COLOR_BLACK }); leftY -= 14; }
    const cityLine = [client.city, client.postal_code].filter(Boolean).join(', ');
    if (cityLine) { page.drawText(cityLine, { x: colLeftX, y: leftY, size: 10, font: fontBold, color: COLOR_BLACK }); leftY -= 14; }
    if (client.country) { page.drawText(client.country, { x: colLeftX, y: leftY, size: 10, font: fontBold, color: COLOR_BLACK }); leftY -= 14; }
  }
  if (client.extra?.length) { leftY -= 8; leftY = fieldList(page, client.extra, colLeftX, leftY, g.CONTENT_W / 2 - 15, font, fontBold); }

  let rightY = y;
  rightY = sectionHeader(page, 'COMPANY DETAILS', colRightX, rightY, fontBold);
  rightY = labelValue(page, 'Company', client.company_name ?? null, colRightX, rightY, font, fontBold);
  rightY = labelValue(page, 'VAT Number', client.vat_number ?? null, colRightX, rightY, font, fontBold);
  rightY -= 30;
  const co = doc.company;
  rightY = sectionHeader(page, 'FROM', colRightX, rightY, fontBold);
  rightY = labelValue(page, 'Company', co.name ?? null, colRightX, rightY, font, fontBold);
  if (co.address) rightY = labelValue(page, 'Address', co.address, colRightX, rightY, font, fontBold);
  if (co.phone) rightY = labelValue(page, 'Phone', co.phone, colRightX, rightY, font, fontBold);
  if (co.email) rightY = labelValue(page, 'Email', co.email, colRightX, rightY, font, fontBold);
  if (co.vat) rightY = labelValue(page, 'VAT', co.vat, colRightX, rightY, font, fontBold);

  if (doc.detail_fields?.length) {
    const detailsY = Math.min(leftY, rightY) - 40;
    page.drawLine({ start: { x: g.MARGIN, y: detailsY + 15 }, end: { x: g.PAGE_W - g.MARGIN, y: detailsY + 15 }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
    leftY = rightY = fieldList(page, doc.detail_fields, g.MARGIN, sectionHeader(page, 'DETAILS', g.MARGIN, detailsY, fontBold), g.CONTENT_W, font, fontBold);
  }

  if (doc.notes) {
    const notesY = Math.min(leftY, rightY) - 40;
    page.drawLine({ start: { x: g.MARGIN, y: notesY + 15 }, end: { x: g.PAGE_W - g.MARGIN, y: notesY + 15 }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
    sectionHeader(page, 'NOTES', g.MARGIN, notesY, fontBold);
    let noteY = notesY - 18;
    for (const line of wrapText(doc.notes, font, 10, g.CONTENT_W)) { page.drawText(line, { x: g.MARGIN, y: noteY, size: 10, font, color: COLOR_BLACK }); noteY -= 14; }
  }
}

// ── List (table) layout ───────────────────────────────────────────────────────
const TOTALS_H = 122;
function drawListPages(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, bgImage: PDFImage | null, itemImages: Record<string, PDFImage>, font: PDFFont, fontBold: PDFFont): number {
  type Row = { kind: 'section'; title: string } | { kind: 'item'; item: BrandedDocItem; num: number };
  const rows: Row[] = [];
  let n = 0;
  for (const s of doc.sections) {
    if (s.title) rows.push({ kind: 'section', title: s.title });
    for (const it of s.items) { n++; rows.push({ kind: 'item', item: it, num: n }); }
  }

  const allItems = doc.sections.flatMap((s) => s.items);
  const showPriceCols = !!doc.totals || allItems.some((it) => it.unit_price != null || it.line_total != null);
  const hasThumbs = allItems.some((it) => !!itemImages[it.image_key ?? '']);
  const cols = listColumns(g, allItems, showPriceCols, hasThumbs);

  let pages = 0, idx = 0;
  while (idx < rows.length || pages === 0) {
    let page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]);
    pages++;
    drawPageBackground(page, g, bgImage);

    let y = g.TABLE_Y_START;
    drawTableHeader(page, g, y, cols, fontBold, doc.prices_include_vat === true);
    y -= g.HEADER_ROW_H;

    // Rows grow to fit wrapped text, so a page is filled by height, never by a row count.
    const floor = g.TABLE_Y_START - g.HEADER_ROW_H - g.ROWS_PER_PAGE * g.DATA_ROW_H;
    let drawn = 0, alt = 0;
    while (idx < rows.length) {
      const row = rows[idx];
      if (row.kind === 'section') {
        if (drawn > 0 && y - g.DATA_ROW_H < floor) break;
        page.drawRectangle({ x: g.TABLE_MARGIN, y: y - g.DATA_ROW_H, width: g.TABLE_W, height: g.DATA_ROW_H, color: COLOR_DARK, opacity: 0.85 });
        page.drawText(row.title, { x: g.TABLE_MARGIN + 6, y: y - g.DATA_ROW_H / 2 - 3, size: 9, font: fontBold, color: COLOR_WHITE });
        y -= g.DATA_ROW_H; idx++; drawn++; alt = 0;
        continue;
      }
      const thumb = itemImages[row.item.image_key ?? ''] ?? null;
      const rowH = tableRowHeight(g, row.item, cols, font, fontBold, !!thumb);
      if (drawn > 0 && y - rowH < floor) break;
      drawTableRow(page, g, y, rowH, row.num, row.item, alt % 2 === 1, cols, doc.currency, font, fontBold, thumb);
      y -= rowH; idx++; drawn++; alt++;
    }

    page.drawLine({ start: { x: g.TABLE_MARGIN, y }, end: { x: g.TABLE_MARGIN + g.TABLE_W, y }, thickness: 0.5, color: COLOR_LIGHT_GRAY });

    if (idx >= rows.length) {
      if (doc.totals) {
        // Totals that would cross the template footer start a page of their own.
        if (y - TOTALS_H < floor) { page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++; drawPageBackground(page, g, bgImage); y = g.TABLE_Y_START; }
        drawTotals(page, g, doc.totals, y, font, fontBold); y -= TOTALS_H;
      }
      let tail = page;
      if (doc.terms?.trim()) {
        const r = drawTerms(pdfDoc, g, page, y, doc.terms, bgImage, font, fontBold);
        tail = r.page; y = r.y; pages += r.added;
      }
      const ffeItems = doc.sections.flatMap((s) => s.items).filter((it) => it.installation_requirements || it.delivery_date);
      if (ffeItems.length > 0) {
        if (y < 140) {
          const ffePage = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++;
          drawPageBackground(ffePage, g, bgImage);
          drawFFENotes(ffePage, g, ffeItems, g.PAGE_H - 80, font, fontBold);
        } else drawFFENotes(tail, g, ffeItems, y, font, fontBold);
      }
      break;
    }
  }
  return pages;
}

function drawTableHeader(page: PDFPage, g: Geom, y: number, cols: ColumnSpec[], fontBold: PDFFont, pricesIncludeVat: boolean): void {
  page.drawRectangle({ x: g.TABLE_MARGIN, y: y - g.HEADER_ROW_H, width: g.TABLE_W, height: g.HEADER_ROW_H, color: COLOR_TABLE_HEAD });
  const ty = y - g.HEADER_ROW_H / 2 - 3;
  let x = g.TABLE_MARGIN;
  for (const col of cols) {
    const label = pricesIncludeVat && col.key === 'total' ? 'Total' : pricesIncludeVat && col.key === 'price' ? 'Price incl. VAT' : col.label;
    if (label) drawInCell(page, label, x, col.width, ty, 8, fontBold, COLOR_WHITE, col.align);
    x += col.width;
  }
}

/** Draw text inside a column cell honoring its alignment (left/right/center). */
function drawInCell(page: PDFPage, text: string, x: number, w: number, y: number, size: number, font: PDFFont, color: RGB, align: Align): void {
  const tw = font.widthOfTextAtSize(text, size);
  const tx = align === 'right' ? x + w - CELL_PAD - tw : align === 'center' ? x + (w - tw) / 2 : x + CELL_PAD;
  page.drawText(text, { x: tx, y, size, font, color });
}

const ROW_FS = 7;
const ROW_LINE_H = 9;
const ROW_V_PAD = 7;

/** Wrapped text of a free-text cell, or null for a column that is never wrapped. */
function wrappedCell(item: BrandedDocItem, key: ColumnKey, w: number, font: PDFFont, fontBold: PDFFont): string[] | null {
  const max = w - 2 * CELL_PAD;
  switch (key) {
    case 'name': return wrapCell(item.name || '-', fontBold, ROW_FS, max);
    case 'room': return wrapCell(item.room || '-', font, ROW_FS, max);
    case 'sku': return wrapCell(item.sku || '-', font, ROW_FS, max);
    case 'size_color': return wrapCell(item.size_color || '-', font, ROW_FS, max);
    case 'unit': return wrapCell(item.unit || 'pcs', font, ROW_FS, max);
    default: return null;
  }
}

function tableRowHeight(g: Geom, item: BrandedDocItem, cols: ColumnSpec[], font: PDFFont, fontBold: PDFFont, hasThumb: boolean): number {
  let lines = 1;
  for (const col of cols) lines = Math.max(lines, wrappedCell(item, col.key, col.width, font, fontBold)?.length ?? 1);
  const thumbH = hasThumb && cols.some((c) => c.key === 'thumb') ? g.IMG_CELL + 8 : 0;
  return Math.max(g.DATA_ROW_H, thumbH, lines * ROW_LINE_H + 2 * ROW_V_PAD);
}

function drawTableRow(page: PDFPage, g: Geom, y: number, rowH: number, rowNum: number, item: BrandedDocItem, isAlt: boolean, cols: ColumnSpec[], currency: string, font: PDFFont, fontBold: PDFFont, thumb: PDFImage | null): void {
  page.drawRectangle({ x: g.TABLE_MARGIN, y: y - rowH, width: g.TABLE_W, height: rowH, color: isAlt ? COLOR_ROW_ALT : COLOR_WHITE, opacity: isAlt ? 1 : 0.9 });
  const textY = y - rowH / 2 - 3;
  const fs = ROW_FS;
  let x = g.TABLE_MARGIN;
  const unpriced = (item.pricing_status ?? 'priced') !== 'priced';
  const drawLines = (lines: string[], cx: number, w: number, f: PDFFont, color: RGB, align: Align) => {
    let ly = y - (rowH - lines.length * ROW_LINE_H) / 2 - ROW_LINE_H + 2;
    for (const l of lines) { drawInCell(page, l, cx, w, ly, fs, f, color, align); ly -= ROW_LINE_H; }
  };
  for (const col of cols) {
    const w = col.width;
    switch (col.key) {
      case 'index': drawInCell(page, String(rowNum), x, w, textY, fs, font, COLOR_GRAY, col.align); break;
      case 'thumb': if (thumb) { const cell = Math.min(g.IMG_CELL, w - 8); const s = Math.min(cell / thumb.width, cell / thumb.height); const iw = thumb.width * s, ih = thumb.height * s; page.drawImage(thumb, { x: x + (w - iw) / 2, y: y - rowH / 2 - ih / 2, width: iw, height: ih }); } break;
      case 'name': drawLines(wrappedCell(item, 'name', w, font, fontBold)!, x, w, fontBold, COLOR_BLACK, col.align); break;
      case 'room': drawLines(wrappedCell(item, 'room', w, font, fontBold)!, x, w, font, COLOR_BLACK, col.align); break;
      case 'sku': drawLines(wrappedCell(item, 'sku', w, font, fontBold)!, x, w, font, COLOR_GRAY, col.align); break;
      case 'size_color': drawLines(wrappedCell(item, 'size_color', w, font, fontBold)!, x, w, font, COLOR_BLACK, col.align); break;
      case 'qty': drawInCell(page, formatQty(item.quantity), x, w, textY, fs, font, COLOR_BLACK, col.align); break;
      case 'unit': drawLines(wrappedCell(item, 'unit', w, font, fontBold)!, x, w, font, COLOR_GRAY, col.align); break;
      case 'price':
        if (unpriced) drawInCell(page, 'Call for price', x, w, textY, fs - 1, font, COLOR_GRAY, col.align);
        else drawInCell(page, item.unit_price != null ? formatCurrency(item.unit_price, currency) : '-', x, w, textY, fs, font, COLOR_BLACK, col.align);
        break;
      case 'disc_pct': drawInCell(page, (item.discount_pct ?? 0) > 0 ? `${formatQty(item.discount_pct)}%` : '-', x, w, textY, fs, font, COLOR_GRAY, col.align); break;
      case 'disc_val': drawInCell(page, (item.discount_value ?? 0) > 0 ? formatCurrency(item.discount_value as number, currency) : '-', x, w, textY, fs, font, COLOR_GRAY, col.align); break;
      case 'vat_pct': drawInCell(page, (item.vat_pct ?? 0) > 0 ? `${formatQty(item.vat_pct)}%` : '-', x, w, textY, fs, font, COLOR_GRAY, col.align); break;
      case 'total': drawInCell(page, unpriced ? '—' : (item.line_total != null ? formatCurrency(item.line_total, currency) : '-'), x, w, textY, fs, fontBold, COLOR_BLACK, col.align); break;
    }
    x += w;
  }
}

/** Quantity without float noise: 28.98 → "28.98", 6.0000001 → "6", 174 → "174". */
function formatQty(q: number | null | undefined): string {
  if (q == null) return '1';
  return String(Math.round(q * 1000) / 1000);
}

function drawTotals(page: PDFPage, g: Geom, totals: BrandedTotals, y: number, font: PDFFont, fontBold: PDFFont): void {
  const rightEdge = g.TABLE_MARGIN + g.TABLE_W - 6;
  const labelX = rightEdge - 200;
  const cur = totals.currency;
  const line = (label: string, value: string, bold = false, gray = false) => {
    page.drawText(label, { x: labelX, y, size: bold ? 12 : 10, font: bold ? fontBold : font, color: gray ? COLOR_GRAY : (bold ? COLOR_DARK : COLOR_BLACK) });
    drawRightAligned(page, value, rightEdge, y, bold ? 12 : 10, bold ? fontBold : font, gray ? COLOR_GRAY : (bold ? COLOR_DARK : COLOR_BLACK));
    y -= bold ? 0 : 18;
  };
  y -= 28;
  page.drawLine({ start: { x: labelX, y: y + 16 }, end: { x: rightEdge, y: y + 16 }, thickness: 1, color: COLOR_DARK });
  if (totals.final_only) {
    line('TOTAL (incl. VAT)', formatCurrency(totals.grand_total, cur), true);
    return;
  }

  // Detailed proforma breakdown when the line-level discount data is present:
  //   Value before discount → Discount → Net value → VAT → Total payable.
  const hasDiscount = (totals.discount_total ?? 0) > 0 && totals.gross_subtotal != null;
  if (hasDiscount) {
    line('Value before discount', formatCurrency(totals.gross_subtotal as number, cur));
    line('Discount', `- ${formatCurrency(totals.discount_total as number, cur)}`, false, true);
    line('Net Value', formatCurrency(totals.subtotal, cur));
  } else {
    line('Price', formatCurrency(totals.subtotal, cur));
  }
  line(`VAT (${totals.vat_rate}%)`, formatCurrency(totals.vat_amount, cur), false, true);
  y -= 8;
  page.drawLine({ start: { x: labelX, y: y + 16 }, end: { x: rightEdge, y: y + 16 }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
  line(hasDiscount ? 'Total Payable' : 'FINAL', formatCurrency(totals.grand_total, cur), true);
}

function drawTerms(pdfDoc: PDFDocument, g: Geom, page: PDFPage, startY: number, terms: string, bgImage: PDFImage | null, font: PDFFont, fontBold: PDFFont): { page: PDFPage; y: number; added: number } {
  const FS = 8.5, LH = 12, bottom = Math.round(g.PAGE_H * 0.12);
  const lines = wrapCell(terms.trim(), font, FS, g.TABLE_W);
  let added = 0, y = startY - 10;
  const newPage = () => {
    page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); added++;
    drawPageBackground(page, g, bgImage);
    y = g.TABLE_Y_START;
  };
  if (y - 18 - 3 * LH < bottom) newPage();
  page.drawLine({ start: { x: g.TABLE_MARGIN, y: y + 10 }, end: { x: g.TABLE_MARGIN + g.TABLE_W, y: y + 10 }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
  page.drawText('TERMS & CONDITIONS', { x: g.TABLE_MARGIN, y, size: 10, font: fontBold, color: COLOR_DARK });
  y -= 18;
  for (const line of lines) {
    if (y < bottom) newPage();
    if (line) page.drawText(line, { x: g.TABLE_MARGIN, y, size: FS, font, color: COLOR_BLACK });
    y -= LH;
  }
  return { page, y: y - 10, added };
}

function drawFFENotes(page: PDFPage, g: Geom, items: BrandedDocItem[], startY: number, font: PDFFont, fontBold: PDFFont): void {
  let y = startY;
  page.drawLine({ start: { x: g.TABLE_MARGIN, y: y + 10 }, end: { x: g.TABLE_MARGIN + g.TABLE_W, y: y + 10 }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
  page.drawText('SPECIFICATIONS & DELIVERY', { x: g.TABLE_MARGIN, y, size: 10, font: fontBold, color: COLOR_DARK });
  y -= 18;
  for (const item of items) {
    if (y < 60) break;
    for (const l of wrapCell(item.name, fontBold, 8, g.TABLE_W - 20)) { page.drawText(l, { x: g.TABLE_MARGIN, y, size: 8, font: fontBold, color: COLOR_BLACK }); y -= 11; }
    y -= 3;
    if (item.installation_requirements) {
      page.drawText('Installation:', { x: g.TABLE_MARGIN + 8, y, size: 7, font: fontBold, color: COLOR_GRAY });
      for (const line of wrapText(item.installation_requirements, font, 7, g.TABLE_W - 80)) { page.drawText(line, { x: g.TABLE_MARGIN + 70, y, size: 7, font, color: COLOR_BLACK }); y -= 11; }
    }
    if (item.delivery_date) {
      page.drawText('Delivery:', { x: g.TABLE_MARGIN + 8, y, size: 7, font: fontBold, color: COLOR_GRAY });
      page.drawText(formatDate(item.delivery_date), { x: g.TABLE_MARGIN + 70, y, size: 7, font, color: COLOR_BLACK }); y -= 11;
    }
    y -= 6;
  }
}

// ── Grid (card) layout ──────────────────────────────────────────────────────────
function drawGridPages(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, bgImage: PDFImage | null, itemImages: Record<string, PDFImage>, font: PDFFont, fontBold: PDFFont): number {
  const rowH = 150, imgSize = 130;
  let pages = 0;
  for (const section of doc.sections) {
    const materials = section.items;
    // Paginate by the height actually available, NOT by a fixed 4 cards per page.
    // Page size follows the workspace's cover template, so it is not always portrait
    // A4: on the 842x541 landscape default cover only two cards fit, and the old
    // `slice(chunk * 4, ...)` + `break` silently dropped cards 3 and 4 of every
    // section — no error, no warning, and page_count still reported success.
    let idx = 0;
    let firstPage = true;
    do {
      const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++;
      drawPageBackground(page, g, bgImage);
      let y = g.PAGE_H - g.MARGIN_TOP;
      if (firstPage && section.title) {
        y = drawHeadingWithRule(page, g, section.title, y, fontBold); y -= 28;
        if (section.intro) { for (const line of wrapText(section.intro, font, 11, g.CONTENT_W).slice(0, 3)) { page.drawText(line, { x: g.MARGIN, y, size: 11, font, color: COLOR_GRAY }); y -= 14; } y -= 4; }
        page.drawLine({ start: { x: g.MARGIN, y: y - 4 }, end: { x: g.PAGE_W - g.MARGIN, y: y - 4 }, thickness: 0.5, color: COLOR_LIGHT_GRAY }); y -= 18;
      } else if (section.title) { y -= 10; page.drawText(`${section.title} (continued)`, { x: g.MARGIN, y, size: 12, font, color: COLOR_GRAY }); y -= 22; }
      let drawn = 0;
      while (idx < materials.length) {
        // Always place at least one card per page — otherwise a page too short for a
        // card would add pages forever instead of dropping content.
        if (drawn > 0 && y - rowH < 60) break;
        const mat = materials[idx];
        const imgX = g.MARGIN, imgY = y - imgSize;
        page.drawRectangle({ x: imgX, y: imgY, width: imgSize, height: imgSize, color: rgb(0.96, 0.96, 0.96), borderColor: COLOR_LIGHT_GRAY, borderWidth: 0.5 });
        const thumb = itemImages[mat.image_key ?? ''] ?? null;
        if (thumb) { const r = Math.min(imgSize / thumb.width, imgSize / thumb.height); const dw = thumb.width * r, dh = thumb.height * r; page.drawImage(thumb, { x: imgX + (imgSize - dw) / 2, y: imgY + (imgSize - dh) / 2, width: dw, height: dh }); }
        else page.drawText('No image', { x: imgX + 38, y: imgY + imgSize / 2, size: 10, font, color: COLOR_GRAY });
        const textX = imgX + imgSize + 16, textW = g.CONTENT_W - imgSize - 16;
        let ty = y - 4;
        page.drawText(truncateText(mat.name, fontBold, 14, textW), { x: textX, y: ty, size: 14, font: fontBold, color: COLOR_DARK }); ty -= 18;
        if (mat.description) for (const line of wrapText(mat.description, font, 10, textW).slice(0, 3)) { page.drawText(line, { x: textX, y: ty, size: 10, font, color: COLOR_BLACK }); ty -= 13; }
        if (mat.specs && Object.keys(mat.specs).length > 0) { const sl = Object.entries(mat.specs).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join('  •  '); ty -= 4; page.drawText(truncateText(sl, font, 9, textW), { x: textX, y: ty, size: 9, font, color: COLOR_GRAY }); ty -= 12; }
        if (mat.unit_price != null) page.drawText(formatCurrency(mat.unit_price, doc.currency), { x: textX, y: imgY + 6, size: 14, font: fontBold, color: COLOR_DARK });
        y -= rowH;
        page.drawLine({ start: { x: g.MARGIN, y: y + 2 }, end: { x: g.PAGE_W - g.MARGIN, y: y + 2 }, thickness: 0.25, color: COLOR_LIGHT_GRAY }); y -= 8;
        idx++; drawn++;
      }
      firstPage = false;
    } while (idx < materials.length);
  }
  if (doc.totals) {
    const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++;
    drawPageBackground(page, g, bgImage);
    drawTotals(page, g, doc.totals, g.PAGE_H - 140, font, fontBold);
  }
  return pages;
}

// ── Specification tables ────────────────────────────────────────────────────────
// Two newspaper-style columns of label/value rows. Values wrap, so a long feature
// list keeps its own row height; a group that runs past the bottom continues in the
// next column (or on the next page) under a "(cont.)" heading rather than being cut.
function drawSpecPages(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, bgImage: PDFImage | null, font: PDFFont, fontBold: PDFFont): number {
  const tables = (doc.spec_tables ?? []).filter((t) => t && t.rows && t.rows.length > 0);
  if (tables.length === 0) return 0;

  const GUTTER = 30;
  const COL_W = (g.CONTENT_W - GUTTER) / 2;
  const LABEL_W = COL_W * 0.46;
  const VALUE_W = COL_W - LABEL_W - 6;
  const LINE_H = 11, ROW_PAD = 5, GROUP_GAP = 15, BOTTOM = 56;
  const FS = 8.5;

  let pages = 0;
  let page: PDFPage = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++;
  let colTop = 0, y = 0, col = 0;
  let first = true;

  const startPage = () => {
    drawPageBackground(page, g, bgImage);
    let hy = g.PAGE_H - g.MARGIN_TOP;
    const heading = doc.spec_title || 'Technical Specification';
    if (first) {
      hy = drawHeadingWithRule(page, g, heading, hy, fontBold); hy -= 24;
      first = false;
    } else {
      page.drawText(`${heading} (continued)`, { x: g.MARGIN, y: hy, size: 12, font, color: COLOR_GRAY }); hy -= 18;
    }
    page.drawLine({ start: { x: g.MARGIN, y: hy }, end: { x: g.PAGE_W - g.MARGIN, y: hy }, thickness: 0.5, color: COLOR_LIGHT_GRAY });
    colTop = hy - 20;
    y = colTop;
    col = 0;
  };

  /** Move to the next column, or a new page when both are used up. */
  const nextColumn = () => {
    col++;
    if (col > 1) { page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++; startPage(); }
    else y = colTop;
  };

  const colX = () => g.MARGIN + col * (COL_W + GUTTER);

  const drawGroupTitle = (title: string) => {
    const x = colX();
    page.drawText(title.toUpperCase(), { x, y, size: 8, font: fontBold, color: COLOR_DARK });
    y -= 5;
    page.drawLine({ start: { x, y }, end: { x: x + COL_W, y }, thickness: 0.5, color: COLOR_DARK });
    y -= 12;
  };

  /** Height a whole group needs, so a short one is never split across a column break. */
  const groupHeight = (t: BrandedSpecTable) => {
    let h = 17; // heading + rule + spacing
    for (const row of t.rows) {
      const lines = wrapText(String(row.value ?? ''), font, FS, VALUE_W);
      h += Math.max(LINE_H, lines.length * LINE_H) + ROW_PAD;
    }
    return h;
  };

  startPage();

  for (const table of tables) {
    // Keep a group whole where it can be: if it does not fit in what is left of this
    // column but would fit in an empty one, move first. Only a group taller than a
    // full column is allowed to split — and it continues, it never gets dropped.
    const gh = groupHeight(table);
    const columnCapacity = colTop - BOTTOM;
    if (y - gh < BOTTOM && gh <= columnCapacity) nextColumn();
    // A group needs its heading plus at least one row, else start it in the next column.
    else if (y - (17 + LINE_H + ROW_PAD) < BOTTOM) nextColumn();
    drawGroupTitle(table.title);

    let rowIdx = 0;
    for (const row of table.rows) {
      const valueLines = wrapText(String(row.value ?? ''), font, FS, VALUE_W);
      const rowH = Math.max(LINE_H, valueLines.length * LINE_H) + ROW_PAD;
      if (y - rowH < BOTTOM) {
        nextColumn();
        drawGroupTitle(`${table.title} (cont.)`);
      }
      const x = colX();
      if (rowIdx % 2 === 1) {
        page.drawRectangle({ x: x - 3, y: y - rowH + LINE_H - 2, width: COL_W + 6, height: rowH, color: COLOR_ROW_ALT });
      }
      page.drawText(truncateText(String(row.label ?? ''), font, FS, LABEL_W), { x, y, size: FS, font, color: COLOR_GRAY });
      let vy = y;
      for (const line of valueLines) {
        page.drawText(line, { x: x + LABEL_W + 6, y: vy, size: FS, font: fontBold, color: COLOR_BLACK });
        vy -= LINE_H;
      }
      y -= rowH;
      rowIdx++;
    }
    y -= GROUP_GAP;
  }

  return pages;
}

function drawIllustrationPages(pdfDoc: PDFDocument, g: Geom, doc: BrandedDoc, pictures: Record<string, PDFImage>, bgImage: PDFImage | null, font: PDFFont, fontBold: PDFFont): number {
  const list = (doc.illustrations ?? []).filter((il) => pictures[il.image_key]);
  let pages = 0;
  for (const [i, il] of list.entries()) {
    const page = pdfDoc.addPage([g.PAGE_W, g.PAGE_H]); pages++;
    drawPageBackground(page, g, bgImage);
    const heading = doc.illustrations_title || 'Sample Renders';
    let y = i === 0
      ? drawHeadingWithRule(page, g, heading, g.PAGE_H - g.MARGIN_TOP, fontBold) - 26
      : g.PAGE_H - g.MARGIN_TOP - 12;
    if (i > 0) { page.drawText(`${heading} (continued)`, { x: g.MARGIN, y: y + 2, size: 10, font, color: COLOR_GRAY }); y -= 20; }
    page.drawText(truncateText(il.title, fontBold, 12, g.CONTENT_W), { x: g.MARGIN, y, size: 12, font: fontBold, color: COLOR_DARK });
    y -= 12;
    const captionLines = il.caption ? wrapText(il.caption, font, 8.5, g.CONTENT_W) : [];
    const bottom = 56 + captionLines.length * 11 + 6;
    const img = pictures[il.image_key];
    const k = Math.min(g.CONTENT_W / img.width, (y - bottom) / img.height);
    const w = img.width * k;
    const h = img.height * k;
    page.drawImage(img, { x: g.MARGIN + (g.CONTENT_W - w) / 2, y: y - h, width: w, height: h });
    let cy = y - h - 14;
    for (const line of captionLines) { page.drawText(line, { x: g.MARGIN, y: cy, size: 8.5, font, color: COLOR_GRAY }); cy -= 11; }
  }
  return pages;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────
async function embedImage(pdfDoc: PDFDocument, bytes: Uint8Array | null): Promise<PDFImage | null> {
  if (!bytes || bytes.length < 8) return null;
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await pdfDoc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await pdfDoc.embedJpg(bytes);
    try { return await pdfDoc.embedPng(bytes); } catch { /* */ }
    try { return await pdfDoc.embedJpg(bytes); } catch { /* */ }
  } catch { /* */ }
  return null;
}
function drawRightAligned(page: PDFPage, text: string, rightX: number, y: number, size: number, font: PDFFont, color: RGB): void {
  page.drawText(text, { x: rightX - font.widthOfTextAtSize(text, size), y, size, font, color });
}
/** Paint the workspace's content-page artwork behind a page. */
function drawPageBackground(page: PDFPage, g: Geom, bgImage: PDFImage | null): void {
  if (!bgImage) return;
  page.drawImage(bgImage, { x: 0, y: 0, width: g.PAGE_W, height: g.PAGE_H });
}

const HEADING_SIZE = 22;
const HEADING_RULE_W = 32;
const HEADING_RULE_H = 3;
/** Clearance between the accent rule and the tallest glyph below it. */
const HEADING_RULE_GAP = 4;

/**
 * Accent rule ABOVE a section heading. `y` is the TOP of the block; returns the
 * heading's baseline so the caller keeps its own spacing below.
 */
function drawHeadingWithRule(page: PDFPage, g: Geom, title: string, y: number, fontBold: PDFFont): number {
  const ruleY = y - HEADING_RULE_H;
  page.drawRectangle({ x: g.MARGIN, y: ruleY, width: HEADING_RULE_W, height: HEADING_RULE_H, color: COLOR_DARK });
  const ascent = fontBold.heightAtSize(HEADING_SIZE, { descender: false });
  const baseline = ruleY - HEADING_RULE_GAP - ascent;
  page.drawText(title, { x: g.MARGIN, y: baseline, size: HEADING_SIZE, font: fontBold, color: COLOR_DARK });
  return baseline;
}

function sectionHeader(page: PDFPage, title: string, x: number, y: number, fontBold: PDFFont): number {
  page.drawText(title, { x, y, size: 10, font: fontBold, color: COLOR_DARK });
  return y - 22;
}
function fieldList(page: PDFPage, fields: BrandedField[], x: number, y: number, width: number, font: PDFFont, fontBold: PDFFont): number {
  for (const f of fields) {
    page.drawText(f.label, { x, y, size: 8, font, color: COLOR_GRAY }); y -= 14;
    for (const line of wrapText(f.value, fontBold, 10, width)) { page.drawText(line, { x, y, size: 10, font: fontBold, color: COLOR_BLACK }); y -= 14; }
    y -= 4;
  }
  return y;
}
function labelValue(page: PDFPage, label: string, value: string | null, x: number, y: number, font: PDFFont, fontBold: PDFFont): number {
  page.drawText(label, { x, y, size: 8, font, color: COLOR_GRAY }); y -= 14;
  page.drawText(value || 'N/A', { x, y, size: 10, font: fontBold, color: COLOR_BLACK });
  return y - 18;
}
function truncateText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string {
  if (!text) return '';
  if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return text;
  let t = text;
  while (t.length > 0 && font.widthOfTextAtSize(t + '...', fontSize) > maxWidth) t = t.slice(0, -1);
  return t + '...';
}
/** wrapText that also breaks a single word wider than the cell, so no text is ever dropped. */
function wrapCell(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const line of wrapText(text, font, fontSize, maxWidth)) {
    let rest = line;
    while (rest && font.widthOfTextAtSize(rest, fontSize) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), fontSize) > maxWidth) cut--;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    out.push(rest);
  }
  return out.length ? out : [''];
}
function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of String(text ?? '').split(/\r?\n/)) {
    if (para.trim() === '') { lines.push(''); continue; }
    let cur = '';
    for (const word of para.split(/[ \t]+/).filter(Boolean)) {
      const test = cur ? `${cur} ${word}` : word;
      if (font.widthOfTextAtSize(test, fontSize) > maxWidth && cur) { lines.push(cur); cur = word; } else cur = test;
    }
    if (cur) lines.push(cur);
  }
  return lines;
}
function formatDate(iso?: string | null): string {
  if (!iso) return fmtDate(new Date());
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso) : fmtDate(d);
}
function fmtDate(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
function formatCurrency(amount: number, currency = 'EUR'): string {
  return formatMoney(amount, currency);
}
