import React, { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { MoneyInput } from '@/components/core/ui/money-input';
import { unitSuffix } from '@/lib/units';
import type { OrderItem } from '@/modules/finance/services/ordersService';

interface Props {
  item: OrderItem;
  saving: boolean;
  onClose: () => void;
  onSave: (quantity: number) => void;
}

/** Type how much of one order line has been delivered so far. */
export const DeliveredQuantityDialog: React.FC<Props> = ({ item, saving, onClose, onSave }) => {
  const ordered = Number(item.quantity);
  const unit = item.measurement_unit_code ? ` ${unitSuffix(item.measurement_unit_code)}` : '';
  const [value, setValue] = useState<number | null>(Number(item.quantity_delivered) || null);
  const invalid = value == null || value < 0 || value > ordered;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delivered Quantity</DialogTitle>
          <DialogDescription>{item.description}</DialogDescription>
        </DialogHeader>
        <FormField label="Delivered So Far" hint={`In total, out of ${ordered}${unit} ordered`}>
          <MoneyInput autoFocus value={value} displayDecimals={null} onValueChange={setValue} />
        </FormField>
        {value != null && value > ordered && (
          <p className="text-xs text-destructive">More than the {ordered}{unit} ordered. Change the line quantity first.</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}><X className="mr-1.5 h-4 w-4" /> Cancel</Button>
          <Button onClick={() => { if (value != null) onSave(value); }} disabled={saving || invalid}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
