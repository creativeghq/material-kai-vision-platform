// A provider may only carry 1.1-11.5, so this goes straight to myDATA. ORDER is load-bearing.

export interface ExpenseParty {
  vatNumber: string;
  country: string;
  branch: number;
  name?: string;
  address?: { street?: string; number?: string; postalCode: string; city: string };
}

export interface ExpenseClassification {
  type?: string;
  category?: string;
  amount: number;
}

export interface ExpenseLine {
  lineNumber: number;
  netValue: number;
  vatCategory: number;
  vatAmount: number;
  vatExemptionCategory?: number;
  /** The E3 line and, on a self-assessed purchase, the VAT_36x line beside it. */
  classifications: ExpenseClassification[];
  itemDescr?: string;
}

export interface ExpenseEnvelopeInput {
  invoiceType: string;
  series: string;
  aa: string;
  issueDate: string;
  currency?: string;
  issuer: ExpenseParty;
  counterpart?: ExpenseParty;
  lines: ExpenseLine[];
  /** The MARK of the purchase a credit note (14.31) corrects. */
  correlatedMark?: string;
}

const esc = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const money = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);

// ΑΑΔΕ refuses a name or address on a Greek party (errors 219, 220) and wants the VAT without its prefix.
function party(tag: string, p: ExpenseParty): string {
  const greek = p.country === 'GR';
  const a = greek ? undefined : p.address;
  return [
    `<${tag}>`,
    `<vatNumber>${esc(p.vatNumber)}</vatNumber>`,
    `<country>${esc(p.country)}</country>`,
    `<branch>${Number(p.branch) || 0}</branch>`,
    p.name && !greek ? `<name>${esc(p.name)}</name>` : '',
    a ? [
      '<address>',
      a.street ? `<street>${esc(a.street)}</street>` : '',
      a.number ? `<number>${esc(a.number)}</number>` : '',
      `<postalCode>${esc(a.postalCode)}</postalCode>`,
      `<city>${esc(a.city)}</city>`,
      '</address>',
    ].join('') : '',
    `</${tag}>`,
  ].join('');
}

const classification = (c: ExpenseClassification, id: number): string => [
  '<expensesClassification>',
  c.type ? `<ecls:classificationType>${esc(c.type)}</ecls:classificationType>` : '',
  c.category ? `<ecls:classificationCategory>${esc(c.category)}</ecls:classificationCategory>` : '',
  `<ecls:amount>${money(c.amount)}</ecls:amount>`,
  `<ecls:id>${id}</ecls:id>`,
  '</expensesClassification>',
].join('');

function row(l: ExpenseLine): string {
  return [
    '<invoiceDetails>',
    `<lineNumber>${l.lineNumber}</lineNumber>`,
    l.itemDescr ? `<itemDescr>${esc(l.itemDescr)}</itemDescr>` : '',
    `<netValue>${money(l.netValue)}</netValue>`,
    `<vatCategory>${l.vatCategory}</vatCategory>`,
    `<vatAmount>${money(l.vatAmount)}</vatAmount>`,
    l.vatExemptionCategory ? `<vatExemptionCategory>${l.vatExemptionCategory}</vatExemptionCategory>` : '',
    ...l.classifications.map((c, i) => classification(c, i + 1)),
    '</invoiceDetails>',
  ].join('');
}

export function expenseEnvelopeProblems(input: ExpenseEnvelopeInput): string[] {
  const problems: string[] = [];
  if (!/^\d{2}\.\d{1,2}$/.test(input.invoiceType)) {
    problems.push(`invoiceType "${input.invoiceType}" is not an expense-side myDATA type`);
  }
  if (!input.lines.length) problems.push('a document with no lines states nothing');
  for (const l of input.lines) {
    if (l.vatCategory === 7 && !l.vatExemptionCategory) {
      problems.push(`line ${l.lineNumber} is 0% VAT and states no exemption article`);
    }
    if (!l.classifications.some((c) => c.category)) {
      problems.push(`line ${l.lineNumber} has no expense classification category`);
    }
  }
  if (input.currency && input.currency !== 'EUR') problems.push('a filing is stated in euro');
  if (!input.issuer?.vatNumber) problems.push('the issuer has no VAT number');
  return problems;
}

