import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('"Edit invoice" in the list menu asks the server first, and the page opens the form for it', () => {
  const menu = readFileSync('src/modules/finance/components/InvoiceActionsMenu.tsx', 'utf8');
  expect(menu).toMatch(/verdict\?\.editable\) \{ go\('\?action=edit'\)/);
  expect(menu).toMatch(/void openEdit\(\)[^\n]*Edit Invoice/);
  expect(readFileSync('src/pages/Admin/InvoiceDetailPage.tsx', 'utf8')).toMatch(/action === 'edit' && editVerdict\?\.editable\) setEditOpen\(true\)/);
});
