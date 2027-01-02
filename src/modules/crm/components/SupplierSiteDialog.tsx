import React, { useState } from 'react';
import { Loader2, Save, Trash2, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/utils/errorText';
import { supplierSitesService, type SupplierSite } from '@/modules/crm/services/supplierSitesService';

export const SupplierSiteDialog: React.FC<{
  site: SupplierSite | null;
  companyId: string;
  onClose: () => void;
  onChanged: () => void;
}> = ({ site, companyId, onClose, onChanged }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState(site?.url ?? '');
  const [username, setUsername] = useState(site?.username ?? '');
  const [customerNumber, setCustomerNumber] = useState(site?.customer_number ?? '');
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [sells, setSells] = useState(site?.sells ?? '');
  const [notes, setNotes] = useState(site?.notes ?? '');

  const run = async (work: () => Promise<void>, failed: string) => {
    setBusy(true);
    try { await work(); onChanged(); onClose(); } catch (e) {
      toast({ title: failed, description: getErrorMessage(e), variant: 'destructive' });
      setBusy(false);
    }
  };
  const save = () => run(() => supplierSitesService.save({
    company_id: companyId, url, label: site?.label ?? '', username, customer_number: customerNumber, sells, notes,
    password: password || (clearPassword ? '' : null),
  }, site?.id), 'Could not save the login');
  const remove = () => {
    if (site && window.confirm('Remove this login and its saved password?')) {
      void run(() => supplierSitesService.remove(site.id), 'Could not remove the login');
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{site ? 'Edit B2B Login' : 'Add B2B Login'}</DialogTitle>
          <DialogDescription>Saving marks this company as a supplier.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (url.trim() && !busy) void save(); }}>
          <FormGrid>
            <FormField label="Website">
              <Input value={url} maxLength={500} placeholder="e.g. supplier.com/login" onChange={(e) => setUrl(e.target.value)} />
            </FormField>
            <FormField label="Username or Email" optional>
              <Input value={username} maxLength={200} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />
            </FormField>
            <FormField label="Password" optional htmlFor="site-password"
              hint={clearPassword ? 'The saved password will be removed.' : site?.has_password ? 'Leave it empty to keep the saved password.' : 'Stored encrypted.'}>
              <div className="flex gap-2">
                <Input id="site-password" type="password" autoComplete="new-password" value={password} maxLength={500}
                  onChange={(e) => { setPassword(e.target.value); setClearPassword(false); }} />
                {site?.has_password && !clearPassword && (
                  <Button type="button" variant="outline" onClick={() => { setPassword(''); setClearPassword(true); }}><X />Clear</Button>
                )}
              </div>
            </FormField>
            <FormField label="Customer Number" optional>
              <Input value={customerNumber} maxLength={120} onChange={(e) => setCustomerNumber(e.target.value)} />
            </FormField>
          </FormGrid>
          <FormField label="What They Sell" optional hint="A product search finds this company by these words.">
            <Textarea rows={2} value={sells} maxLength={2000} placeholder="e.g. cables, switches, sockets" onChange={(e) => setSells(e.target.value)} />
          </FormField>
          <FormField label="Notes" optional hint="Everyone who can open the CRM reads this.">
            <Textarea rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
          <DialogFooter>
            {site && <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" disabled={busy} onClick={remove}><Trash2 />Remove</Button>}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}><X />Cancel</Button>
            <Button type="submit" disabled={busy || !url.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Save />}Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
