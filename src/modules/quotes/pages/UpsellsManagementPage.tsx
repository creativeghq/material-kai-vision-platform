import React, { useState, useEffect } from 'react';
import { PackagePlus, Plus, Edit2, Trash2, Loader2, Package, ArrowUp, ArrowDown, Users, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/core/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/core/ui/alert-dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/core/ui/tooltip';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { parseDecimal, formatMoney } from '@/utils/decimal';
import { quotesService, Upsell } from '../services/QuotesService';
import { GlobalAdminHeader } from '@/components/Admin/GlobalAdminHeader';
import { SectionHeader } from '@/components/shared/SectionHeader';
import { HubEmptyState } from '@/components/core/hub';

interface UpsellsManagementProps {
  embedded?: boolean;
}

export const UpsellsManagement: React.FC<UpsellsManagementProps> = ({ embedded = false }) => {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [upsells, setUpsells] = useState<Upsell[]>([]);
  const [usageCounts, setUsageCounts] = useState<Record<string, number>>({});
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingUpsell, setEditingUpsell] = useState<Upsell | null>(null);
  const [deletingUpsell, setDeletingUpsell] = useState<Upsell | null>(null);
  const [reordering, setReordering] = useState(false);

  // Form state
  const [upsellName, setUpsellName] = useState('');
  const [upsellDescription, setUpsellDescription] = useState('');
  const [upsellPrice, setUpsellPrice] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [displayOrder, setDisplayOrder] = useState('0');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadUpsells();
  }, []);

  const loadUpsells = async () => {
    try {
      setLoading(true);
      const data = await quotesService.getUpsells();
      setUpsells(data);

      // Load usage counts for each upsell
      const counts: Record<string, number> = {};
      await Promise.all(
        data.map(async (upsell) => {
          try {
            const count = await quotesService.getUpsellUsageCount(upsell.id);
            counts[upsell.id] = count;
          } catch {
            counts[upsell.id] = 0;
          }
        }),
      );
      setUsageCounts(counts);
    } catch (error) {
      console.error('Error loading upsells:', error);
      toast({
        title: 'Error',
        description: 'Failed to load upsells',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleMoveUpsell = async (upsellId: string, direction: 'up' | 'down') => {
    const sortedUpsells = [...upsells].sort((a, b) => a.display_order - b.display_order);
    const currentIndex = sortedUpsells.findIndex(u => u.id === upsellId);

    if (
      (direction === 'up' && currentIndex === 0) ||
      (direction === 'down' && currentIndex === sortedUpsells.length - 1)
    ) {
      return;
    }

    const newIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    const newOrder = [...sortedUpsells];
    const [movedUpsell] = newOrder.splice(currentIndex, 1);
    newOrder.splice(newIndex, 0, movedUpsell);

    try {
      setReordering(true);
      await quotesService.reorderUpsells(newOrder.map(u => u.id));
      await loadUpsells();
    } catch (error) {
      console.error('Error reordering upsells:', error);
      toast({
        title: 'Error',
        description: 'Failed to reorder upsells',
        variant: 'destructive',
      });
    } finally {
      setReordering(false);
    }
  };

  const handleCreateUpsell = async () => {
    if (!upsellName.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Upsell name is required',
        variant: 'destructive',
      });
      return;
    }

    const price = parseDecimal(upsellPrice);
    if (price === null || price < 0) {
      toast({
        title: 'Validation Error',
        description: 'Please enter a valid price',
        variant: 'destructive',
      });
      return;
    }

    try {
      setSaving(true);
      if (editingUpsell) {
        await quotesService.updateUpsell(editingUpsell.id, {
          name: upsellName.trim(),
          description: upsellDescription.trim() || null,
          price,
          is_active: isActive,
          display_order: parseInt(displayOrder) || 0,
        });
        toast({
          title: 'Success',
          description: 'Upsell updated successfully',
        });
      } else {
        await quotesService.createUpsell({
          name: upsellName.trim(),
          description: upsellDescription.trim() || null,
          price,
          is_active: isActive,
          display_order: parseInt(displayOrder) || 0,
        });
        toast({
          title: 'Success',
          description: 'Upsell created successfully',
        });
      }

      setShowCreateModal(false);
      resetForm();
      await loadUpsells();
    } catch (error) {
      console.error('Error saving upsell:', error);
      toast({
        title: 'Error',
        description: 'Failed to save upsell',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUpsell = async () => {
    if (!deletingUpsell) return;

    try {
      setSaving(true);
      await quotesService.deleteUpsell(deletingUpsell.id);
      toast({
        title: 'Success',
        description: 'Upsell deleted successfully',
      });
      setDeletingUpsell(null);
      await loadUpsells();
    } catch (error) {
      console.error('Error deleting upsell:', error);
      toast({
        title: 'Error',
        description: 'Failed to delete upsell',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setUpsellName('');
    setUpsellDescription('');
    setUpsellPrice('');
    setIsActive(true);
    setDisplayOrder('0');
    setEditingUpsell(null);
  };

  const handleOpenCreate = () => {
    resetForm();
    setShowCreateModal(true);
  };

  const handleOpenEdit = (upsell: Upsell) => {
    setEditingUpsell(upsell);
    setUpsellName(upsell.name);
    setUpsellDescription(upsell.description || '');
    setUpsellPrice(upsell.price.toString());
    setIsActive(upsell.is_active);
    setDisplayOrder(upsell.display_order.toString());
    setShowCreateModal(true);
  };

  const handleCloseModal = () => {
    setShowCreateModal(false);
    resetForm();
  };

  const formatPrice = (price: number) => {
    return formatMoney(price, 'EUR');
  };

  if (loading) {
    if (embedded) {
      return (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="h-8 w-8 animate-spin" />
        </div>
      );
    }
    return (
      <div className="min-h-screen">
        <GlobalAdminHeader icon={PackagePlus} title="Upsells Management" />
        <div className="flex items-center justify-center h-96">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  // Embedded mode for Sheet panels
  if (embedded) {
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <p className="text-sm text-muted-foreground">
            {upsells.length} upsell{upsells.length !== 1 ? 's' : ''} defined
          </p>
          <Button onClick={handleOpenCreate} size="sm">
            <Plus className="h-4 w-4" />
            Add upsell
          </Button>
        </div>

        <div className="border rounded-lg">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {upsells.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="p-0">
                    <HubEmptyState
                      icon={Plus}
                      title="No upsells yet"
                      description="An upsell is an optional extra offered alongside a quote — an extended warranty, a fitting service, a care kit. Define one and it can be attached to any quote."
                      action={<Button size="sm" onClick={handleOpenCreate}><Plus /> Add upsell</Button>}
                    />
                  </TableCell>
                </TableRow>
              ) : (
                upsells
                  .sort((a, b) => a.display_order - b.display_order)
                  .map((upsell, index, sortedArray) => (
                    <TableRow key={upsell.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="flex flex-col gap-0.5">
                            <Button aria-label="Move up"
                              variant="ghost"
                              size="sm"
                              className="h-5 w-5 p-0"
                              disabled={index === 0 || reordering}
                              onClick={() => handleMoveUpsell(upsell.id, 'up')}
                            >
                              <ArrowUp className="h-3 w-3" />
                            </Button>
                            <Button aria-label="Move down"
                              variant="ghost"
                              size="sm"
                              className="h-5 w-5 p-0"
                              disabled={index === sortedArray.length - 1 || reordering}
                              onClick={() => handleMoveUpsell(upsell.id, 'down')}
                            >
                              <ArrowDown className="h-3 w-3" />
                            </Button>
                          </div>
                          <span className="font-medium">{upsell.name}</span>
                        </div>
                      </TableCell>
                      <TableCell>{formatPrice(upsell.price)}</TableCell>
                      <TableCell>
                        <Badge variant={upsell.is_active ? 'success' : 'neutral'}>{upsell.is_active ? 'Active' : 'Inactive'}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button aria-label="Edit" variant="ghost" size="sm" onClick={() => handleOpenEdit(upsell)}>
                            <Edit2 className="h-4 w-4" />
                          </Button>
                          <Button aria-label="Delete" variant="ghost" size="sm" onClick={() => setDeletingUpsell(upsell)}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Create/Edit Modal */}
        <Dialog open={showCreateModal} onOpenChange={handleCloseModal}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editingUpsell ? 'Edit Upsell' : 'Create Upsell'}</DialogTitle>
              <DialogDescription>
                {editingUpsell ? 'Update the upsell details' : 'Create a new upsell item'}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <label htmlFor="upsellsmanagementpage-name" className="text-sm font-medium">Name *</label>
                <Input id="upsellsmanagementpage-name" value={upsellName} onChange={(e) => setUpsellName(e.target.value)} placeholder="e.g., Express Shipping" className="mt-1" />
              </div>
              <div>
                <label htmlFor="upsellsmanagementpage-description" className="text-sm font-medium">Description</label>
                <Textarea id="upsellsmanagementpage-description" value={upsellDescription} onChange={(e) => setUpsellDescription(e.target.value)} placeholder="Describe this upsell..." className="mt-1" rows={3} />
              </div>
              <div>
                <label htmlFor="upsellsmanagementpage-price" className="text-sm font-medium">Price *</label>
                <Input id="upsellsmanagementpage-price" type="text" inputMode="decimal" value={upsellPrice} onChange={(e) => setUpsellPrice(e.target.value)} placeholder="0.00" className="mt-1" />
              </div>
              <div className="flex items-center justify-between">
                <label htmlFor="upsell-create-active" className="text-sm font-medium">Active</label>
                <Switch id="upsell-create-active" checked={isActive} onCheckedChange={setIsActive} />
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={handleCloseModal}><X />Cancel</Button>
                <Button onClick={handleCreateUpsell} disabled={saving || !upsellName.trim() || !upsellPrice}>
                  {saving ? <><Loader2 className="h-4 w-4 animate-spin" />Saving...</> : editingUpsell ? 'Save Changes' : 'Create Upsell'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Delete Confirmation */}
        <AlertDialog open={!!deletingUpsell} onOpenChange={() => setDeletingUpsell(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Upsell</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete "{deletingUpsell?.name}"? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={handleDeleteUpsell} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                {saving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Deleting...</> : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <GlobalAdminHeader icon={PackagePlus}
        title="Upsells Management"
        description="Manage upsell items that can be added to quotes"
      />

      <div className="p-4 sm:p-6 space-y-6">
        <SectionHeader
          title="Upsell Items"
          subtitle="Create and manage upsell items to offer customers additional products or services"
          actions={
            <Button
              onClick={handleOpenCreate}
            >
              <Plus className="h-4 w-4" />
              Create upsell
            </Button>
          }
        />

        {/* Upsells Table */}
        <TooltipProvider>
          <div className="bg-card rounded-md border border-hairline">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Price</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Usage</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {upsells.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="p-0">
                      <HubEmptyState
                        icon={Package}
                        title="No upsells found"
                        description="Create your first upsell to get started."
                        action={<Button size="sm" onClick={handleOpenCreate}><Plus className="h-4 w-4" />Create your first upsell</Button>}
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  upsells
                    .sort((a, b) => a.display_order - b.display_order)
                    .map((upsell, index, sortedArray) => (
                      <TableRow key={upsell.id}>
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <div className="flex flex-col gap-0.5">
                              <Button aria-label="Move up"
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                disabled={index === 0 || reordering}
                                onClick={() => handleMoveUpsell(upsell.id, 'up')}
                              >
                                <ArrowUp className="h-3 w-3" />
                              </Button>
                              <Button aria-label="Move down"
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                disabled={index === sortedArray.length - 1 || reordering}
                                onClick={() => handleMoveUpsell(upsell.id, 'down')}
                              >
                                <ArrowDown className="h-3 w-3" />
                              </Button>
                            </div>
                            <Package className="h-4 w-4 text-muted-foreground" />
                            {upsell.name}
                          </div>
                        </TableCell>
                        <TableCell className="text-foreground max-w-md truncate">
                          {upsell.description || <span className="text-muted-foreground">No description</span>}
                        </TableCell>
                        <TableCell>
                          <span className="font-medium tabular-nums">{formatPrice(upsell.price)}</span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={upsell.is_active ? 'success' : 'neutral'}>{upsell.is_active ? 'Active' : 'Inactive'}</Badge>
                        </TableCell>
                        <TableCell>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <div className="flex items-center gap-1 text-muted-foreground">
                                <Users className="h-4 w-4" />
                                <span>{usageCounts[upsell.id] || 0}</span>
                              </div>
                            </TooltipTrigger>
                            <TooltipContent>
                              <p>Used in {usageCounts[upsell.id] || 0} {(usageCounts[upsell.id] || 0) === 1 ? 'quote' : 'quotes'}</p>
                            </TooltipContent>
                          </Tooltip>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button aria-label="Edit"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleOpenEdit(upsell)}
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button aria-label="Delete"
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeletingUpsell(upsell)}
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                )}
              </TableBody>
            </Table>
          </div>
        </TooltipProvider>
      </div>

      {/* Create/Edit Modal */}
      <Dialog open={showCreateModal} onOpenChange={handleCloseModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingUpsell ? 'Edit Upsell' : 'Create Upsell'}</DialogTitle>
            <DialogDescription>
              {editingUpsell ? 'Update the upsell details' : 'Create a new upsell item to offer customers'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label htmlFor="upsellsmanagementpage-name-2" className="text-sm font-medium text-foreground">Name *</label>
              <Input id="upsellsmanagementpage-name-2"
                value={upsellName}
                onChange={(e) => setUpsellName(e.target.value)}
                placeholder="e.g., Express Shipping"
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="upsellsmanagementpage-description-2" className="text-sm font-medium text-foreground">Description</label>
              <Textarea id="upsellsmanagementpage-description-2"
                value={upsellDescription}
                onChange={(e) => setUpsellDescription(e.target.value)}
                placeholder="Describe the upsell item..."
                className="mt-1"
                rows={3}
              />
            </div>
            <div>
              <label htmlFor="upsellsmanagementpage-price-usd" className="text-sm font-medium text-foreground">Price (USD) *</label>
              <Input id="upsellsmanagementpage-price-usd"
                type="text"
                inputMode="decimal"
                value={upsellPrice}
                onChange={(e) => setUpsellPrice(e.target.value)}
                placeholder="0.00"
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="upsellsmanagementpage-display-order" className="text-sm font-medium text-foreground">Display Order</label>
              <Input id="upsellsmanagementpage-display-order"
                type="number"
                min="0"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                placeholder="0"
                className="mt-1"
              />
              <p className="text-xs text-muted-foreground mt-1">Lower numbers appear first</p>
            </div>
            <div className="flex items-center justify-between">
              <label htmlFor="upsell-edit-active" className="text-sm font-medium text-foreground">Active</label>
              <Switch
                id="upsell-edit-active"
                checked={isActive}
                onCheckedChange={setIsActive}
              />
            </div>
            <div className="flex justify-end gap-2 pt-4">
              <Button variant="outline" onClick={handleCloseModal}>
                <X />Cancel
              </Button>
              <Button
                onClick={handleCreateUpsell}
                disabled={saving || !upsellName.trim() || !upsellPrice}
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    {editingUpsell ? 'Update Upsell' : 'Create Upsell'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deletingUpsell} onOpenChange={() => setDeletingUpsell(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Upsell</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{deletingUpsell?.name}"?
              {(usageCounts[deletingUpsell?.id || ''] || 0) > 0 && (
                <span className="block mt-2 text-primary">
                  Warning: This upsell is currently used in {usageCounts[deletingUpsell?.id || '']} {(usageCounts[deletingUpsell?.id || '']) === 1 ? 'quote' : 'quotes'}.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteUpsell}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
