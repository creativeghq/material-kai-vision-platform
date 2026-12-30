import React from 'react';

import { PriceSourceModulePage } from '@/components/shared/PriceSourceModulePage';

const GreekMarketplacesPage: React.FC = () => (
  <PriceSourceModulePage
    slug="greek-marketplaces"
    title="Greek Marketplaces"
    subtitle="Always-on discovery sources for price monitoring on Greek-market products"
    howItWorks={<>
      When enabled, this module runs Skroutz + Bestprice + Shopflix in parallel with Perplexity and
      DataForSEO on every price discovery refresh — only for products with{' '}
      <code>country_code = "GR"</code>. Their hits override Perplexity/DataForSEO rows for the same
      retailer domain.
    </>}
    testDescription={<>
      Run a one-off query against all three sources. Does not write to <code>tracked_queries</code> or{' '}
      <code>tracked_query_price_history</code>. Credits debit normally.
    </>}
    queryPlaceholder="e.g. Maidtec 7012MT cooker hood"
    countries={['GR']}
    limit={15}
  />
);

export default GreekMarketplacesPage;
