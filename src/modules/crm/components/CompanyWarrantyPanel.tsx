import React, { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { WarrantyProgramsCard } from '@/modules/finance/components/WarrantyProgramsCard';
import { monthsFromYears, yearsFromMonths } from '@/modules/finance/warrantyCover';
import { warrantyProgramsService } from '@/services/warrantyProgramsService';

interface Props {
  workspaceId: string;
  company: { id: string; name: string; commercial_title?: string | null; brands_carried?: string[] | null; warranty_months?: number | null };
  onSave: (months: number | null) => void;
}

/** What this brand promises: the years on every product, and the documents we print for it. */
export const CompanyWarrantyPanel: React.FC<Props> = ({ workspaceId, company, onSave }) => {
  const [standard, setStandard] = useState<number | null>(null);
  const [years, setYears] = useState(yearsFromMonths(company.warranty_months));
  useEffect(() => { setYears(yearsFromMonths(company.warranty_months)); }, [company.warranty_months]);
  useEffect(() => {
    let live = true;
    warrantyProgramsService.coverMonthsFor(workspaceId).then((m) => { if (live) setStandard(m); }).catch(() => { /* the hint then names no number */ });
    return () => { live = false; };
  }, [workspaceId]);

  const typed = years.trim() ? monthsFromYears(years) : null;
  const invalid = !!years.trim() && typed === null;
  const commit = () => { if (!invalid && typed !== (company.warranty_months ?? null)) onSave(typed); };
  const tradeName = company.commercial_title?.trim() || company.name;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Years of Cover</CardTitle>
          <CardDescription>Used for every product of this brand when it is sold, unless the product or a program below says something else.</CardDescription>
        </CardHeader>
        <CardContent>
          <FormField label="Cover (Years)" htmlFor="company-warranty-years" optional className="max-w-xs"
            hint={invalid ? 'Type a number of years, for example 5.' : standard ? `Empty means your standard: ${yearsFromMonths(standard)} years.` : 'Empty means your standard cover.'}>
            <Input id="company-warranty-years" inputMode="decimal" value={years} placeholder={yearsFromMonths(standard)} aria-invalid={invalid}
              onChange={(e) => setYears(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
          </FormField>
        </CardContent>
      </Card>
      <WarrantyProgramsCard workspaceId={workspaceId} company={{
        id: company.id,
        // An importer is the guarantor of brands that are not its own name.
        brand: company.brands_carried?.length ? '' : tradeName,
        coverMonths: company.warranty_months ?? null,
      }} />
    </div>
  );
};
