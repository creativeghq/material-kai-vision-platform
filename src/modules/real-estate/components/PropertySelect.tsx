import React, { useEffect, useState } from 'react';

import { SearchableSelect } from '@/components/core/ui/searchable-select';
import { propertyName } from '@/utils/propertyLabel';
import { realEstateService, type PropertyListItem } from '../services/realEstateService';

export const PropertySelect: React.FC<{ ws: string | null; value: string; onChange: (id: string) => void }> = ({ ws, value, onChange }) => {
  const [opts, setOpts] = useState<PropertyListItem[]>([]);
  useEffect(() => { if (ws) realEstateService.listProperties(ws).then(setOpts).catch(() => setOpts([])); }, [ws]);
  return (
    <SearchableSelect
      value={value} onChange={onChange} placeholder="Select a property…" searchPlaceholder="Search name or reference…" aria-label="Property"
      options={opts.map((p) => ({ value: p.id, label: propertyName(p), hint: p.reference_code ? `#${p.reference_code}` : null }))}
    />
  );
};
