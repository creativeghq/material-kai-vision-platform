import React from 'react';
import { Check, Loader2, Search, MapPin } from 'lucide-react';
import { docTypeFitsBuyer } from '@/modules/finance/issuableDocTypes';
import { Link } from 'react-router-dom';
import { FINANCE_BASE } from '@/modules/finance/routes';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { FormField, FormGrid, FormSection } from '@/components/core/ui/form-layout';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Switch } from '@/components/core/ui/switch';
import { Badge } from '@/components/core/ui/badge';
import { TabsContent } from '@/components/core/ui/tabs';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { buyerEditUrl } from '@/modules/finance/components/editBuyerToastAction';
import { AddressUnitSelect } from '@/modules/crm/components/AddressUnitSelect';
import { DeliveryVatNotice } from '@/modules/finance/components/DeliveryVatNotice';
import { ShipAddressFields } from '@/modules/finance/components/ShipAddressFields';
import { CreditControlNotice } from '@/modules/finance/components/CreditControlNotice';
import { formatAddressLine } from '@/services/crm.service';
import { formatMoney } from '@/modules/finance/services/financeService';
import { mydataDocNumber } from '@/modules/finance/documentNumber';
import {
  mydataSalesDocumentType, mydataSalesDocumentReason, documentRequiresBusinessBuyer,
} from '@/modules/finance/utils/salesDocumentKind';
import { MYDATA_TYPE_FAMILY } from '@/modules/finance/components/mydataTypes';
import { SELECTABLE_MOVE_PURPOSES } from '@/services/fiscal/fiscalVocabulary';
import type { InvoiceForm } from '@/modules/finance/components/invoice-form/useInvoiceForm';

function groupDocTypes(types: { code: string; description: string }[]) {
  const groups = new Map<string, { code: string; description: string }[]>();
  for (const t of types) {
    const fam = String(t.code).split('.')[0];
    if (!groups.has(fam)) groups.set(fam, []);
    groups.get(fam)!.push(t);
  }
  // Family labels come from the shared MYDATA_TYPE_FAMILY map, never a local copy — the
  // second copy that used to live here is how this picker offered family 6 as "Self-billing"
  // while listing "Self-Delivery Record" / "Self-Supply Record" underneath it.
  return Array.from(groups.entries()).sort(([a], [b]) => Number(a) - Number(b))
    .map(([family, items]) => ({ family, label: MYDATA_TYPE_FAMILY[family] ?? `Type ${family}.x`, items }));
}

// The four document types offered as quick-pick chips; everything else lives in the "More types" dropdown.
const COMMON_DOC_CODES = ['1.1', '2.1', '11.1', '9.3'];

