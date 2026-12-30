import { useEffect, useMemo } from 'react';
import { docTypeEnabled, isServiceDocType, issuableDocTypeCodes } from '@/modules/finance/issuableDocTypes';
import { supabase } from '@/integrations/supabase/client';
import { CRM_SEARCH_COLUMN, foldedLike } from '@/services/crmSearch';
import { invoicingSetupService, type RefRow } from '@/services/invoicingSetupService';
import { EMPTY_SHIP_ADDRESS } from '@/modules/finance/components/ShipAddressFields';
import { financeCategoriesService } from '@/modules/finance/services/financeCategoriesService';
import { servicesService } from '@/modules/finance/services/servicesService';
import { financeService, vatPctForCat } from '@/modules/finance/services/financeService';
import { invoiceDisplayNumber } from '@/modules/finance/documentNumber';
import {
  buyerIsConsumer as isConsumerBuyer, documentRequiresBusinessBuyer,
} from '@/modules/finance/utils/salesDocumentKind';
import { validateVatViaVies } from '@/services/viesService';
import { MYDATA_PAYMENT_CODE } from '@/modules/finance/paymentVocabulary';
import { toLocalISODate, todayLocalISO } from '@/utils/datetime';
import { ordersService } from '@/modules/finance/services/ordersService';
import type { Customer, TaxRef } from '@/modules/finance/components/invoice-form/invoiceFormTypes';
import { PRODUCT_SUGGEST_MIN, emptyLine } from '@/modules/finance/components/invoice-form/invoiceFormShared';
import type { InvoiceState } from '@/modules/finance/components/invoice-form/useInvoiceState';

const EDIT_LINE_COLUMNS = 'id, description, sku, quantity, unit_price, unit, measurement_unit_code, discounted_price, '
  + 'selected_attributes, selected_color, selected_size, vat_category, vat_exemption_category, '
  + 'income_classification_type, income_classification_category, fees_category, fees_amount, '
  + 'stamp_duty_category, stamp_duty_amount, other_taxes_category, other_taxes_amount, deductions_amount, '
  + 'withheld_category, line_comments, invoice_detail_type, rec_type, product_id';

