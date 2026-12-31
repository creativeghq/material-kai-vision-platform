/**
 * Add Product to Monitoring
 * Modal to add a product to price monitoring with product search and selection
 */

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/core/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from '@/components/core/ui/dialog';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Check, Plus, Search, Loader2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { trackProduct } from '@/services/priceMonitoringApi';
import { getErrorMessage } from '@/utils/errorText';

interface Product {
  id: string;
  name: string;
  description: string;
  metadata: any;
}

interface AddProductToMonitoringProps {
  onProductAdded: () => void;
}

export const AddProductToMonitoring: React.FC<AddProductToMonitoringProps> = ({
  onProductAdded,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const { toast } = useToast();
  const { activeWorkspaceId } = useWorkspace();

  // Search products when query changes
  useEffect(() => {
    setSelectedProductId('');
    const searchProducts = async () => {
      if (!searchQuery || searchQuery.length < 2) {
        setProducts([]);
        return;
      }

      setIsSearching(true);
      try {
        const term = searchQuery.replace(/[,()"\\]/g, ' ').replace(/[%_]/g, (m) => `\\${m}`).trim();
        if (!activeWorkspaceId || !term) {
          setProducts([]);
          return;
        }

        const { data, error } = await supabase
          .from('products')
          .select('id, name, description, metadata')
          .eq('workspace_id', activeWorkspaceId)
          .or(`name.ilike.%${term}%,description.ilike.%${term}%`)
          .limit(10);

        if (error) throw error;
        setProducts(data || []);
      } catch (error) {
        console.error('Error searching products:', error);
        toast({
          title: 'Could not search products',
          description: getErrorMessage(error),
          variant: 'destructive',
        });
      } finally {
        setIsSearching(false);
      }
    };

    const debounce = setTimeout(searchProducts, 300);
    return () => clearTimeout(debounce);
  }, [searchQuery, activeWorkspaceId]);

  const handleAddProduct = async () => {
    if (!selectedProductId) {
      toast({
        title: 'Error',
        description: 'Please select a product',
        variant: 'destructive',
      });
      return;
    }

    setIsLoading(true);
    try {
      // Enroll the product. Backend creates a tracked_queries row with
      // api_key_id IS NULL + product_id set, runs the first discovery
      // refresh synchronously, and the volatility-based cron handles the
      // ongoing cadence.
      await trackProduct(selectedProductId);

      toast({
        title: 'Success',
        description: 'Product added to monitoring — first scan running now',
      });

      setIsOpen(false);
      setSearchQuery('');
      setSelectedProductId('');
      setProducts([]);
      onProductAdded();
    } catch (error) {
      console.error('Error adding product to monitoring:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to add product to monitoring',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="h-4 w-4 mr-2" />
          Add product
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add Product to Monitoring</DialogTitle>
          <DialogDescription>
            Search and select a product to start monitoring its price across competitor websites
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* Product Search */}
          <div className="space-y-2">
            <Label htmlFor="product-search">Search Products</Label>
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                id="product-search"
                placeholder="Search by product name or description..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
              {isSearching && (
                <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-muted-foreground" />
              )}
            </div>
          </div>

          {products.length > 0 && (
            <div role="listbox" aria-label="Matching products" className="max-h-72 overflow-auto rounded-md border border-hairline divide-y divide-hairline">
              {products.map((product) => {
                const active = product.id === selectedProductId;
                return (
                  <button
                    key={product.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => setSelectedProductId(product.id)}
                    className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-sunken ${active ? 'bg-primary/10' : ''}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{product.name}</span>
                      {product.description && <span className="block truncate text-xs text-muted-foreground">{product.description}</span>}
                    </span>
                    {active && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          <p className="text-xs text-muted-foreground">Prices refresh every 24 hours.</p>

          {/* Search hint */}
          {searchQuery.length > 0 && products.length === 0 && !isSearching && (
            <p className="text-sm text-muted-foreground text-center py-4">
              No products found matching "{searchQuery}"
            </p>
          )}

          {searchQuery.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">
              Start typing to search for products
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setIsOpen(false)} disabled={isLoading}>
            <X />Cancel
          </Button>
          <Button onClick={handleAddProduct} disabled={!selectedProductId || isLoading}>
            {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Add to Monitoring
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AddProductToMonitoring;
