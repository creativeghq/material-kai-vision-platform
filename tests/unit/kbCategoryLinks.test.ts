/** A KB doc linked to a material category reaches every product of it, on every product reader. */
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { blankedSource } from '../helpers/sourceIndex';
import { productDetailSource } from '../helpers/productDetailSource';

const ROOT = join(__dirname, '..', '..');
const MIVAA_KB = join(ROOT, 'mivaa-pdf-extractor/app/api/knowledge_base.py');

describe('product knowledge readers include category-linked docs', () => {
  it('the product modal reads the merged set from get_product_kb_docs, not the attachments table alone', () => {
    const src = productDetailSource((p) => blankedSource(join(ROOT, p)));
    expect(src).toContain("rpc('get_product_kb_docs'");
    expect(src).not.toMatch(/from\(\s*'kb_doc_attachments'\s*\)/);
  });

  it('a source-PDF download is offered only for a doc attached to the product itself', () => {
    const src = productDetailSource((p) => blankedSource(join(ROOT, p)));
    expect(src).toMatch(/link_source === 'product' && \(doc\.metadata as any\)\?\.source_document_id/);
  });

  it('the MIVAA product-documents endpoint reads category links too', () => {
    const src = blankedSource(MIVAA_KB);
    const fn = src.slice(src.indexOf('async def get_product_documents'));
    const body = fn.slice(0, fn.indexOf('\nclass '));
    expect(body).toContain('"kb_doc_attachments"');
    expect(body).toContain('"kb_doc_category_links"');
  });
});