/** What the form reads when it opens: the seller, the buyer, the lists, and the invoice being edited. */
export function useInvoiceLoad(h: InvoiceState) {
  const {
    workspaceId, open, onOpenChange, initialCustomer, initialItems, initialDocType, initialNotes,
    initialCategoryId, editInvoiceId, toast, setEditing, catalogsReady, setCatalogsReady, pendingEdit,
    setTab, customer, setCustomer, customerSearch, setCustomerSearch, setCustomerOptions, customerAddr,
    setCustomerAddr, setAddrUnitId, setValidatingVat, setRiskRules, setBuyerOutstanding,
    setPartyOpenDocs, setPaidUpfront, setCashPctText, termsBeforeUpfront, setIssuer, setPreviewBanks,
    setClientDialogOpen, documentType, setDocumentType, setDocTypePinned, setActivityCode, setCurrency,
    setVatRate, paymentTermsDays, setPaymentTermsDays, setIssueDate, setNotes, setCategoryId, branchCode,
    setBranchCode, setDocLanguage, setWithholdingCode, setWithholdingAmount, setPaymentMethodCode,
    setPaymentMethodInfo, setVatSuspension, setSelfPricing, selfBillSupplierId, setSelfBillSupplierId,
    setSelfBillSuppliers, setSelfBillSupplierRow, setExchangeRate, setPaymentMethods,
    setPricesIncludeVat, setDigitalFee, setRelatedDocument, setPrintTerms, setIncludeInMyf,
    setExcludeFromPnl, setPrintOnlineCode, setInfoBox, setLogoMode, setSubmitNow, setSendEmail,
    setMoveStock, autoNext, setAutoNext, seriesOptions, setSeriesOptions, chosenSeriesId,
    setChosenSeriesId, setDocTypes, setOffDocTypes, setIncTypes, setIncCats, setExpTypes, setExpCats,
    setExpenseType, setExpenseCategory, setUnits, setWithholdings, setDocTaxes, setFeesRefs,
    setStampRefs, setOtherTaxRefs, setDocDefaults, setCategories, setBranches, setServices, setGUnit,
    setGVat, setGIncType, setGIncCat, setLines, prodSearch, setProdResults, setProdImages, prodOpenRow,
    setHasShipping, setFromAddr, setToAddr, setTransportDate, setTransportTime, setVehicleNumber,
    setResponsible, setMovePurpose, setIsB2g, setB2gContractRef, setB2gBuyerRef, setB2gBuyerReg,
    setB2gBuyerIdentifier, setB2gBudgetIdentifier, setB2gDueDate, setB2gCpv, setB2gPoRef,
  } = h;
  const togglePaidUpfront = (on: boolean) => {
    setPaidUpfront(on);
    if (on) { termsBeforeUpfront.current = paymentTermsDays; setPaymentTermsDays('0'); }
    else { setPaymentTermsDays(termsBeforeUpfront.current ?? '30'); termsBeforeUpfront.current = null; }
  };
  useEffect(() => {
    if (!workspaceId || !open || editInvoiceId) return;
    financeService.getActiveCashDiscountPct(workspaceId).then((p) => setCashPctText(p ? String(p) : '')).catch(() => {});
  }, [workspaceId, open, editInvoiceId]);

  // Validate the counterpart's VAT via VIES before invoicing (caches onto crm_companies).
  const validateCounterpartVat = async () => {
    if (!customer || customer.type !== 'company' || !customerAddr?.vat_number) return;
    try {
      setValidatingVat(true);
      const res = await validateVatViaVies({
        countryCode: customerAddr.country_code || 'EL',
        vatNumber: customerAddr.vat_number,
        companyId: customer.id,
        workspaceId,
      });
      const { data } = await supabase.from('crm_companies').select('*').eq('id', customer.id).maybeSingle();
      if (data) setCustomerAddr(data);
      toast({
        title: res.valid ? 'VAT validated (VIES)' : res.skipped_reason ? 'Validation skipped' : 'VAT not valid',
        description: res.message || res.legal_name || undefined,
        variant: res.valid === false && !res.skipped_reason ? 'destructive' : undefined,
      });
    } catch (e: any) {
      toast({ title: 'Validation failed', description: e?.message, variant: 'destructive' });
    } finally {
      setValidatingVat(false);
    }
  };
  const nextNumber = useMemo(() => {
    const c = seriesOptions.find((o) => o.id === chosenSeriesId);
    return c ? { series: c.series, number: c.next_number } : autoNext;
  }, [seriesOptions, chosenSeriesId, autoNext]);

  // ── Reset on open ──
  useEffect(() => {
    if (!open) return;
    setTab('details'); setEditing(null); setCatalogsReady(false); pendingEdit.current = null;
    // Pre-select the buyer when opened from a party page; the [customer] effect
    // below loads its address. Otherwise start blank.
    setCustomer(initialCustomer ?? null); setCustomerSearch(''); setCustomerOptions([]); setCustomerAddr(null);
    setClientDialogOpen(false);
    setDocumentType(initialDocType || '1.1'); setDocTypePinned(false); setActivityCode(''); setCurrency('EUR'); setVatRate('24'); setPaymentTermsDays('30');
    setIssueDate(todayLocalISO()); setNotes(initialNotes ?? '');
    setCategoryId(initialCategoryId ?? ''); setBranchCode('0'); setDocLanguage('en'); setWithholdingCode(''); setWithholdingAmount('');
    setPaymentMethodCode(String(MYDATA_PAYMENT_CODE.on_credit)); setPaymentMethodInfo(''); setVatSuspension(false); setSelfPricing(false); setSelfBillSupplierId(''); setExchangeRate('');
    setPricesIncludeVat(false); setDigitalFee(''); setRelatedDocument(''); setPrintTerms(true); setIncludeInMyf(true); setExcludeFromPnl(false); setMoveStock(true);
    setPrintOnlineCode(true); setInfoBox(''); setLogoMode('auto'); setSubmitNow(true); setSendEmail(false); setAutoNext(null); setChosenSeriesId('auto');
    setGUnit(''); setGVat(''); setGIncType(''); setGIncCat(''); setDocTaxes([]);
    setLines(initialItems && initialItems.length ? initialItems.map((it) => emptyLine(it)) : [emptyLine()]);
    setHasShipping(false); setFromAddr(EMPTY_SHIP_ADDRESS); setToAddr(EMPTY_SHIP_ADDRESS); setTransportDate(''); setTransportTime('');
    setVehicleNumber(''); setResponsible(''); setMovePurpose('1');
    setIsB2g(false); setB2gContractRef(''); setB2gBuyerRef(''); setB2gBuyerReg('');
    setB2gBuyerIdentifier(''); setB2gBudgetIdentifier(''); setB2gDueDate(''); setB2gCpv(''); setB2gPoRef('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialCustomer?.id, initialCustomer?.type]);

  // Suppliers this workspace may self-bill for. An agreement row that is present but not active,
  // or missing its signed/authorized dates, is deliberately NOT offered — self_billing_blocks
  // would refuse it at issuance anyway, and offering it only moves the refusal later.
  useEffect(() => {
    if (!open) { setSelfBillSuppliers([]); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('finance_self_billing_agreements')
        .select('supplier_company_id, crm_companies!inner(id, name)')
        .eq('workspace_id', workspaceId)
        .eq('is_active', true)
        .not('agreement_signed_on', 'is', null)
        .not('issuer_vat_authorized_on', 'is', null);
      if (cancelled) return;
      const rows = (data ?? [])
        .map((r: any) => ({ id: r.crm_companies?.id as string, name: (r.crm_companies?.name as string) ?? '' }))
        .filter((r: { id?: string }) => !!r.id)
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
      setSelfBillSuppliers(rows);
    })();
    return () => { cancelled = true; };
  }, [open, workspaceId]);

  // The chosen supplier's full identity, so the live preview heads the document with the party
  // the envelope will name as issuer rather than with a bare name.
  useEffect(() => {
    if (!selfBillSupplierId) { setSelfBillSupplierRow(null); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from('crm_companies').select('*').eq('id', selfBillSupplierId).maybeSingle();
      if (!cancelled) setSelfBillSupplierRow(data ?? null);
    })();
    return () => { cancelled = true; };
  }, [selfBillSupplierId]);

  // ── Load catalogs + issuer ──
  useEffect(() => {
    if (!open) return;
    (async () => {
      const [allTypes, enabled, ic, cat, wh, mu, pm, feesR, stampR, otherR, fs, allSeries, expT, expC] = await Promise.all([
        invoicingSetupService.listReference('invoice_type'),
        invoicingSetupService.getDocTypeSettings(workspaceId),
        invoicingSetupService.listReference('income_classification_type'),
        invoicingSetupService.listReference('income_classification_category'),
        invoicingSetupService.listReference('withholding_tax'),
        invoicingSetupService.listReference('measurement_unit'),
        invoicingSetupService.listReference('payment_method'),
        invoicingSetupService.listReference('fees'),
        invoicingSetupService.listReference('stamp_duty'),
        invoicingSetupService.listReference('other_taxes'),
        supabase.from('finance_settings').select('*').eq('workspace_id', workspaceId).maybeSingle(),
        invoicingSetupService.listSeries(workspaceId),
        invoicingSetupService.listReference('expense_classification_type'),
        invoicingSetupService.listReference('expense_classification_category'),
      ]);
      const toTaxRef = (r: RefRow): TaxRef => ({ code: r.code, description: r.description, rate: r.rate, rate_kind: r.rate_kind });
      // Only offer enabled categories — deprecated myDATA codes (e.g. other-taxes 1/2,
      // which v1.0.9 forbids transmitting) are flagged is_enabled=false in mydata_reference.
      setWithholdings(wh.filter((r) => r.is_enabled).map(toTaxRef));
      setFeesRefs(feesR.filter((r) => r.is_enabled).map(toTaxRef));
      setStampRefs(stampR.filter((r) => r.is_enabled).map(toTaxRef));
      setOtherTaxRefs(otherR.filter((r) => r.is_enabled).map(toTaxRef));
      setUnits(mu.map((u) => ({ code: u.code, description: u.description })));
      setPaymentMethods(pm.map((p) => ({ code: p.code, description: p.description })));
      setIssuer(fs.data ?? null);
      setSubmitNow((fs.data as any)?.auto_send_to_aade !== false);
      // Prefill the invoice Notes with the workspace default (editable per-invoice).
      if (!editInvoiceId && (fs.data as any)?.default_invoice_notes) setNotes(String((fs.data as any).default_invoice_notes));
      financeCategoriesService.list(workspaceId).then(setCategories).catch(() => setCategories([]));
      servicesService.list(workspaceId).then(setServices).catch(() => setServices([]));
      financeService.listInvoiceBankAccounts(workspaceId).then(setPreviewBanks).catch(() => setPreviewBanks([]));
      invoicingSetupService.listBranches(workspaceId).then((b) => { setBranches(b); if (!editInvoiceId) setBranchCode(String(b.find((x) => x.branch_code === 0)?.branch_code ?? 0)); }).catch(() => setBranches([]));
      const enabledCodes = allTypes.filter((t) => docTypeEnabled(t.code, enabled)).map((t) => t.code);
      const issuableCodes = issuableDocTypeCodes(enabledCodes, allSeries ?? []);
      const visible = allTypes.filter((t) => issuableCodes.has(t.code));
      setDocTypes(visible.map((t) => ({ code: t.code, description: t.description })));
      setOffDocTypes(allTypes.filter((t) => t.is_enabled && !enabledCodes.includes(t.code)).map((t) => ({ code: t.code, description: t.description })));
      setIncTypes(ic.map((t) => ({ code: t.code, description: t.description })));
      setIncCats(cat.map((t) => ({ code: t.code, description: t.description })));
      setExpTypes(expT.map((t) => ({ code: t.code, description: t.description })));
      setExpCats(expC.map((t) => ({ code: t.code, description: t.description })));
      setDocDefaults(Object.fromEntries(Object.values(enabled).map((e) => [e.code, { type: e.default_income_classification_type, category: e.default_income_classification_category, wh: e.default_withholding_code }])));
      if (!editInvoiceId && visible.length && !visible.some((t) => t.code === '1.1')) setDocumentType(visible[0].code);
      setCatalogsReady(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, workspaceId]);

  // ── Customer search ──
  useEffect(() => {
    if (!open) return;
    const term = customerSearch.trim();
    if (term.length < 2) { setCustomerOptions([]); return; }
    const t = setTimeout(async () => {
      // Search across more than just the name — a short-name you remember might be
      // the email, the website domain, or the VAT number. `search_fold` holds all of them,
      // accent-folded, so a Greek customer is found however their name is typed.
      const like = foldedLike(term);
      const businessOnly = documentRequiresBusinessBuyer(documentType);
      let contactQuery = supabase.from('crm_contacts')
        .select('id, name, first_name, last_name, email, website, vat_number, contact_type')
        .ilike(CRM_SEARCH_COLUMN, like);
      if (businessOnly) contactQuery = contactQuery.or('vat_number.not.is.null,contact_type.eq.company');
      const [contacts, companies] = await Promise.all([
        contactQuery.limit(8),
        supabase.from('crm_companies')
          .select('id, name, email, website, vat_number')
          .ilike(CRM_SEARCH_COLUMN, like)
          .limit(8),
      ]);
      const opts: Customer[] = [];
      // Businesses first — they're the preferred billing target.
      for (const c of companies.data ?? []) {
        opts.push({
          type: 'company', id: c.id, source: 'business',
          label: c.name || c.email || c.id,
          sub: [c.vat_number ? `VAT ${c.vat_number}` : null, c.email, c.website].filter(Boolean).join(' · ') || undefined,
        });
      }
      for (const c of contacts.data ?? []) {
        if (businessOnly && isConsumerBuyer({ isCompany: false, vatNumber: c.vat_number, contactType: c.contact_type })) continue;
        opts.push({
          type: 'contact', id: c.id, source: 'person',
          label: c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || c.id,
          sub: [c.vat_number ? `VAT ${c.vat_number}` : null, c.email, c.website].filter(Boolean).join(' · ') || undefined,
        });
      }
      setCustomerOptions(opts);
    }, 200);
    return () => clearTimeout(t);
  }, [customerSearch, open, documentType]);

  // Load the workspace's buyer risk-gate rules once per open.
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const s = await financeService.getSettings(workspaceId);
        setRiskRules({
          block_inactive: s.risk_block_inactive_vat,
          block_unvalidated: s.risk_block_unvalidated_vat,
          warn_over: s.risk_warn_over_credit_limit,
          block_over: s.risk_block_over_credit_limit,
        });
      } catch { /* keep safe defaults */ }
    })();
  }, [open, workspaceId]);

  useEffect(() => {
    if (!customer) { setCustomerAddr(null); setBuyerOutstanding(0); return; }
    (async () => {
      const table = customer.type === 'company' ? 'crm_companies' : 'crm_contacts';
      const { data } = await supabase.from(table).select('*').eq('id', customer.id).maybeSingle();
      setCustomerAddr(data ?? null);
      // Adopt the party's defaults: ΜΥΦ inclusion and the default VAT-exemption category.
      if (!editInvoiceId && data && (data as any).include_in_myf === false) setIncludeInMyf(false);
      // Public-sector segment → default to B2G issuance + prefill the buyer registration id.
      if (!editInvoiceId && data && (data as any).contact_group === 'public_sector') {
        setIsB2g(true);
        if ((data as any).vat_number) setB2gBuyerReg(String((data as any).vat_number));
      }
      // Outstanding — via the canonical RPC so it nets unallocated on-account credit and counts
      // only inbound payments. Same number the invoice PDF prints as "Previous balance", so the
      // credit gate and the document can never disagree.
      const bal = await financeService.getCustomerBalance(workspaceId, {
        companyId: customer.type === 'company' ? customer.id : null,
        contactId: customer.type === 'contact' ? customer.id : null,
        excludeInvoiceId: editInvoiceId ?? null,
      }).catch(() => null);
      setBuyerOutstanding(Number(bal?.net_balance ?? 0));
    })();
  }, [customer, workspaceId, editInvoiceId]);

  useEffect(() => {
    setPartyOpenDocs({ drafts: [], orders: [] });
    if (!customer || editInvoiceId) return;
    let cancelled = false;
    const party = customer.type === 'company' ? { companyId: customer.id } : { contactId: customer.id };
    void Promise.all([
      financeService.listInvoices({
        workspaceId, status: ['draft'], limit: 5,
        ...(customer.type === 'company' ? { customerCompanyId: customer.id } : { customerContactId: customer.id }),
      }).catch(() => []),
      ordersService.listUninvoicedOutstanding({ workspaceId, ...party }).catch(() => []),
    ]).then(([drafts, orders]) => {
      if (cancelled) return;
      setPartyOpenDocs({
        drafts: drafts.map((d) => ({ id: d.id, label: invoiceDisplayNumber(d), total: Number(d.total ?? 0), currency: d.currency })),
        orders: orders.filter((o) => o.order_type === 'sales').slice(0, 5)
          .map((o) => ({ id: o.id, label: o.order_number ?? 'Order', outstanding: o.outstanding, currency: o.currency })),
      });
    });
    return () => { cancelled = true; };
  }, [customer, workspaceId, editInvoiceId]);

  // Reset the chosen sub-unit when the customer changes (the picker re-adopts the new
  // party's default unit, if any).
  useEffect(() => {
    const pending = pendingEdit.current;
    setAddrUnitId(pending?.addrUnitId ?? null);
    if (pending) pending.addrUnitId = null;
  }, [customer?.id]);

  // Edit mode: load the stored invoice once the catalogs have set their defaults, so nothing
  // the open-time effects write lands on top of what the document actually says.
  useEffect(() => {
    if (!open || !editInvoiceId || !catalogsReady) return;
    let cancelled = false;
    (async () => {
      // Named columns: the line cost is column-withheld (#358), and `*` refuses the whole read.
      const [{ data: inv, error: invErr }, { data: items, error: itemsErr }, { data: taxes, error: taxesErr }] = await Promise.all([
        supabase.from('invoices').select('*').eq('id', editInvoiceId).maybeSingle(),
        supabase.from('invoice_items').select(EDIT_LINE_COLUMNS).eq('invoice_id', editInvoiceId).order('added_at', { ascending: true }),
        supabase.from('invoice_taxes').select('*').eq('invoice_id', editInvoiceId).order('sort_order', { ascending: true }),
      ]);
      if (cancelled) return;
      const loadErr = invErr ?? itemsErr ?? taxesErr;
      if (loadErr || !inv || !items?.length) {
        toast({ title: 'Could not load the invoice for editing', description: loadErr?.message ?? 'Its lines could not be read.', variant: 'destructive' });
        onOpenChange(false);
        return;
      }
      const v = inv as any;
      const str = (x: unknown) => (x == null ? '' : String(x));
      let cust: Customer | null = null;
      if (v.customer_company_id || v.customer_contact_id) {
        const isCo = !!v.customer_company_id;
        const { data: party } = isCo
          ? await supabase.from('crm_companies').select('id, name, email').eq('id', v.customer_company_id).maybeSingle()
          : await supabase.from('crm_contacts').select('id, name, first_name, last_name, email').eq('id', v.customer_contact_id).maybeSingle();
        const p = party as any;
        cust = {
          type: isCo ? 'company' : 'contact',
          id: isCo ? v.customer_company_id : v.customer_contact_id,
          label: p?.name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || p?.email || 'Customer',
        };
      }
      const costs = await financeService.invoiceItemCosts([v.id]);
      if (cancelled) return;
      pendingEdit.current = { addrUnitId: v.customer_address_unit_id ?? null, seriesId: v.chosen_series_id ?? null };
      setEditing({ status: v.status, number: invoiceDisplayNumber(v), total: Number(v.total ?? 0), settled: Math.max(0, Number(v.total ?? 0) - Number(v.amount_due ?? v.total ?? 0)) });
      setCustomer(cust);
      setDocumentType(v.document_type || '1.1'); setDocTypePinned(true);
      setActivityCode(v.activity_kad?.code ?? ''); setCurrency(v.currency || 'EUR'); setVatRate(str(v.vat_rate ?? 24));
      setPaymentTermsDays(str(v.payment_terms_days ?? 30));
      setIssueDate(v.issued_at ? toLocalISODate(new Date(v.issued_at)) : todayLocalISO());
      setNotes(v.notes ?? ''); setCategoryId(v.category_id ?? ''); setBranchCode(str(v.branch_code ?? 0));
      setDocLanguage(v.doc_language === 'el' ? 'el' : 'en');
      setPaymentMethodCode(str(v.payment_method_code)); setPaymentMethodInfo(v.payment_method_info ?? '');
      setVatSuspension(!!v.vat_payment_suspension);
      setSelfPricing(!!v.self_billed_supplier_company_id); setSelfBillSupplierId(v.self_billed_supplier_company_id ?? '');
      setExchangeRate(str(v.exchange_rate)); setPricesIncludeVat(!!v.prices_include_vat);
      setPaidUpfront(!!v.paid_upfront); setCashPctText(Number(v.cash_discount_pct) ? str(v.cash_discount_pct) : ''); setDigitalFee(Number(v.digital_transaction_fee) ? str(v.digital_transaction_fee) : '');
      setRelatedDocument(v.related_document ?? ''); setPrintTerms(v.print_terms !== false); setIncludeInMyf(v.include_in_myf !== false); setExcludeFromPnl(v.exclude_from_pnl === true);
      setPrintOnlineCode(v.print_online_code !== false); setInfoBox(v.info_box ?? ''); setLogoMode(v.logo_mode === 'none' ? 'none' : 'auto');
      setMoveStock(isServiceDocType(str(v.document_type)) || v.move_stock !== false); setSendEmail(false);
      setExpenseType(v.expense_classification_type ?? ''); setExpenseCategory(v.expense_classification_category ?? '');
      setHasShipping(!!v.has_shipping);
      setFromAddr({ street: v.ship_from_street ?? v.ship_from ?? '', number: v.ship_from_number ?? '', postal: v.ship_from_postal ?? '', city: v.ship_from_city ?? '' });
      setToAddr({ street: v.ship_to_street ?? v.ship_to ?? '', number: v.ship_to_number ?? '', postal: v.ship_to_postal ?? '', city: v.ship_to_city ?? '' });
      setTransportDate(v.transport_date ? String(v.transport_date).slice(0, 10) : '');
      setTransportTime(v.transport_time ? String(v.transport_time).slice(0, 5) : '');
      setVehicleNumber(v.vehicle_number ?? ''); setResponsible(v.responsible ?? ''); setMovePurpose(str(v.move_purpose || '1'));
      const b = v.b2g_details ?? {};
      setIsB2g(!!v.is_b2g); setB2gContractRef(b.contractReference ?? ''); setB2gBuyerRef(b.buyerReference ?? '');
      setB2gBuyerReg(b.buyerLegalRegistrationIdentifier ?? ''); setB2gBuyerIdentifier(b.buyerIdentifier ?? '');
      setB2gBudgetIdentifier(b.budgetIdentifier ?? ''); setB2gDueDate(b.dueDate ?? ''); setB2gCpv(b.cpvCode ?? ''); setB2gPoRef(b.purchaseOrderReference ?? '');
      const rows = (items ?? []) as any[];
      const wh = rows.find((r) => r.withheld_category != null);
      setWithholdingCode(wh ? str(wh.withheld_category) : '');
      setWithholdingAmount(Number(v.total_withheld_amount) ? str(v.total_withheld_amount) : '');
      setLines(rows.length ? rows.map((r) => {
        const pct = vatPctForCat(r.vat_category != null ? String(r.vat_category) : undefined, Number(v.vat_rate ?? 0));
        const unit = Number(r.unit_price ?? 0);
        return emptyLine({
          id: r.id, description: r.description ?? '', sku: r.sku ?? '', quantity: str(r.quantity ?? 1),
          unit_price: str(v.prices_include_vat ? Number((unit * (1 + pct / 100)).toFixed(4)) : unit),
          unit_cost: str(costs.get(r.id)?.unit_cost_snapshot), discount: Number(r.discounted_price) ? str(r.discounted_price) : '',
          unit: r.unit ?? '', measurement_unit_code: str(r.measurement_unit_code),
          selected_attributes: r.selected_attributes ?? {}, color: r.selected_color ?? '', size: r.selected_size ?? '',
          vat_category: str(r.vat_category), vat_exemption: str(r.vat_exemption_category),
          income_classification_type: r.income_classification_type ?? '', income_classification_category: r.income_classification_category ?? '',
          fees_category: str(r.fees_category), fees: Number(r.fees_amount) ? str(r.fees_amount) : '',
          stamp_duty_category: str(r.stamp_duty_category), stamp_duty: Number(r.stamp_duty_amount) ? str(r.stamp_duty_amount) : '',
          other_taxes_category: str(r.other_taxes_category), other_taxes: Number(r.other_taxes_amount) ? str(r.other_taxes_amount) : '',
          deductions: Number(r.deductions_amount) ? str(r.deductions_amount) : '', line_comments: r.line_comments ?? '',
          invoice_detail_type: str(r.invoice_detail_type), is_other_taxes_line: r.rec_type === 3, product_id: r.product_id ?? null,
        });
      }) : [emptyLine()]);
      setDocTaxes(((taxes ?? []) as any[]).map((t) => ({
        tax_type: str(t.tax_type), tax_category: str(t.tax_category), units: '',
        amount: str(t.tax_amount), label: t.label ?? '', reduces_payable: !!t.reduces_payable,
      })));
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editInvoiceId, catalogsReady]);

  // Preview the series + next number for this doc type + establishment (read-only).
  useEffect(() => {
    if (!open) return;
    (async () => {
      const { data: br } = await supabase.from('finance_branches').select('id').eq('workspace_id', workspaceId).eq('branch_code', parseInt(branchCode, 10) || 0).maybeSingle();
      // A self-billed document draws from the SUPPLIER's single range, and an ordinary one must
      // never draw from it — previewing the wrong series prints a number the issue then contradicts.
      const base = supabase.from('document_series').select('id, series, next_number, branch_id').eq('workspace_id', workspaceId).eq('is_active', true);
      const { data: rows } = selfBillSupplierId
        ? await base.eq('self_billed_supplier_company_id', selfBillSupplierId)
        : await base.eq('doc_code', documentType).is('self_billed_supplier_company_id', null);
      const list = rows ?? [];
      const match = selfBillSupplierId
        ? list[0]
        : (list.find((r: any) => r.branch_id === (br as any)?.id) ?? list.find((r: any) => r.branch_id === null));
      setAutoNext(match ? { series: (match as any).series, number: (match as any).next_number } : null);
      setChosenSeriesId(pendingEdit.current?.seriesId ?? 'auto');
      if (pendingEdit.current) pendingEdit.current.seriesId = null;
      setSeriesOptions(selfBillSupplierId ? [] : list
        .filter((r: any) => r.branch_id === null || r.branch_id === (br as any)?.id)
        .map((r: any) => ({ id: r.id as string, series: r.series as string, next_number: r.next_number as number })));
    })();
  }, [open, workspaceId, documentType, branchCode, selfBillSupplierId]);

  // ── Product search (debounced) ──
  useEffect(() => {
    if (prodOpenRow === null) return;
    const term = prodSearch.trim();
    if (term.length < PRODUCT_SUGGEST_MIN) { setProdResults([]); return; }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('products').select('id, name, sku, item_type, metadata, mydata_income_classification_type, mydata_income_classification_category, mydata_income_classification_type_retail, mydata_income_classification_category_retail').ilike('name', `%${term}%`).limit(8);
      setProdResults(data ?? []);
      const ids = (data ?? []).map((r: { id: string }) => r.id);
      if (ids.length === 0) return;
      const { data: imgs } = await supabase.rpc('get_product_variant_images', { p_pairs: ids.map((id: string) => ({ product_id: id })) });
      const m = new Map<string, string>();
      for (const r of (imgs ?? []) as Array<{ product_id: string; image_url: string | null }>) if (r.image_url) m.set(r.product_id, r.image_url);
      setProdImages(m);
    }, 200);
    return () => clearTimeout(t);
  }, [prodSearch, prodOpenRow]);

  return {
    togglePaidUpfront, validateCounterpartVat, nextNumber,
  };
}
