import React from 'react';
import { CountryCombobox } from '@/components/core/CountryCombobox';
import { ORIGIN_COUNTRY_OPTIONS } from '@/lib/originCountries';

/** Country of origin for customs: the code is ISO 3166 (`GR`), not the VAT prefix. */
export const OriginCountryCombobox: React.FC<Omit<React.ComponentProps<typeof CountryCombobox>, 'options' | 'allowUnset'>> = (props) => (
  <CountryCombobox options={ORIGIN_COUNTRY_OPTIONS} allowUnset {...props} />
);
