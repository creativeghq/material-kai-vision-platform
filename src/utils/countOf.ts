export const countOf = (n: number | null | undefined, one: string, many = `${one}s`): string =>
  `${(n ?? 0).toLocaleString('en-US')} ${n === 1 ? one : many}`;
