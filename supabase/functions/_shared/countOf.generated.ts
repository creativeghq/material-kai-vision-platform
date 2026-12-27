// GENERATED MIRROR of src/utils/countOf.ts — do not edit here.
// Regenerate: npm run vocab:mirror (part of gen:all). Freshness is enforced by
// tests/unit/vocabularyMirrors.test.ts, which fails the build on any drift.

export const countOf = (n: number | null | undefined, one: string, many = `${one}s`): string =>
  `${(n ?? 0).toLocaleString('en-US')} ${n === 1 ? one : many}`;