export function buildExpenseEnvelope(input: ExpenseEnvelopeInput): string {
  const net = input.lines.reduce((s, l) => s + l.netValue, 0);
  const vat = input.lines.reduce((s, l) => s + l.vatAmount, 0);
  const byCategory = new Map<string, ExpenseClassification>();
  for (const c of input.lines.flatMap((l) => l.classifications)) {
    const key = `${c.type ?? ''}|${c.category ?? ''}`;
    const at = byCategory.get(key) ?? { ...c, amount: 0 };
    at.amount += c.amount;
    byCategory.set(key, at);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<InvoicesDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0"',
    ' xmlns:ecls="https://www.aade.gr/myDATA/expensesClassificaton/v1.0"',
    ' xmlns:icls="https://www.aade.gr/myDATA/incomeClassificaton/v1.0">',
    '<invoice>',
    party('issuer', input.issuer),
    input.counterpart ? party('counterpart', input.counterpart) : '',
    '<invoiceHeader>',
    `<series>${esc(input.series)}</series>`,
    `<aa>${esc(input.aa)}</aa>`,
    `<issueDate>${esc(input.issueDate)}</issueDate>`,
    `<invoiceType>${esc(input.invoiceType)}</invoiceType>`,
    `<currency>${esc(input.currency ?? 'EUR')}</currency>`,
    input.correlatedMark ? `<correlatedInvoices>${esc(input.correlatedMark)}</correlatedInvoices>` : '',
    '</invoiceHeader>',
    ...input.lines.map(row),
    '<invoiceSummary>',
    `<totalNetValue>${money(net)}</totalNetValue>`,
    `<totalVatAmount>${money(vat)}</totalVatAmount>`,
    '<totalWithheldAmount>0.00</totalWithheldAmount>',
    '<totalFeesAmount>0.00</totalFeesAmount>',
    '<totalStampDutyAmount>0.00</totalStampDutyAmount>',
    '<totalOtherTaxesAmount>0.00</totalOtherTaxesAmount>',
    '<totalDeductionsAmount>0.00</totalDeductionsAmount>',
    `<totalGrossValue>${money(net + vat)}</totalGrossValue>`,
    ...[...byCategory.values()].map((c, i) => classification(c, i + 1)),
    '</invoiceSummary>',
    '</invoice>',
    '</InvoicesDoc>',
  ].join('');
}

export interface SendOutcome {
  ok: boolean;
  /** Neither a MARK nor a reason: the document may or may not be filed. */
  indeterminate: boolean;
  mark?: string;
  uid?: string;
  errors: string[];
  status: number;
}

/** ResponseDoc (response-v2.0.2.xsd). The MARK is `invoiceMark`; there is no `mark` element. */
export function parseSendResponse(status: number, raw: string): SendOutcome {
  const body = raw.includes('&lt;') && !/<(?:\w+:)?response[\s>]/i.test(raw)
    ? raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    : raw;
  const all = (tag: string) => [...body.matchAll(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`, 'gi'))].map((m) => m[1].trim());
  const messages = all('message');
  const codes = all('code');
  const mark = all('invoiceMark')[0] || undefined;
  const statusCode = all('statusCode')[0];
  const ok = !!mark && messages.length === 0 && (!statusCode || /^success$/i.test(statusCode));
  const refused = messages.length > 0 || (!!statusCode && !/^success$/i.test(statusCode)) || (status >= 400 && status < 500);
  return {
    ok,
    indeterminate: !ok && !refused,
    mark,
    uid: all('invoiceUid')[0] || undefined,
    errors: ok ? []
      : messages.length ? messages.map((m, i) => (codes[i] ? `${codes[i]}: ${m}` : m))
        : [`myDATA answered ${status}${statusCode ? ` ${statusCode}` : ''} with no MARK`],
    status,
  };
}
