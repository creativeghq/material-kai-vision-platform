/**
 * EN 16931 UBL 2.1 — a second SERIALISATION of the invoice derivation, never a second builder.
 *
 * It reads a `FiscalInvoiceInput` and recomputes nothing: every amount in the file is a stored
 * figure. What EN 16931 cannot express is REFUSED, and arithmetic that drifts from the rules
 * (BR-CO-*) is reported as a warning beside the file rather than quietly repaired.
 */
import type { FiscalInvoiceInput, FiscalLine, FiscalParty } from './types.ts';
import { MYDATA_PAYMENT_CODE } from '../paymentVocabulary.generated.ts';
import { mydataExemptionLabel } from '../finance/vat-exemptions.ts';

export const EN16931_CUSTOMIZATION_ID = 'urn:cen.eu:en16931:2017';
export const PEPPOL_BIS_CUSTOMIZATION_ID = 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0';
const PEPPOL_BIS_PROFILE_ID = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0';
const EAS_GREEK_VAT = '9933';
const CENT = 0.01;

export type En16931Result =
  | { ok: true; xml: string; fileName: string; kind: 'invoice' | 'credit_note'; warnings: string[] }
  | { ok: false; refusals: string[] };

export interface PeppolDelivery {
  buyerEndpoint: { scheme: string; id: string };
  buyerReference: string;
  /** The MARK: a Greek seller's Peppol invoice must cite it, so it is filed first. */
  mark: string;
  verificationUrl?: string;
  dueDate?: string;
  deliveryDate?: string;
  deliveryCountry?: string;
  iban?: string;
  bic?: string;
}

// GR-R-001-5 knows no cross-border type, so the document number names the family;
// the VAT category (K, AE, G) states the supply and the MARK names the real filing.
const PEPPOL_GREEK_TYPE: Record<string, string> = { '1.1': '1.1', '1.2': '1.1', '1.3': '1.1', '2.1': '2.1', '2.2': '2.1', '5.1': '5.1', '5.2': '5.2' };