function calendarDaysBetween(from: string, to: string): number | null {
  const parts = (iso: string) => iso.split('-').map(Number);
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  if (!fy || !fm || !fd || !ty || !tm || !td) return null;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** Buyer, document, terms and shipping. */
export const InvoiceDetailsTab: React.FC<{ h: InvoiceForm }> = ({ h }) => {
  const {
    workspaceId, onOpenChange, editing, identityLocked, customer, setCustomer, customerSearch,
    setCustomerSearch, customerOptions, customerAddr, addrUnitId, setAddrUnitId, addrUnitPostcode,
    setAddrUnitPostcode, addrUnitCountry, setAddrUnitCountry, setVatDestinationBlocked, setCreditBlocked,
    validatingVat, buyerOutstanding, partyOpenDocs, paidUpfront, cashPctText, setCashPctText,
    togglePaidUpfront, validateCounterpartVat, setClientDialogOpen, documentType, setDocumentType,
    setDocTypePinned, activityCode, setActivityCode, currency, setCurrency, vatRate, setVatRate,
    paymentTermsDays, setPaymentTermsDays, issueDate, setIssueDate, categoryId, setCategoryId,
    branchCode, setBranchCode, selfPricing, relatedDocument, setRelatedDocument, seriesOptions,
    chosenSeriesId, setChosenSeriesId, nextNumber, docTypes, categories, branches, gVat, hasShipping,
    fromAddr, setFromAddr, toAddr, setToAddr, transportDate, setTransportDate, transportTime,
    setTransportTime, vehicleNumber, setVehicleNumber, responsible, setResponsible, movePurpose,
    setMovePurpose, useHqAddress, useCustomerDelivery, toggleShipping, pickCustomer, totals, addressGap,
    buyerRisk, buyerIsConsumer, kadOptions, serviceDoc, supplyKind, exemptionBuyerOf, saleRegime,
    proposedDocType, zeroRated, offType, turnOnType, applyDocDefault, dueDatePreview,
  } = h;
  return (
    <TabsContent value="details" tabIndex={-1} className="mt-5 space-y-5">
    {/* Parties + document */}
    <FormSection
      title={selfPricing ? 'Billed To (You)' : 'Billed To'}
      action={!selfPricing && (
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => setClientDialogOpen(true)}>+ Add new client</button>
      )}
    >
      {selfPricing ? (
        <div className="rounded-md border border-hairline bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          This is a self-billed document, so the counterpart is your own business — there is no
          customer to pick. The supplier issuing it is chosen on the Taxes tab.
        </div>
      ) : customer ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-2">
            <span className="text-sm">{customer.label}</span>
            <Button size="sm" variant="ghost" onClick={() => setCustomer(null)}>Change</Button>
          </div>
          {customer.type === 'company' && customerAddr?.vat_number && (
            <div className="flex items-center justify-between rounded-md border border-hairline px-3 py-1.5 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="text-muted-foreground">VAT {customerAddr.vat_number}</span>
                {customerAddr.vat_validated
                  ? <Badge variant="outline" className="border-hairline text-foreground">VIES validated</Badge>
                  : <Badge variant="outline" className="border-primary/40 text-primary">Not validated</Badge>}
              </span>
              <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={validatingVat} onClick={validateCounterpartVat}>
                {validatingVat ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Validate via VIES'}
              </Button>
            </div>
          )}

          {/* What this customer already owes, before this invoice. Same figure the PDF
              prints as "Previous balance" — shown here so you know it at issue time. */}
          {customer && Math.abs(buyerOutstanding) >= 0.01 && (
            <div className="rounded-md border border-hairline bg-muted/40 px-3 py-2 text-xs flex items-center justify-between gap-3">
              <span className="text-muted-foreground">
                {buyerOutstanding > 0 ? 'Already owes you' : 'Has credit with you'}
              </span>
              <span className="flex items-center gap-3">
                <span className={`tabular-nums font-medium ${buyerOutstanding > 0 ? 'text-primary' : 'text-foreground'}`}>
                  {formatMoney(Math.abs(buyerOutstanding), currency)}
                </span>
                <span className="text-muted-foreground">
                  → total after this invoice{' '}
                  <span className="tabular-nums font-medium text-foreground">
                    {formatMoney(Math.max(0, buyerRisk.projected), currency)}
                  </span>
                </span>
              </span>
            </div>
          )}

          {(partyOpenDocs.drafts.length > 0 || partyOpenDocs.orders.length > 0) && (
            <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary space-y-1">
              <div className="font-medium">This customer already has an open document — bill from it instead of starting a new one?</div>
              {partyOpenDocs.drafts.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3">
                  <span>Draft invoice <span className="font-mono">{d.label}</span> · <span className="tabular-nums">{formatMoney(d.total, d.currency)}</span></span>
                  <Link to={`${FINANCE_BASE}/invoices/${d.id}`} onClick={() => onOpenChange(false)} className="text-primary hover:underline">Open draft</Link>
                </div>
              ))}
              {partyOpenDocs.orders.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3">
                  <span>Order <span className="font-mono">{o.label}</span>, not yet invoiced · <span className="tabular-nums">{formatMoney(o.outstanding, o.currency)}</span> outstanding</span>
                  <Link to={`${FINANCE_BASE}/orders/${o.id}`} onClick={() => onOpenChange(false)} className="text-primary hover:underline">Open order</Link>
                </div>
              ))}
            </div>
          )}

          {/* Buyer risk gate (ΑΑΔΕ status + credit limit). Hard blocks are red and disable
              issuance; soft warnings are amber and informational. Rules: Finance → Settings. */}
          {addressGap.length > 0 && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
              <span>This customer has no {addressGap.join(' and ')}. AADE refuses the invoice without it. Add it, then come back here.</span>
              <Link to={buyerEditUrl(customer.type, customer.id)} target="_blank" className="font-medium text-primary underline underline-offset-2">Edit customer</Link>
            </div>
          )}
          {buyerRisk.hardBlocked && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <strong>Issuance blocked:</strong> {buyerRisk.blocks.join('; ')}. Fix the buyer in CRM or change the rule under Finance → Settings.
            </div>
          )}
          {!buyerRisk.hardBlocked && buyerRisk.warns.length > 0 && (
            <div className="rounded-md border border-primary/40 bg-[hsl(var(--accent-soft))] px-3 py-2 text-xs text-primary">
              {buyerRisk.warns.map((w, i) => <div key={i}>⚠ {w}</div>)}
            </div>
          )}

          {/* #426 -- credit control, derived server-side. The VAT-status checks above
              stay client-side because they are a different question about the same
              buyer; this one is the boundary, and it lives with the derivation. */}
          <CreditControlNotice
            workspaceId={workspaceId}
            companyId={customer.type === 'company' ? customer.id : null}
            contactId={customer.type === 'contact' ? customer.id : null}
            amount={identityLocked ? Math.max(0, (totals.total || 0) - (editing?.total ?? 0)) : (totals.total || 0)}
            onBlockedChange={setCreditBlocked}
          />

          {/* Bill-to address: main address or one of the party's sub-units. */}
          <AddressUnitSelect
            companyId={customer.type === 'company' ? customer.id : null}
            contactId={customer.type === 'contact' ? customer.id : null}
            value={addrUnitId}
            onChange={(id, unit) => {
              setAddrUnitId(id);
              // The sub-unit wins over the party's own address: that IS the island rule.
              setAddrUnitPostcode(unit?.postal_code ?? customerAddr?.postal_code ?? null);
              setAddrUnitCountry(unit?.country_code ?? unit?.country ?? customerAddr?.country_code ?? null);
            }}
            label="Bill-To Address"
            mainAddressLine={customerAddr ? formatAddressLine(customerAddr) : undefined}
          />

          {/* The rate follows where the goods LAND. Rendered beside the address because
              that is where the decision is actually made. */}
          <DeliveryVatNotice
            standardCategory={gVat ? Number(gVat) : null}
            postalCode={addrUnitPostcode ?? customerAddr?.postal_code ?? null}
            countryCode={addrUnitCountry ?? customerAddr?.country_code ?? null}
            onBlockedChange={setVatDestinationBlocked}
          />
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input id="ni-customer-search" className="pl-8" placeholder={documentRequiresBusinessBuyer(documentType) ? 'Search businesses (VAT-registered)…' : 'Search contacts or companies…'} value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)} />
          {customerOptions.length > 0 && (
            <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border border-hairline bg-popover shadow-md max-h-72 overflow-y-auto">
              {customerOptions.map((o) => (
                <button key={`${o.type}-${o.id}`} type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted" onClick={() => pickCustomer(o)}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{o.label}</span>
                    {o.sub && <span className="block truncate text-xs text-muted-foreground">{o.sub}</span>}
                  </span>
                  <Badge variant="outline" className={`shrink-0 text-xs ${o.source === 'business' ? 'border-primary/50 text-primary' : 'border-border text-muted-foreground'}`}>
                    {o.source === 'business' ? 'Business' : 'Person'}
                  </Badge>
                </button>
              ))}
            </div>
          )}
          {/* Searched and it isn't there yet — offer the create from the term already
              typed, rather than making them clear the box and find "Add new client". */}
          {customerSearch.trim().length >= 2 && customerOptions.length === 0 && (
            <button
              type="button"
              className="mt-1 text-xs text-primary hover:underline"
              onClick={() => setClientDialogOpen(true)}
            >
              + Add “{customerSearch.trim()}” as a new client
            </button>
          )}
          {documentRequiresBusinessBuyer(documentType) && (
            <p className="mt-1 text-xs text-muted-foreground">An invoice lists only businesses with a VAT number. For a private individual, choose Receipt.</p>
          )}
        </div>
      )}
    </FormSection>

    <FormSection title="Document" className="border-t border-hairline pt-4">
    <FormGrid cols={4}>
      <FormField label="Type" className="col-span-full">
        {/* One control: common types as chips + the long myDATA tail in a "More types" dropdown.
            For a private individual (no VAT) only retail receipts (11.x) + movement docs (9.x)
            are offered — AADE rejects an invoice (1.x/2.x) issued to a VAT-less buyer.
            11.2 (ΑΠΥ, service rendered) sits beside 11.1 because a consumer buying a
            SERVICE gets that one, and leaving it out is how every retail service went out
            as a sale of goods. */}
        {identityLocked ? (
          <p className="text-sm">
            <span className="font-medium">{documentType} — {docTypes.find((t) => t.code === documentType)?.description ?? 'Document'}</span>
            <span className="block text-xs text-muted-foreground">Issued as {editing?.number}. Type, series and issue date stay as issued; everything else can change until myDATA returns a MARK.</span>
          </p>
        ) : (
        <div className="flex flex-wrap items-center gap-2">
          {(() => {
            const chips = ((buyerIsConsumer
              ? [['11.1', 'Receipt'], ['11.2', 'Service Receipt'], ['9.3', 'Delivery Note']]
              : [['1.1', 'Sales Invoice'], ['2.1', 'Service Invoice'], ['11.1', 'Receipt'], ['9.3', 'Delivery Note']]) as ReadonlyArray<readonly [string, string]>)
              .filter(([code]) => docTypes.some((t) => t.code === code));
            // A chip is a document FAMILY: it stays lit while a more specific type of
            // its family (1.2, 2.3, …) is picked from the dropdown beside it.
            const activeChip = (chips.find(([c]) => c === documentType) ?? chips.find(([c]) => c.split('.')[0] === documentType.split('.')[0]))?.[0];
            return (
              <HubSegmented
                aria-label="Document Type"
                options={chips.map(([value, label]) => ({ value, label }))}
                value={activeChip ?? ''}
                onChange={(chip) => {
                  const code = chip === '1.1' || chip === '2.1'
                    ? mydataSalesDocumentType({ isCompany: true }, chip === '2.1' ? 'services' : 'goods', saleRegime) : chip;
                  setDocTypePinned(false); setDocumentType(code); applyDocDefault(code);
                }}
              />
            );
          })()}
          {(() => {
            // Restrict the long tail to receipts + movement docs for consumers, and list
            // the family of the selected chip first so Sales/Service show their own types.
            const family = documentType.split('.')[0];
            const tail = docTypes
              .filter((t) => !buyerIsConsumer || t.code.startsWith('11') || t.code.startsWith('9'))
              .filter((t) => t.code === documentType || docTypeFitsBuyer(t.code, exemptionBuyerOf({}).place));
            const groups = groupDocTypes(tail).sort((a, b) => Number(b.family === family) - Number(a.family === family));
            const isChipCode = COMMON_DOC_CODES.includes(documentType) || (buyerIsConsumer && documentType === '11.2');
            return (
              <Select value={isChipCode ? '' : documentType} onValueChange={(v) => { setDocTypePinned(true); setDocumentType(v); applyDocDefault(v); }}>
                <SelectTrigger aria-label="More Document Types" className="h-8 w-auto max-w-full gap-1 px-3 text-xs font-medium"><SelectValue placeholder="More types…" /></SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <React.Fragment key={g.family}>
                      <div className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground">{g.label}</div>
                      {g.items.map((t) => <SelectItem key={t.code} value={t.code}>{t.code} — {t.description}{saleRegime !== 'domestic' && (t.code === '1.1' || t.code === '2.1') ? ' (only if supplied in Greece)' : ''}</SelectItem>)}
                    </React.Fragment>
                  ))}
                </SelectContent>
              </Select>
            );
          })()}
          <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground tabular-nums">
            {nextNumber ? `Next number: ${mydataDocNumber(nextNumber.series, nextNumber.number) ?? ''}` : 'New series, starts at 1'}
          </span>
        </div>
        )}
        {offType && !identityLocked && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>This document is {offType.code} ({offType.description}), which is turned off in your settings.</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void turnOnType()}><Check className="mr-1 h-3.5 w-3.5" /> Turn on {offType.code}</Button>
          </div>
        )}
        {docTypes.length === 0 && (
          <p className="text-xs text-primary">
            <NoneYet>No document types are available. Enable a type in</NoneYet> <Link to="/finance?tab=settings&section=documents" className="underline underline-offset-2">Settings → Documents → Document Types &amp; Series</Link>, and switch its numbering series back on if it was turned off.
          </p>
        )}
        {buyerIsConsumer && (
          <p className="text-xs text-primary">
            Private individual (no VAT) — issued as a retail receipt. Invoices require a business VAT number.
          </p>
        )}
        {/* WHY this code, not just which. The type is transmitted to AADE and cannot be
            changed afterwards without a credit note, so the reasoning belongs on screen
            rather than in a rule nobody can see. Shown only while the proposal stands: once
            the operator picks something outside the four codes it owns, this is no longer
            an explanation of what is selected. */}
        {documentType === proposedDocType && (
          <p className="text-xs text-muted-foreground">
            {mydataSalesDocumentReason(
              buyerIsConsumer ? { isCompany: false } : { isCompany: true },
              supplyKind,
            )}
          </p>
        )}
        {saleRegime !== 'domestic' && (
          <p className="text-xs text-primary">
            {saleRegime === 'intra_community'
              ? `The buyer is in ${customerAddr?.country_code}, so this is a ${supplyKind === 'services' ? '2.2' : '1.2'} at 0% VAT. Their VAT number must be validated in VIES.${supplyKind === 'services' ? '' : ' Goods collected in Greece are a domestic sale: pick 1.1.'}`
              : `The buyer is outside the EU (${customerAddr?.country_code}), so this is a ${supplyKind === 'services' ? '2.3' : '1.3'} at 0% VAT.`}
            {zeroRated
              ? ' The lines are set to 0% with the usual reason; you can change both.'
              : saleRegime === 'intra_community' ? ' The buyer has no VAT number on file, so the lines stay at the domestic rate.' : ''}
          </p>
        )}
        {seriesOptions.length > 1 && !identityLocked && (
          <Select value={chosenSeriesId} onValueChange={setChosenSeriesId}>
            <SelectTrigger aria-label="Numbering Series" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Automatic</SelectItem>
              {seriesOptions.map((o) => <SelectItem key={o.id} value={o.id}>Series {o.series} · next {o.next_number}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormField label="Date Issued" htmlFor="ni-issue-date">
        <Input id="ni-issue-date" type="date" className="h-9" value={issueDate} disabled={identityLocked} onChange={(e) => setIssueDate(e.target.value)} />
      </FormField>
      <FormField label="Related Document" htmlFor="ni-related" optional className="sm:col-span-2">
        <Input id="ni-related" className="h-9" value={relatedDocument} onChange={(e) => setRelatedDocument(e.target.value)} placeholder="Invoice no. or MARK" />
      </FormField>
      {/* Document language selector deferred until translations launch — invoices are English-only for now. */}
      {kadOptions.length > 1 && (
        <FormField label="Activity (KAD) Printed on the Document" htmlFor="ni-kad" className="col-span-full">
          <Select value={activityCode || kadOptions.find((k) => k.primary)?.code || ''} onValueChange={setActivityCode}>
            <SelectTrigger id="ni-kad" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>{kadOptions.map((k) => <SelectItem key={k.code} value={k.code}>{k.code} — {k.description_en || k.description}{k.primary ? ' (default)' : ''}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
      )}
      {branches.length > 1 && (
        <FormField label="Establishment" htmlFor="ni-branch" className="col-span-full">
          <Select value={branchCode} onValueChange={setBranchCode} disabled={identityLocked}>
            <SelectTrigger id="ni-branch" className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={String(b.branch_code)}>#{b.branch_code} {b.name}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
      )}
    </FormGrid>
    </FormSection>

    <FormSection title="Terms" className="border-t border-hairline pt-4">
    <FormGrid cols={3}>
      <FormField label="Payment" htmlFor="ni-pay-mode">
        <Select value={paidUpfront ? 'upfront' : 'terms'} onValueChange={(v) => togglePaidUpfront(v === 'upfront')}>
          <SelectTrigger id="ni-pay-mode" className="h-9"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="terms">Payment Terms</SelectItem><SelectItem value="upfront">Pay Upfront</SelectItem></SelectContent>
        </Select>
      </FormField>
      {paidUpfront ? (
        <FormField label="Pay Upfront Discount (%)" htmlFor="ni-cash-pct" optional className="sm:col-span-2"
          hint={<>Taken off every line. The usual rate is set in <Link to="/finance?tab=settings&section=pricing&rule=cash_payment" target="_blank" className="text-primary underline underline-offset-2">Settings → Pricing</Link>.</>}>
          <Input id="ni-cash-pct" className="h-9" inputMode="decimal" value={cashPctText} onChange={(e) => setCashPctText(e.target.value)} placeholder="0" />
        </FormField>
      ) : (<>
        <FormField label="Payment Terms (Days)" htmlFor="ni-terms">
          <Input id="ni-terms" type="number" min="0" className="h-9" value={paymentTermsDays} onChange={(e) => setPaymentTermsDays(e.target.value)} />
        </FormField>
        <FormField label="Due Date" htmlFor="ni-due-date">
          <Input
            id="ni-due-date" type="date" className="h-9" min={issueDate} value={dueDatePreview}
            onChange={(e) => {
              const days = calendarDaysBetween(issueDate, e.target.value);
              if (days !== null && days >= 0) setPaymentTermsDays(String(days));
            }}
          />
        </FormField>
      </>)}
      <FormField label="Currency" htmlFor="ni-currency">
        <Select value={currency} onValueChange={setCurrency}>
          <SelectTrigger id="ni-currency" className="h-9"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="EUR">EUR (€)</SelectItem><SelectItem value="USD">USD ($)</SelectItem><SelectItem value="GBP">GBP (£)</SelectItem></SelectContent>
        </Select>
      </FormField>
      <FormField label="Default VAT %" htmlFor="ni-vat-rate">
        <Input id="ni-vat-rate" type="text" inputMode="decimal" className="h-9" value={vatRate} onChange={(e) => setVatRate(e.target.value)} />
      </FormField>
      <FormField label="Category" htmlFor="ni-category" optional>
        <Select value={categoryId || 'none'} onValueChange={(v) => setCategoryId(v === 'none' ? '' : v)}>
          <SelectTrigger id="ni-category" className="h-9"><SelectValue placeholder="None" /></SelectTrigger>
          <SelectContent><SelectItem value="none">None</SelectItem>{categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
        </Select>
      </FormField>
    </FormGrid>
    </FormSection>

    {/* Shipping — combined invoice + delivery note (document-level, kept high near the doc type) */}
    {(!serviceDoc || hasShipping) && <FormSection title="Shipping" className="border-t border-hairline pt-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium">Invoice with shipping</div>
          <p className="text-xs text-muted-foreground">The invoice is also the delivery note (Τιμολόγιο – Δελτίο Αποστολής) and is filed with myDATA as one.</p>
        </div>
        <Switch aria-label="Invoice with shipping" checked={hasShipping} onCheckedChange={toggleShipping} />
      </div>
      {hasShipping && (
        <FormGrid cols={4}>
          <FormField
            label="Loading Place"
            htmlFor="ni-ship-from-street"
            className="sm:col-span-2"
            hint={<button type="button" className="inline-flex items-center gap-1 text-xs text-primary hover:underline" onClick={useHqAddress}><MapPin className="h-3 w-3" /> Use HQ details</button>}
          >
            <ShipAddressFields idPrefix="ni-ship-from" value={fromAddr} onChange={setFromAddr} />
          </FormField>
          <FormField
            label="Delivery Place"
            htmlFor="ni-ship-to-street"
            className="sm:col-span-2"
            hint={<button type="button" className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-40" disabled={!customerAddr} onClick={useCustomerDelivery}><MapPin className="h-3 w-3" /> Customer delivery address</button>}
          >
            <ShipAddressFields idPrefix="ni-ship-to" value={toAddr} onChange={setToAddr} />
          </FormField>
          <FormField label="Date" htmlFor="ni-transport-date"><Input id="ni-transport-date" type="date" className="h-8 text-xs" value={transportDate} onChange={(e) => setTransportDate(e.target.value)} /></FormField>
          <FormField label="Time" htmlFor="ni-transport-time"><Input id="ni-transport-time" type="time" className="h-8 text-xs" value={transportTime} onChange={(e) => setTransportTime(e.target.value)} /></FormField>
          <FormField label="Vehicle" htmlFor="ni-vehicle"><Input id="ni-vehicle" className="h-8 text-xs" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="ABC-1234" /></FormField>
          <FormField label="Responsible" htmlFor="ni-responsible"><Input id="ni-responsible" className="h-8 text-xs" value={responsible} onChange={(e) => setResponsible(e.target.value)} /></FormField>
          <FormField label="Purpose" htmlFor="ni-move-purpose" className="sm:col-span-2 md:col-span-4">
            <Select value={movePurpose} onValueChange={setMovePurpose}>
              <SelectTrigger id="ni-move-purpose" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{SELECTABLE_MOVE_PURPOSES.map((p) => <SelectItem key={p.code} value={String(p.code)}>{p.code} — {p.en}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
        </FormGrid>
      )}
    </FormSection>}
      </TabsContent>
  );
};
