import { useState } from 'react';
import { ShoppingBag } from 'lucide-react';

import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { priceScan } from '@/services/publicToolsService';
import { PublicScanPage } from './PublicScanPage';
import { PriceResultsCard } from './toolsShared';

export default function PriceScanPage() {
  const [productName, setProductName] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [country, setCountry] = useState('');

  return (
    <PublicScanPage
      kind="price"
      icon={ShoppingBag}
      title="Price Scan"
      intro="Type any product or brand. See live retailer prices pulled from across the web in seconds."
      subject={productName}
      subjectError="Product name must be at least 2 characters."
      scan={(turnstileToken, accessToken) => priceScan({
        turnstileToken,
        productName: productName.trim(),
        manufacturer: manufacturer.trim() || undefined,
        dimensions: dimensions.trim() || undefined,
        countryCode: country.trim().toUpperCase() || undefined,
        accessToken,
      })}
      renderResult={(result) => <PriceResultsCard data={result} />}
      fields={<>
      <div className="sm:col-span-2">
        <Label htmlFor="product-name">Product Name</Label>
        <Input
          id="product-name"
          placeholder="e.g. Hansgrohe Talis E single-lever basin mixer"
          value={productName}
          onChange={(e) => setProductName(e.target.value)}
          maxLength={200}
          autoFocus
        />
      </div>
      <div>
        <Label htmlFor="manufacturer">Manufacturer (optional)</Label>
        <Input id="manufacturer" placeholder="e.g. Hansgrohe" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} maxLength={120} />
      </div>
      <div>
        <Label htmlFor="dimensions">Dimensions (optional)</Label>
        <Input id="dimensions" placeholder="e.g. 60x60 cm" value={dimensions} onChange={(e) => setDimensions(e.target.value)} maxLength={80} />
      </div>
      <div className="sm:col-span-2 sm:w-1/2">
        <Label htmlFor="price-country">Country (ISO 2-letter, optional)</Label>
        <Input id="price-country" placeholder="GR, DE, IT…" value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} />
      </div>
      </>}
    />
  );
}
