/**
 * Regenerate the Deno-side mirrors of dependency-free VOCABULARY modules — the closed value-sets
 * that both runtimes have to agree on.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** [source, target] pairs, repo-relative. One line per vocabulary. */
export const VOCABULARIES = [
  ['src/modules/myaade/basicRec.ts', 'supabase/functions/_shared/aade/basicRec.generated.ts'],
  ['src/config/imageGenerationCredits.ts', 'supabase/functions/_shared/imageGenerationCredits.generated.ts'],
  ['src/lib/euVatFormat.ts', 'supabase/functions/_shared/euVatFormat.generated.ts'],
  ['src/config/insightTopics.ts', 'supabase/functions/_shared/insightTopics.generated.ts'],
  ['src/auth/roleCapabilities.ts', 'supabase/functions/_shared/roleCapabilities.generated.ts'],
  ['src/utils/countOf.ts', 'supabase/functions/_shared/countOf.generated.ts'],
  ['src/utils/quickFillText.ts', 'supabase/functions/_shared/quickFillText.generated.ts'],
  ['src/config/customFieldVocabulary.ts', 'supabase/functions/_shared/customFieldVocabulary.generated.ts'],
  ['src/config/customFieldConditions.ts', 'supabase/functions/_shared/customFieldConditions.generated.ts'],
  ['src/modules/crm/leadVocabulary.ts', 'supabase/functions/_shared/crm/leadVocabulary.generated.ts'],
  ['src/lib/installation/guideSchema.ts', 'supabase/functions/_shared/installationGuideSchema.generated.ts'],
  ['src/lib/scene/sceneReadSchema.ts', 'supabase/functions/_shared/sceneReadSchema.generated.ts'],
  ['src/lib/scene/roomLayout.ts', 'supabase/functions/_shared/sceneRoomLayout.generated.ts'],
  ['src/lib/scene/furnishCheck.ts', 'supabase/functions/_shared/sceneFurnishCheck.generated.ts'],
  ['src/lib/scene/levels.ts', 'supabase/functions/_shared/sceneLevels.generated.ts'],
  ['src/lib/scene/envelope.ts', 'supabase/functions/_shared/sceneEnvelope.generated.ts'],
  ['src/lib/scene/kitchenComposition.ts', 'supabase/functions/_shared/kitchenComposition.generated.ts'],
  ['src/lib/scene/cabinetPanels.ts', 'supabase/functions/_shared/cabinetPanels.generated.ts'],
  ['src/config/brandProfileFields.ts', 'supabase/functions/_shared/brandProfileFields.generated.ts'],
  ['src/modules/presentation-catalogs/sourcePrices.ts', 'supabase/functions/_shared/catalogSourcePrices.generated.ts'],
  ['src/config/videoPostRules.ts', 'supabase/functions/_shared/videoPostRules.generated.ts'],
  ['src/config/writingVocabulary.ts', 'supabase/functions/_shared/writingVocabulary.generated.ts'],
  ['src/config/b2bCompanyTypes.ts', 'supabase/functions/_shared/b2bCompanyTypes.generated.ts'],
  ['src/config/roomStyles.ts', 'supabase/functions/_shared/roomStyles.generated.ts'],
  ['src/config/sceneClientLook.ts', 'supabase/functions/_shared/sceneClientLook.generated.ts'],
  ['src/config/cabinetHardware.ts', 'supabase/functions/_shared/cabinetHardware.generated.ts'],
  ['src/config/flowEdgeFunctions.ts', 'supabase/functions/_shared/flowEdgeFunctions.generated.ts'],
  ['src/config/catalogueCsvImport.ts', 'supabase/functions/_shared/catalogueCsvImport.generated.ts'],
  ['src/utils/csv.ts', 'supabase/functions/_shared/csv.generated.ts'],
  ['src/modules/finance/taxObligations.ts', 'supabase/functions/_shared/finance/taxObligations.generated.ts'],
  ['src/modules/email/emailProviders.ts', 'supabase/functions/_shared/emailProviders.generated.ts'],
  ['src/modules/messaging/whatsappForms.ts', 'supabase/functions/_shared/whatsappForms.generated.ts'],
  ['src/services/seo/queryIntent.ts', 'supabase/functions/_shared/seo/queryIntent.generated.ts'],
  ['src/services/seo/articleQuality.ts', 'supabase/functions/_shared/seo/articleQuality.generated.ts'],
  ['src/services/seo/pageReviewVocabulary.ts', 'supabase/functions/_shared/seo/pageReviewVocabulary.generated.ts'],
  ['src/modules/travel/travelVocabulary.ts', 'supabase/functions/_shared/travel/travelVocabulary.generated.ts'],
  ['src/modules/social-research/socialResearchVocabulary.ts', 'supabase/functions/_shared/social-research/vocabulary.generated.ts'],
  ['src/modules/google-ads/campaignSpec.ts', 'supabase/functions/_shared/google-ads/campaignSpec.generated.ts'],
  ['src/modules/google-ads/audit.ts', 'supabase/functions/_shared/google-ads/audit.generated.ts'],
  ['src/modules/creative-studio/adDraft.ts', 'supabase/functions/_shared/creative-studio/adDraft.generated.ts'],
  ['src/modules/creative-studio/creativeVocabulary.ts', 'supabase/functions/_shared/creative-studio/creativeVocabulary.generated.ts'],
  ['src/modules/creative-studio/videoScene.ts', 'supabase/functions/_shared/creative-studio/videoScene.generated.ts'],
  ['src/modules/creative-studio/videoCoach.ts', 'supabase/functions/_shared/creative-studio/videoCoach.generated.ts'],
  ['src/modules/creative-studio/privatePhotos.ts', 'supabase/functions/_shared/creative-studio/privatePhotos.generated.ts'],
  ['src/modules/creative-studio/videoModel.ts', 'supabase/functions/_shared/creative-studio/videoModel.generated.ts'],
  ['src/lib/scene/gltfMetalness.ts', 'supabase/functions/_shared/creative-studio/gltfMetalness.generated.ts'],
  ['src/services/seo/collectorSchedules.ts', 'supabase/functions/_shared/seo/collectorSchedules.generated.ts'],
  ['src/services/seo/citableSources.ts', 'supabase/functions/_shared/seo/citableSources.generated.ts'],
  ['src/components/core/Profile/seo/onPageChecks.ts', 'supabase/functions/_shared/seo/onPageChecks.generated.ts'],
  [
    'src/lib/vatCountries.ts',
    'supabase/functions/_shared/vatCountries.generated.ts',
  ],
  [
    'src/modules/crm/supplyRelationship.ts',
    'supabase/functions/_shared/crm/supplyRelationship.generated.ts',
  ],
  [
    'src/utils/emailMarkup.ts',
    'supabase/functions/_shared/emailMarkup.generated.ts',
  ],
  [
    'src/utils/emailSignature.ts',
    'supabase/functions/_shared/emailSignature.generated.ts',
  ],
  [
    'src/pages/Inbox/outreachLimits.ts',
    'supabase/functions/_shared/outreachLimits.generated.ts',
  ],
  [
    'src/modules/finance/invoice-templates/templateRegistry.ts',
    'supabase/functions/_shared/finance/invoiceTemplates.generated.ts',
  ],
  [
    // The citability dimensions. The scorer measures them in Deno and the AI Citations panel
    // names them in React; a second copy is a panel labelling something nothing measured.
    'src/components/core/Profile/seo/citabilityDimensions.ts',
    'supabase/functions/_shared/seo/citabilityDimensions.generated.ts',
  ],
  [
    // #447 — the laying patterns of the surface visualizer. The browser renders them and the
    // agent's tool offers them as an enum; one list, or the tool offers a pattern nothing draws.
    'src/lib/surfaceRenderer/patternVocabulary.ts',
    'supabase/functions/_shared/surfacePatterns.generated.ts',
  ],
  [
    // #447 — the product spec fields the format and pack parsers read. The embed bundles the
    // app's own parsers, so the edge projects a product down to THESE keys and the one parser
    // runs on both sides; deriving the answer server-side instead would be a second copy.
    'src/lib/surfaceRenderer/productSpecKeys.ts',
    'supabase/functions/_shared/productSpecKeys.generated.ts',
  ],
  [
    // The public catalog URL. Nine sites built `/c/${slug}` by hand across both runtimes, so
    // making it workspace-scoped would otherwise have meant nine independent edits that agree.
    'src/config/catalogPublicUrl.ts',
    'supabase/functions/_shared/catalogPublicUrl.generated.ts',
  ],
  [
    // Which networks can be connected, and which need a second step after OAuth. The edge
    // refuses an unknown platform and the client draws the Connect buttons: two hand-kept
    // copies, and the one that had drifted made Google Business unreachable from the UI.
    'src/config/socialPlatforms.ts',
    'supabase/functions/_shared/socialPlatforms.generated.ts',
  ],
  [
    'src/services/flows/tenantVocabulary.ts',
    'supabase/functions/_shared/tools/tenantVocabulary.generated.ts',
  ],
  [
    // AADE VAT category ↔ rate. Lived inside financeService (unmirrorable), so the edge had no
    // category→rate lookup and every server-built line took the workspace default rate. A hire
    // from a public profile prices its lines server-side and needs the real one.
    'src/modules/finance/vatVocabulary.ts',
    'supabase/functions/_shared/vatVocabulary.generated.ts',
  ],
  [
    // #391 — eight HR value-sets that were written across ten files, two to six copies
    // each. The DB CHECK constraints are the enforcer; this source equals them exactly.
    'src/modules/hr/hrVocabulary.ts',
    'supabase/functions/_shared/hrVocabulary.generated.ts',
  ],
  [
    // #391 — `SheetType` was declared in SIX files with twelve values each, the largest
    // duplication in the sweep. `moodboard_sheet_type` is a Postgres enum.
    'src/services/moodboards/sheetVocabulary.ts',
    'supabase/functions/_shared/sheetVocabulary.generated.ts',
  ],
  [
    // #392 — how a sheet names an image it owns, plus the traversal that finds them. Not a
    // value-set but the same hazard: the client folds signed URLs back to refs on write and the
    // edge resolves them on read, so a walk that disagreed with itself would persist a URL that
    // stops working in an hour.
    'src/services/moodboards/sheetAssetRefs.ts',
    'supabase/functions/_shared/sheetAssetRefs.generated.ts',
  ],
  [
    // #391 — `ContractContext`, five copies. `contracts_context_check` is the enforcer.
    'src/services/contracts/contractVocabulary.ts',
    'supabase/functions/_shared/contractVocabulary.generated.ts',
  ],
  [
    // What kind of business document an inbox attachment is. The edge needs it for the
    // classifier's forced-tool enum; the client needs it for the tag and the "Add as expense"
    // decision. One list, or the tag offers a kind the classifier cannot return.
    'src/modules/messaging/inboxDocumentKinds.ts',
    'supabase/functions/_shared/inboxDocumentKinds.generated.ts',
  ],
  [
    'src/modules/messaging/mailRules.ts',
    'supabase/functions/_shared/mailRules.generated.ts',
  ],
  [
    'src/modules/messaging/mailCards.ts',
    'supabase/functions/_shared/mailCards.generated.ts',
  ],
  [
    'src/modules/messaging/inboxConversationIntents.ts',
    'supabase/functions/_shared/inboxConversationIntents.generated.ts',
  ],
  [
    // A catalog card in an Inbox message: product or service, the price basis, the button label,
    // and how many one message carries. The composer offers these; inbox-api validates the pick
    // against the same list and the edge renderers label the card's button from it.
    'src/modules/messaging/inboxCardKinds.ts',
    'supabase/functions/_shared/inboxCardKinds.generated.ts',
  ],
  [
    // The http(s) allowlist for an href/src assembled by hand — a different contract from
    // escapeHtml (invariant 11), needed wherever tenant-supplied URLs reach an email or a card.
    'src/utils/safeUrl.ts',
    'supabase/functions/_shared/safeUrl.generated.ts',
  ],
  [
    // How a golden-case run failed. `agent_eval_runs_failure_class_check` is the enforcer; the
    // scorer in agent-eval emits these and a future evals page labels them.
    'src/config/agentEvalVocabulary.ts',
    'supabase/functions/_shared/agentEvalVocabulary.generated.ts',
  ],
  [
    // The drawing register's value-sets. `scan-drawing-title-block` snaps what it reads off a
    // title block onto the same lists the register's pickers offer — a model answers
    // "FOR CONSTRUCTION" / "Construction Issue" / "Issued for Construction" for one status, and a
    // register storing all three cannot be filtered. `project_documents_kind_check` and
    // `project_document_revisions_purpose_check` are the enforcers for two of the three.
    'src/modules/projects/drawingVocabulary.ts',
    'supabase/functions/_shared/drawingVocabulary.generated.ts',
  ],
  [
    'src/modules/projects/projectKindVocabulary.ts',
    'supabase/functions/_shared/projectKindVocabulary.generated.ts',
  ],
  [
    // #532 takeoff kinds/sources/element types; the CHECKs on project_drawing_measurements enforce them.
    'src/modules/projects/takeoffVocabulary.ts',
    'supabase/functions/_shared/takeoffVocabulary.generated.ts',
  ],
  [
    // Printed schedule units snap to the same keys the bill's unit picker offers.
    'src/lib/units.ts',
    'supabase/functions/_shared/units.generated.ts',
  ],
  [
    // #391 — `property_type`, four copies in four different SHAPES (array, array, union,
    // Set). `properties_property_type_check` is the enforcer.
    'src/modules/real-estate/realEstateVocabulary.ts',
    'supabase/functions/_shared/realEstateVocabulary.generated.ts',
  ],
  [
    // #391 — asset `category`/`acquisition_type`: a union in the service, an `as const` in the tool.
    'src/services/assets/assetVocabulary.ts',
    'supabase/functions/_shared/assetVocabulary.generated.ts',
  ],
  [
    // #391 — `AgentRunStatus`, `LogLevel` and `AgentTriggerType`, declared on both sides
    // of the Vite/Deno boundary.
    'src/services/agents/agentVocabulary.ts',
    'supabase/functions/_shared/agents/agentVocabulary.generated.ts',
  ],
  [
    // #391 — page-watch change status (a union one side, a Set the other) and judge confidence.
    'src/services/pageWatch/pageWatchVocabulary.ts',
    'supabase/functions/_shared/pageWatchVocabulary.generated.ts',
  ],
  [
    // #391 — snag severity, shared with the SEO findings handler deliberately.
    'src/modules/projects/snagVocabulary.ts',
    'supabase/functions/_shared/snagVocabulary.generated.ts',
  ],
  [
    // AI Assessment (#397) — subject, dimension, severity, signal status, verdict, run status
    // and action state. Three consumers, not two: SQL derives them, the edge tool feeds them to
    // a `z.enum` so the model cannot invent a sixth verdict, and the client formats them. NOT
    // under `src/modules/projects/`: it covers projects, finance AND real estate, and a
    // vocabulary filed under one of its three subjects is an invitation to fork it.
    'src/services/assessment/assessmentVocabulary.ts',
    'supabase/functions/_shared/assessmentVocabulary.generated.ts',
  ],
  [
    // #391 — trip-expense card type.
    'src/modules/finance/tripExpenseVocabulary.ts',
    'supabase/functions/_shared/tripExpenseVocabulary.generated.ts',
  ],
  [
    'src/modules/finance/expenseFiling.ts',
    'supabase/functions/_shared/finance/expenseFiling.generated.ts',
  ],
  [
    'src/modules/finance/expenseCategoryVocabulary.ts',
    'supabase/functions/_shared/finance/expenseCategoryVocabulary.generated.ts',
  ],
  [
    // #391 — payment method (a union + two label maps) and the payment-provider slug
    // (a union, a display-order Record and four hand-written <SelectItem>s).
    'src/modules/finance/paymentVocabulary.ts',
    'supabase/functions/_shared/paymentVocabulary.generated.ts',
  ],
  [
    // #391 — `FiscalCapability`, the same six-line union in both runtimes.
    'src/services/fiscal/fiscalVocabulary.ts',
    'supabase/functions/_shared/fiscal/fiscalVocabulary.generated.ts',
  ],
  [
    // AADE types `TaricNo` as xs:string with length EXACTLY 10, so an 8-digit CN code is a
    // hard XMLSyntaxError that kills the whole document. The padding rule is the nomenclature's
    // own and already lived here; the connector needs it too.
    'src/lib/taric.ts',
    'supabase/functions/_shared/fiscal/taric.generated.ts',
  ],
  [
    // #391 — the tech-radar ring, written out three times across two files. NOT under
    // `_shared/tools/`: `check-edge-functions.mjs` globs that directory as entrypoints
    // ("every agent tool body"), so a vocabulary dropped there becomes a typecheck
    // target in its own right and quietly changes what that glob means.
    'src/services/techRadar/techRadarVocabulary.ts',
    'supabase/functions/_shared/techRadarVocabulary.generated.ts',
  ],
  [
    // #391 — generation-model probe status.
    'src/services/generation/probeVocabulary.ts',
    'supabase/functions/_shared/agents/probeVocabulary.generated.ts',
  ],
  [
    // #353 CRM-1 — the Greek→Latin search transliteration. Mirrored rather than re-typed for
    // the usual reason, and one that bites harder here: the SAME mapping already has to exist
    // in SQL (the searchable column is generated), so a hand-kept Deno copy would make it three.
    // `scripts/gen-crm-translit-sql.mjs` emits the SQL half from this same source.
    'src/services/crm/greekTransliteration.ts',
    'supabase/functions/_shared/crm/greekTransliteration.generated.ts',
  ],
  [
    // VAT registration code → ISO-3166. `EL` (Greece) and `UK` are the two that differ, and the
    // consumers that care sit on both sides of the runtime boundary: the CRM's Google Business
    // lookup resolves a search location on the edge before it spends, and the client builds a
    // maps query from the same column. DataForSEO defaults an unknown code to the US rather than
    // rejecting it, so the two copies drifting apart is a billed lookup on the wrong continent
    // reported as "no listing".
    'src/lib/countryCodes.ts',
    'supabase/functions/_shared/countryCodes.generated.ts',
  ],
  [
    // #353 CRM-4/CRM-7 — the VAT normaliser. Mirrored because the validation receipt is keyed
    // on it, written by `vies-validate` / `myaade-rgwspublic2` and read by `crm-api`.
    'src/services/crm/vatNormalize.ts',
    'supabase/functions/_shared/crm/vatNormalize.generated.ts',
  ],
  [
    // #391 — the trackable-document registry. This source PREDATES the mirror script and
    // its own header called out "four copies ... held in step by the registry guard, not
    // by care"; generating the edge copy removes one of the four outright.
    'src/services/documentDeliveryTypes.ts',
    'supabase/functions/_shared/documentDeliveryTypes.generated.ts',
  ],
  [
    // #395 — NOT a vocabulary: a DERIVATION, hand-copied. `calculator-tools.ts` carried a
    // second implementation of the heat-pump sizing model under a header reading "keep the
    // two in sync", which is the mechanism this script exists to replace. The constants
    // happened to still agree; nothing held them there.
    'src/lib/calculators/heatPumpSizing.ts',
    'supabase/functions/_shared/calculators/heatPumpSizing.generated.ts',
  ],
  ['src/lib/labs/heatPump.ts', 'supabase/functions/_shared/labs/heatPump.generated.ts'],
  ['src/lib/labs/tileRatings.ts', 'supabase/functions/_shared/labs/tileRatings.generated.ts'],
  ['src/lib/labs/labModels.ts', 'supabase/functions/_shared/labs/labModels.generated.ts'],
  ['src/lib/labs/labSpec.ts', 'supabase/functions/_shared/labs/labSpec.generated.ts'],
  [
    // What counts as a LINK in a message body. The bubble renders the segments and inbox-api
    // checks the URL you asked to preview is one the thread actually contains — two readers of
    // one string, so a second copy is a bubble offering a card for a fragment the other half
    // does not consider a link.
    'src/utils/messageLinks.ts',
    'supabase/functions/_shared/messageLinks.generated.ts',
  ],
  [
    // The inbox avatar cast: the 24 rendered characters, which half of the cast each belongs
    // to, and the name→gender reading that narrows the pool. THREE consumers, not two —
    // `messaging-api` builds the generation prompts from `look`, `inbox-api` derives each
    // participant's slot, and the client renders it. The roster already existed twice (the
    // generator's prompt list and the client's `CAST_SIZE`), which is how the picker could go on
    // handing a slot to men after the generator re-rendered it as a woman.
    'src/utils/characterAvatar.ts',
    'supabase/functions/_shared/characterAvatar.generated.ts',
  ],
  [
    // How an article names its FAQ and closing sections, in the language it is written in.
    // Both runtimes have to agree or the fix that made those headings Greek breaks the reader:
    // the viewer decides whether to render the FAQ accordion, and `analyze` decides whether the
    // article HAS an FAQ at all. Three copies before this — a regex in the viewer, a pattern list
    // in faq-insert, and a `content.includes('frequently asked')` in analyze.
    'src/services/seo/articleSections.ts',
    'supabase/functions/_shared/seo/articleSections.generated.ts',
  ],
  [
    // #395 — the same, and this pair had ALREADY diverged: the tool's copy hardcoded the
    // calorific values and efficiencies the canonical version accepts as overrides, so the
    // web page could be told "our oil is 10.2 kWh/L" and the agent could not.
    'src/lib/calculators/heatingCostComparison.ts',
    'supabase/functions/_shared/calculators/heatingCostComparison.generated.ts',
  ],
  [
    'src/lib/calculators/interiorDesignCost.ts',
    'supabase/functions/_shared/calculators/interiorDesignCost.generated.ts',
  ],
  [
    'src/lib/calculators/tileQuantity.ts',
    'supabase/functions/_shared/calculators/tileQuantity.generated.ts',
  ],
  [
    // The IBAN normaliser + mod-97 check. NOT a value-set, and mirrored for the reason the
    // escapeHtml twins exist: this rule already lives twice (here and `public.iban_is_valid`,
    // which backs the CHECK on `crm_bank_accounts`), and the document readers now need it in
    // Deno too. A hand-written third copy is how the first two would start disagreeing about
    // which IBAN is a typo — on a payment destination.
    'src/utils/iban.ts',
    'supabase/functions/_shared/iban.generated.ts',
  ],
  [
    'src/config/bankVocabulary.ts',
    'supabase/functions/_shared/bankVocabulary.generated.ts',
  ],
  [
    'src/config/einvoiceReadOutcomes.ts',
    'supabase/functions/_shared/einvoiceReadOutcomes.generated.ts',
  ],
  [
    // Which of our own edge endpoints an agent may call unattended. The edge tool enforces it and
    // the admin surface explains it, so both runtimes read one list — a second copy would drift
    // into the agent being stopped for something the UI says is free, or worse, the reverse.
    'src/config/platformApiAccess.ts',
    'supabase/functions/_shared/platformApiAccess.generated.ts',
  ],
  [
    // Which derived reads the generic reader may serve. Cost and margin are withheld from a
    // client by column grant, so a reader that served them to any member would walk around it.
    'src/config/platformRpcAccess.ts',
    'supabase/functions/_shared/platformRpcAccess.generated.ts',
  ],
  [
    // What one agent turn may carry. The numbers lived as `const`s inside agent-chat's request
    // handler, so the only party that knew them was the one refusing: the composer appended
    // attachments with no ceiling at all, and 19 PDFs were read, uploaded and then answered with
    // a raw `413 - {"error":"Too many documents attached: 19 (max 6 per turn)."}`. Mirrored, not
    // re-typed, because the composer must clamp on the SAME predicate the edge enforces on.
    'src/config/agentAttachmentLimits.ts',
    'supabase/functions/_shared/agentAttachmentLimits.generated.ts',
  ],
  [
    // Rewriting a storage URL to ask imgproxy for a smaller rendition. The edge had no copy, so
    // agent-chat handed the provider a full-resolution original to fetch, and it timed out.
    'src/utils/imageUrl.ts',
    'supabase/functions/_shared/imageUrl.generated.ts',
  ],
  [
    // Folding an attribute key to the spelling the internal-field denylist is written in; the
    // pattern is case-insensitive in all three engines, so it cannot express a camel boundary.
    'src/utils/fieldKeyNormalize.ts',
    'supabase/functions/_shared/fieldKeyNormalize.generated.ts',
  ],
  [
    // What we ask GA4 for beyond the daily totals. The edge builds the reports, the panels render
    // them, and `ga_breakdown_dimension_check` is the enforcer — three readers, one list.
    'src/components/core/Profile/seo/gaVocabulary.ts',
    'supabase/functions/_shared/gaVocabulary.generated.ts',
  ],
  [
    // #386 — channel platform, sync outcome and the buyer's document request. The webhook handler
    // refuses an unknown platform, the settings UI offers them, and all three are DB CHECKs.
    'src/modules/commerce/commerceVocabulary.ts',
    'supabase/functions/_shared/commerceVocabulary.generated.ts',
  ],
  [
    'src/modules/stock/carrierVocabulary.ts',
    'supabase/functions/_shared/carrierVocabulary.generated.ts',
  ],
  [
    'src/modules/finance/storefrontCart.ts',
    'supabase/functions/_shared/finance/storefrontCart.generated.ts',
  ],
  [
    'src/modules/finance/documentNumber.ts',
    'supabase/functions/_shared/finance/documentNumber.generated.ts',
  ],
];

const banner = (source) => [
  `// GENERATED MIRROR of ${source} — do not edit here.`,
  '// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by',
  '// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.',
  '',
  '',
].join('\n');

export function expectedMirror(source) {
  return banner(source) + readFileSync(join(root, source), 'utf8');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [source, target] of VOCABULARIES) {
    writeFileSync(join(root, target), expectedMirror(source), 'utf8');
    console.log(`Wrote ${target} from ${source}.`);
  }
}