const INVOICE_TYPES = new Set(['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '11.1', '11.2']);
const CREDIT_NOTE_TYPES = new Set(['5.1', '5.2', '11.4']);

const UNIT_CODE: Record<string, string> = {
  pc: 'C62', piece: 'C62', pieces: 'C62', unit: 'C62', kg: 'KGM', kgs: 'KGM', l: 'LTR', lt: 'LTR',
  m: 'MTR', mtr: 'MTR', m2: 'MTK', 'm²': 'MTK', sqm: 'MTK', m3: 'MTQ', 'm³': 'MTQ', cbm: 'MTQ',
};

const PAYMENT_MEANS_CODE: Record<number, string> = {
  [MYDATA_PAYMENT_CODE.domestic_account]: '30',
  [MYDATA_PAYMENT_CODE.foreign_account]: '30',
  [MYDATA_PAYMENT_CODE.web_banking]: '30',
  [MYDATA_PAYMENT_CODE.iris]: '30',
  [MYDATA_PAYMENT_CODE.cash]: '10',
  [MYDATA_PAYMENT_CODE.cheque]: '20',
  [MYDATA_PAYMENT_CODE.pos]: '48',
  [MYDATA_PAYMENT_CODE.on_credit]: '1',
};

const xmlText = (v: unknown): string =>
  String(v ?? '').replace(/[<>&"']/g, (c) => (
    { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' } as Record<string, string>)[c]);

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const amt = (n: number): string => r2(n).toFixed(2);
const qty = (n: number): string => String(Number(n.toFixed(6)));
const present = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== '';

/** VIES prefix, not ISO: Greece is `EL` in a VAT identifier and `GR` in a country element. */
const vatId = (p: FiscalParty): string => {
  const cc = p.country === 'GR' ? 'EL' : p.country;
  const bare = String(p.vatNumber ?? '').replace(/\s/g, '').toUpperCase();
  return bare.startsWith(cc) ? bare : `${cc}${bare}`;
};

interface Group { code: 'S' | 'E' | 'Z' | 'K' | 'AE' | 'G'; percent: number; exemption?: number; taxable: number; tax: number }

const ZERO_ABROAD: Record<string, { code: 'K' | 'AE' | 'G'; vatex: string }> = {
  '1.2': { code: 'K', vatex: 'VATEX-EU-IC' },
  '2.2': { code: 'AE', vatex: 'VATEX-EU-AE' },
  '1.3': { code: 'G', vatex: 'VATEX-EU-G' },
};
const VATEX: Record<string, string> = Object.fromEntries(Object.values(ZERO_ABROAD).map((z) => [z.code, z.vatex]));

function categoryOf(l: FiscalLine, invoiceType: string): Pick<Group, 'code' | 'percent' | 'exemption'> {
  const abroad = l.vatPercent > 0 ? undefined : ZERO_ABROAD[invoiceType];
  if (abroad) return { code: abroad.code, percent: 0, exemption: l.vatExemptionCategory };
  if (l.vatPercent > 0) return { code: 'S', percent: l.vatPercent };
  if (l.vatExemptionCategory) return { code: 'E', percent: 0, exemption: l.vatExemptionCategory };
  return { code: 'Z', percent: 0 };
}

function partyXml(tag: string, p: FiscalParty, endpoint = p.country === 'GR' ? { scheme: EAS_GREEK_VAT, id: vatId(p) } : undefined): string {
  const a = p.address;
  const street = [a?.street, a?.number].filter(present).join(' ');
  return `<cac:${tag}><cac:Party>`
    + (endpoint ? `<cbc:EndpointID schemeID="${xmlText(endpoint.scheme)}">${xmlText(endpoint.id)}</cbc:EndpointID>` : '')
    + `<cac:PartyName><cbc:Name>${xmlText(p.name)}</cbc:Name></cac:PartyName>`
    + '<cac:PostalAddress>'
    + (street ? `<cbc:StreetName>${xmlText(street)}</cbc:StreetName>` : '')
    + (a?.city ? `<cbc:CityName>${xmlText(a.city)}</cbc:CityName>` : '')
    + (a?.postalCode ? `<cbc:PostalZone>${xmlText(a.postalCode)}</cbc:PostalZone>` : '')
    + `<cac:Country><cbc:IdentificationCode>${xmlText(p.country)}</cbc:IdentificationCode></cac:Country>`
    + '</cac:PostalAddress>'
    + `<cac:PartyTaxScheme><cbc:CompanyID>${xmlText(vatId(p))}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
    + `<cac:PartyLegalEntity><cbc:RegistrationName>${xmlText(p.name)}</cbc:RegistrationName></cac:PartyLegalEntity>`
    + '</cac:Party>'
    + `</cac:${tag}>`;
}

function taxCategoryXml(g: Pick<Group, 'code' | 'percent' | 'exemption'>): string {
  return `<cac:TaxCategory><cbc:ID>${g.code}</cbc:ID><cbc:Percent>${qty(g.percent)}</cbc:Percent>`
    + (VATEX[g.code] ? `<cbc:TaxExemptionReasonCode>${VATEX[g.code]}</cbc:TaxExemptionReasonCode>` : '')
    + (mydataExemptionLabel(g.exemption)
      ? `<cbc:TaxExemptionReason>${xmlText(mydataExemptionLabel(g.exemption))}</cbc:TaxExemptionReason>`
      : '')
    + '<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>';
}

const peppolNumber = (vat: string, d: { issueDate: string; branch?: number; invoiceType: string; series?: string; aa: string }): string =>
  [vat, d.issueDate.split('-').reverse().join('/'), d.branch ?? 0, PEPPOL_GREEK_TYPE[d.invoiceType], d.series?.trim() || '0', d.aa.trim()].join('|');

export function serialiseEn16931Ubl(input: FiscalInvoiceInput, peppol?: PeppolDelivery): En16931Result {
  const { header, issuer, counterpart, lines } = input;
  const refusals: string[] = [];
  const warnings: string[] = [];

  const isCredit = CREDIT_NOTE_TYPES.has(header.invoiceType);
  const original = isCredit ? input.correctedInvoice : undefined;
  const supplyType = original?.invoiceType ?? header.invoiceType;
  if (!isCredit && !INVOICE_TYPES.has(header.invoiceType)) {
    refusals.push(`Document type ${header.invoiceType} has no EN 16931 equivalent (invoices and credit notes only).`);
  }
  if (!present(issuer.name)) refusals.push('The seller has no name (BR-06).');
  if (!present(counterpart.name)) refusals.push('The buyer has no name (BR-07).');
  if (!present(issuer.country) || !present(counterpart.country)) refusals.push('Seller and buyer need a country (BR-09, BR-11).');
  if (lines.length === 0) refusals.push('The document has no lines (BR-16).');
  if (input.taxesTotals?.length) refusals.push('Document-level myDATA taxes have no EN 16931 field in this version.');

  if (peppol) {
    if (isCredit && !PEPPOL_GREEK_TYPE[original?.invoiceType ?? '']) refusals.push('The invoice this credit note corrects is not one Peppol accepts from a Greek seller.');
    if (!PEPPOL_GREEK_TYPE[header.invoiceType]) refusals.push(`Document type ${header.invoiceType} is not one Peppol accepts from a Greek seller.`);
    if (!/^\d{9}$/.test(issuer.vatNumber)) refusals.push('The seller needs a 9-digit ΑΦΜ.');
    if (!/^\d+$/.test(peppol.mark)) refusals.push('The document has no MARK yet. File it with ΑΑΔΕ first.');
    if (!present(header.aa)) refusals.push('The document has no number.');
    if (ZERO_ABROAD[supplyType] && !present(counterpart.vatNumber)) refusals.push('The buyer has no VAT number.');
    if (supplyType === '1.2' && !present(peppol.deliveryCountry)) refusals.push('An intra-community supply needs the country it was delivered to (BR-IC-12).');
  }

  const nonVat = (l: FiscalLine) => [l.withheldAmount, l.feesAmount, l.stampDutyAmount, l.otherTaxesAmount, l.deductionsAmount]
    .some((v) => (v ?? 0) > 0);
  const greekTaxLines = lines.filter(nonVat).map((l) => l.lineNumber);
  if (greekTaxLines.length) {
    refusals.push(`Line(s) ${greekTaxLines.join(', ')} carry withholding, fees, stamp duty or other taxes that EN 16931 cannot express here.`);
  }

  const groups = new Map<string, Group>();
  for (const l of lines) {
    if (!present(l.description)) refusals.push(`Line ${l.lineNumber} has no item name (BR-25).`);
    if (!(l.quantity > 0)) refusals.push(`Line ${l.lineNumber} has a quantity of ${l.quantity}.`);
    const gross = l.netValue + (l.discountValue ?? 0);
    if (Math.abs(l.quantity * l.unitPrice - gross) > CENT) {
      refusals.push(`Line ${l.lineNumber}: quantity × unit price (${amt(l.quantity * l.unitPrice)}) is not net + discount (${amt(gross)}).`);
    }
    const c = categoryOf(l, supplyType);
    if (c.code === 'E' && !mydataExemptionLabel(c.exemption)) {
      refusals.push(`Line ${l.lineNumber}: exemption category ${c.exemption} is not in the myDATA table (BR-E-10).`);
    }
    const key =`${c.code}|${c.percent}|${c.exemption ?? ''}`;
    const g = groups.get(key) ?? { ...c, taxable: 0, tax: 0 };
    g.taxable += l.netValue;
    g.tax += l.vatAmount;
    groups.set(key, g);
  }
  if (refusals.length) return { ok: false, refusals };

  for (const g of groups.values()) {
    const expected = r2(g.taxable * g.percent / 100);
    if (Math.abs(r2(g.tax) - expected) > 0) {
      warnings.push(`BR-CO-17: ${g.code} ${g.percent}% VAT is ${amt(g.tax)} but taxable ${amt(g.taxable)} × rate is ${amt(expected)}.`);
    }
  }

  const lineNet = r2(lines.reduce((s, l) => s + l.netValue, 0));
  const totalVat = r2([...groups.values()].reduce((s, g) => s + g.tax, 0));
  const inclusive = r2(lineNet + totalVat);
  const s = input.summary;
  if (Math.abs(lineNet - s.totalNetValue) > CENT) warnings.push(`Net total ${amt(lineNet)} differs from the stored summary ${amt(s.totalNetValue)}.`);
  if (Math.abs(totalVat - s.totalVatAmount) > CENT) warnings.push(`VAT total ${amt(totalVat)} differs from the stored summary ${amt(s.totalVatAmount)}.`);
  if (Math.abs(inclusive - s.totalGrossValue) > CENT) warnings.push(`Gross total ${amt(inclusive)} differs from the stored summary ${amt(s.totalGrossValue)}.`);

  const cur = xmlText(header.currency || 'EUR');
  const money = (tag: string, n: number, text = amt(n)) =>
    `<cbc:${tag} currencyID="${cur}">${text}</cbc:${tag}>`;

  const root = isCredit ? 'CreditNote' : 'Invoice';
  const lineTag = isCredit ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCredit ? 'CreditedQuantity' : 'InvoicedQuantity';
  const number = `${header.series ?? ''} ${header.aa ?? ''}`.trim();
  const documentId = peppol
    ? peppolNumber(issuer.vatNumber, { ...header, branch: issuer.branch })
    : number;

  const lineXml = lines.map((l) => {
    const c = categoryOf(l, supplyType);
    const unit = UNIT_CODE[String(l.measurementUnitLabel ?? '').trim().toLowerCase()] ?? 'C62';
    return `<cac:${lineTag}><cbc:ID>${l.lineNumber}</cbc:ID>`
      + `<cbc:${qtyTag} unitCode="${unit}">${qty(l.quantity)}</cbc:${qtyTag}>`
      + money('LineExtensionAmount', l.netValue)
      + ((l.discountValue ?? 0) > 0
        ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Discount</cbc:AllowanceChargeReason>${money('Amount', l.discountValue!)}</cac:AllowanceCharge>`
        : '')
      + '<cac:Item>'
      + `<cbc:Name>${xmlText(l.description)}</cbc:Name>`
      + (present(l.code) ? `<cac:SellersItemIdentification><cbc:ID>${xmlText(l.code)}</cbc:ID></cac:SellersItemIdentification>` : '')
      + (present(l.countryOfOrigin) ? `<cac:OriginCountry><cbc:IdentificationCode>${xmlText(l.countryOfOrigin)}</cbc:IdentificationCode></cac:OriginCountry>` : '')
      + (present(l.commodityCode) ? `<cac:CommodityClassification><cbc:ItemClassificationCode listID="HS">${xmlText(l.commodityCode)}</cbc:ItemClassificationCode></cac:CommodityClassification>` : '')
      + `<cac:ClassifiedTaxCategory><cbc:ID>${c.code}</cbc:ID><cbc:Percent>${qty(c.percent)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>`
      + '</cac:Item>'
      + `<cac:Price>${money('PriceAmount', l.unitPrice, qty(l.unitPrice))}</cac:Price>`
      + `</cac:${lineTag}>`;
  }).join('');

  const means = (input.paymentMethods ?? []).find((p) => PAYMENT_MEANS_CODE[p.type]);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>'
    + `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`
    + `<cbc:CustomizationID>${peppol ? PEPPOL_BIS_CUSTOMIZATION_ID : EN16931_CUSTOMIZATION_ID}</cbc:CustomizationID>`
    + (peppol ? `<cbc:ProfileID>${PEPPOL_BIS_PROFILE_ID}</cbc:ProfileID>` : '')
    + `<cbc:ID>${xmlText(documentId)}</cbc:ID>`
    + `<cbc:IssueDate>${xmlText(header.issueDate)}</cbc:IssueDate>`
    + (peppol && !isCredit ? `<cbc:DueDate>${xmlText(peppol.dueDate ?? header.issueDate)}</cbc:DueDate>` : '')
    + `<cbc:${root}TypeCode>${isCredit ? '381' : '380'}</cbc:${root}TypeCode>`
    + (present(input.documentComments) ? `<cbc:Note>${xmlText(input.documentComments)}</cbc:Note>` : '')
    + `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>`
    + (peppol
      ? `<cbc:BuyerReference>${xmlText(peppol.buyerReference)}</cbc:BuyerReference>`
      : '')
    + (original
      ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${xmlText(peppol ? peppolNumber(issuer.vatNumber, original) : `${original.series} ${original.aa}`.trim())}</cbc:ID><cbc:IssueDate>${xmlText(original.issueDate)}</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference>`
      : '')
    + (peppol
      ? `<cac:AdditionalDocumentReference><cbc:ID>${xmlText(peppol.mark)}</cbc:ID><cbc:DocumentDescription>##M.AR.K##</cbc:DocumentDescription></cac:AdditionalDocumentReference>`
        + (peppol.verificationUrl
          ? `<cac:AdditionalDocumentReference><cbc:ID>${xmlText(peppol.mark)}</cbc:ID><cbc:DocumentDescription>##INVOICE|URL##</cbc:DocumentDescription><cac:Attachment><cac:ExternalReference><cbc:URI>${xmlText(peppol.verificationUrl)}</cbc:URI></cac:ExternalReference></cac:Attachment></cac:AdditionalDocumentReference>`
          : '')
      : '')
    + partyXml('AccountingSupplierParty', issuer, peppol && { scheme: EAS_GREEK_VAT, id: issuer.vatNumber })
    + partyXml('AccountingCustomerParty', counterpart, peppol?.buyerEndpoint)
    + (peppol && present(peppol.deliveryCountry)
      ? `<cac:Delivery><cbc:ActualDeliveryDate>${xmlText(peppol.deliveryDate ?? header.issueDate)}</cbc:ActualDeliveryDate><cac:DeliveryLocation><cac:Address><cac:Country><cbc:IdentificationCode>${xmlText(peppol.deliveryCountry)}</cbc:IdentificationCode></cac:Country></cac:Address></cac:DeliveryLocation></cac:Delivery>`
      : '')
    + (peppol?.iban
      ? `<cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode><cac:PayeeFinancialAccount><cbc:ID>${xmlText(peppol.iban.replace(/\s/g, ''))}</cbc:ID>${peppol.bic ? `<cac:FinancialInstitutionBranch><cbc:ID>${xmlText(peppol.bic)}</cbc:ID></cac:FinancialInstitutionBranch>` : ''}</cac:PayeeFinancialAccount></cac:PaymentMeans>`
      : means && !peppol ? `<cac:PaymentMeans><cbc:PaymentMeansCode>${PAYMENT_MEANS_CODE[means.type]}</cbc:PaymentMeansCode></cac:PaymentMeans>` : '')
    + (peppol && original ? `<cac:PaymentTerms><cbc:Note>${xmlText(`Credit against invoice ${original.series} ${original.aa}`)}</cbc:Note></cac:PaymentTerms>` : '')
    + `<cac:TaxTotal>${money('TaxAmount', totalVat)}`
    + [...groups.values()].map((g) =>
      `<cac:TaxSubtotal>${money('TaxableAmount', g.taxable)}${money('TaxAmount', g.tax)}${taxCategoryXml(g)}</cac:TaxSubtotal>`).join('')
    + '</cac:TaxTotal>'
    + '<cac:LegalMonetaryTotal>'
    + money('LineExtensionAmount', lineNet) + money('TaxExclusiveAmount', lineNet)
    + money('TaxInclusiveAmount', inclusive) + money('PayableAmount', inclusive)
    + '</cac:LegalMonetaryTotal>'
    + lineXml
    + `</${root}>`;

  return {
    ok: true, xml, kind: isCredit ? 'credit_note' : 'invoice', warnings,
    fileName: `${number.replace(/[^A-Za-z0-9._-]+/g, '-') || 'document'}-en16931.xml`,
  };
}
