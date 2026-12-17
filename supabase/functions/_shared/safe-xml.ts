import { XMLParser, type X2jOptions } from 'https://esm.sh/fast-xml-parser@5.12.1';

export class XmlDtdRefused extends Error {
  constructor() {
    super('DOCTYPE and ENTITY declarations are not accepted. Custom entities are a denial-of-service and external-entity vector; data feeds do not need them.');
    this.name = 'XmlDtdRefused';
  }
}

const DTD_RE = /<!\s*(DOCTYPE|ENTITY)/i;

export function assertNoDtd(xml: string): void {
  if (DTD_RE.test(xml)) throw new XmlDtdRefused();
}

// deno-lint-ignore no-explicit-any
export function createSafeXmlParser(options: Partial<X2jOptions>): { parse(xml: string): any } {
  const parser = new XMLParser(options);
  return {
    parse(xml: string) {
      assertNoDtd(xml);
      return parser.parse(xml);
    },
  };
}
