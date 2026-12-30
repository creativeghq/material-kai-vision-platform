import { Check } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { usePermissions } from '@/hooks/usePermissions';
import { monthsFromYears, yearsFromMonths } from '@/modules/finance/warrantyCover';
import { warrantyProgramsService } from '@/services/warrantyProgramsService';
import { getErrorMessage } from '@/utils/errorText';

const message = (e: unknown) => (getErrorMessage(e));

/** The cover every brand gets until its company profile says something else. */
export const StandardCoverCard: React.FC<{ workspaceId: string }> = ({ workspaceId }) => {
  const { toast } = useToast();
  const { can } = usePermissions();
  const [saved, setSaved] = useState<number | null>(null);
  const [years, setYears] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    warrantyProgramsService.coverMonthsFor(workspaceId)
      .then((m) => { if (live) { setSaved(m); setYears(yearsFromMonths(m)); } })
      .catch((e) => { if (live) toast({ title: 'The standard cover could not be read', description: message(e), variant: 'destructive' }); });
    return () => { live = false; };
  }, [workspaceId, toast]);

  const months = monthsFromYears(years);
  const save = async () => {
    if (!months) return;
    setBusy(true);
    try {
      await warrantyProgramsService.saveStandardCover(workspaceId, months);
      setSaved(months);
      toast({ title: 'Standard cover saved' });
    } catch (e) {
      toast({ title: 'The standard cover was not saved', description: message(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Standard Cover</CardTitle>
        <CardDescription>Every brand gets these years. To change them for one brand, open its company in the CRM, then Details → Warranty.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-2">
        <FormField label="Cover (Years)" htmlFor="standard-cover-years">
          <Input id="standard-cover-years" inputMode="decimal" className="w-32" value={years} disabled={!can('finance.operate')} onChange={(e) => setYears(e.target.value)} />
        </FormField>
        {can('finance.operate') && <Button variant="outline" disabled={busy || !months || months === saved} onClick={() => void save()}><Check className="h-3.5 w-3.5" /> Save</Button>}
      </CardContent>
    </Card>
  );
};
