import React from 'react';

import { PriceSourceModulePage } from '@/components/shared/PriceSourceModulePage';

const IdealoPage: React.FC = () => (
  <PriceSourceModulePage
    slug="idealo"
    title="Idealo (DACH + IT)"
    subtitle="Idealo price-comparison as a discovery source for non-Greek markets"
    howItWorks={<>
      When enabled, this module runs in parallel with Perplexity, DataForSEO, and the
      Greek marketplaces on every price discovery refresh — only for products whose
      <code className="mx-1">country_code</code> maps to a supported Idealo locale
      (DE / AT / IT / UK / ES / FR). Hits override Perplexity / DataForSEO rows for
      the same retailer domain.
    </>}
    testDescription={<>
      Run a one-off query against the chosen locale. Does not write to{' '}
      <code>tracked_queries</code> or <code>tracked_query_price_history</code>. Firecrawl credits debit normally.
    </>}
    queryPlaceholder="e.g. Hansgrohe Talis E"
    countries={['DE', 'AT', 'IT', 'UK', 'ES', 'FR']}
    limit={5}
  />
);

export default IdealoPage;
