import React from 'react';
import { CountryCombobox } from '@/components/core/CountryCombobox';
import { VAT_COUNTRY_OPTIONS } from '@/lib/vatCountries';

/** VAT registration country: the code is the VAT prefix (`EL`), not the ISO country. */
export const VatCountryCombobox: React.FC<Omit<React.ComponentProps<typeof CountryCombobox>, 'options'>> = (props) => (
  <CountryCombobox options={VAT_COUNTRY_OPTIONS} {...props} />
);
