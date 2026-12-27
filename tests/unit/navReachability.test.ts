/**
 * "No inert UI" for navigation: a capability-gated nav entry that NO persona can see is dead
 * weight — it ships, it looks wired, and nobody can reach it.
 *
 * This is not hypothetical. The `sales` entry (`requireCapability: 'sales.portal'`) was
 * unreachable for everyone: only the `sales`/`sales_manager` personas hold `sales.portal`, and the
 * scoped-role branch in `filterNavItems` returned `dashboard | quotes` for exactly those personas,
 * excluding `sales` itself. Reps reached /sales only via the Index redirect.
 */
import { describe, it, expect } from 'vitest';
import { SIDEBAR_NAV_ITEMS, filterNavItems, type NavGateContext } from '@/config/nav-items';
import { PERSONA_CAPABILITIES, personaCan, type Persona } from '@/auth/capabilities';
import { CAPABILITIES, OPERATOR_ONLY_CAPABILITIES } from '@/auth/roleCapabilities';

const PERSONAS = Object.keys(PERSONA_CAPABILITIES) as Persona[];

/** Mirrors how usePermissions derives the nav flags from the resolved persona. */
function ctxFor(persona: Persona, opts: { isSupplierWorkspace?: boolean } = {}): NavGateContext {
  return {
    isSupplierWorkspace: opts.isSupplierWorkspace ?? false,
    isAdmin: persona === 'operator',
    isPlatformOperator: persona === 'operator',
    isAccountant: persona === 'accountant',
    isSalesRep: persona === 'sales' || persona === 'sales_manager',
    isRealEstateAgent: persona === 'realestate_agent',
    isGuest: persona === 'guest',
    // Entitlement is a per-workspace purchase, not a permission — assume everything is bought so
    // this test only measures the CAPABILITY gates.
    isModuleAvailable: () => true,
    can: (c) => personaCan(persona, c),
  };
}

/**
 * Every persona. There used to be two extra factory-flagged contexts here for the
 * `requireRole: 'factory'` entries; that role resolved from `user_profiles.factory_verified`, which
 * no account has ever held, so the only tile it gated rendered for nobody and both it and the flag
 * went with #350. `NavRoleRequirement` is now just 'admin'.
 */
const ALL_CONTEXTS: NavGateContext[] = [
  ...PERSONAS.map((p) => ctxFor(p)),
  // Supplier-workspace variants, for `requireSupplierWorkspace` entries. Note the contrast with the
  // `isFactory` contexts described above, which were deleted: that flag lived on `user_profiles`,
  // had never been set on any account, and had no working path to ever be set — the registration
  // flow behind it was abandoned. `workspaces.can_supply_products` is set on a live workspace today
  // and the supplier-claim flow that grants it runs end to end (Profile → Business files the claim,
  // /admin/supplier-claims approves it). A zero-holder flag is dead UI; this one is not.
  ctxFor('dealer', { isSupplierWorkspace: true }),
  ctxFor('operator', { isSupplierWorkspace: true }),
];

describe('sidebar nav reachability', () => {
  it('every nav item is visible to at least one persona', () => {
    const reachable = new Set(
      ALL_CONTEXTS.flatMap((ctx) => filterNavItems(SIDEBAR_NAV_ITEMS, ctx).map((i) => i.id)),
    );
    const orphans = SIDEBAR_NAV_ITEMS.filter((i) => !reachable.has(i.id)).map((i) => i.id);
    expect(orphans, `nav entries no persona can reach: ${orphans.join(', ')}`).toEqual([]);
  });

  it('a persona holding a nav item’s capability can actually see that item', () => {
    // The failure this catches: a scoped-role branch (accountant / sales rep / estate agent) that
    // returns an allowlist NOT containing the very surface that persona exists to use.
    const broken: string[] = [];
    for (const item of SIDEBAR_NAV_ITEMS) {
      const cap = item.requireCapability;
      if (!cap) continue;
      const holders = PERSONAS.filter((p) => personaCan(p, cap));
      if (holders.length === 0) continue; // covered by the orphan test above
      const anyHolderSeesIt = holders.some((p) =>
        filterNavItems(SIDEBAR_NAV_ITEMS, ctxFor(p)).some((i) => i.id === item.id));
      if (!anyHolderSeesIt) broken.push(`${item.id} (${cap}: ${holders.join('/')})`);
    }
    expect(broken, `capability granted but the nav entry is still filtered out: ${broken.join(', ')}`)
      .toEqual([]);
  });

  it('the operator is blocked from no area', () => {
    expect(CAPABILITIES.filter((c) => !personaCan('operator', c))).toEqual([]);
    const seen = new Set(filterNavItems(SIDEBAR_NAV_ITEMS, ctxFor('operator', { isSupplierWorkspace: true })).map((i) => i.id));
    // `shared` is a guest's version of the app's own lists.
    expect(SIDEBAR_NAV_ITEMS.map((i) => i.id).filter((id) => !seen.has(id) && id !== 'shared')).toEqual([]);
  });

  it('nobody else holds an operator-only capability', () => {
    const leaks = PERSONAS.filter((p) => p !== 'operator' && OPERATOR_ONLY_CAPABILITIES.some((c) => personaCan(p, c)));
    expect(leaks).toEqual([]);
  });

  it('the Sales portal is reachable by both sales personas', () => {
    for (const persona of ['sales', 'sales_manager'] as const) {
      const ids = filterNavItems(SIDEBAR_NAV_ITEMS, ctxFor(persona)).map((i) => i.id);
      expect(ids, `${persona} cannot see the Sales entry`).toContain('sales');
    }
  });

  it('scoped personas stay scoped — the Sales portal is not leaked sideways', () => {
    for (const persona of ['accountant', 'employee', 'realestate_agent', 'guest'] as const) {
      const ids = filterNavItems(SIDEBAR_NAV_ITEMS, ctxFor(persona)).map((i) => i.id);
      expect(ids, `${persona} should not see the Sales entry`).not.toContain('sales');
    }
  });

  it('entitlement gates every moduleSlug entry — including the scoped-persona subsets (#212)', () => {
    // The regression this pins: the accountant / sales-rep / estate-agent early returns used to
    // BYPASS the entitlement gate, so Finance/Quotes/Real-Estate showed in workspaces that never
    // bought those modules. With nothing entitled, no moduleSlug entry may render for ANY persona.
    const nothingEntitled = (ctx: NavGateContext): NavGateContext =>
      ({ ...ctx, isModuleAvailable: () => false });
    for (const ctx of ALL_CONTEXTS) {
      const leaked = filterNavItems(SIDEBAR_NAV_ITEMS, nothingEntitled(ctx))
        .filter((i) => i.moduleSlug)
        .map((i) => i.id);
      expect(leaked, `module-gated entries visible without entitlement: ${leaked.join(', ')}`)
        .toEqual([]);
    }
  });
});
