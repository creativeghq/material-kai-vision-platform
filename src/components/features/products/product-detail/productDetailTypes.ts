import { Product } from '@/components/features/products/types';

export interface ProductDetailModalProps {
  product: Product | null;
  isOpen: boolean;
  onClose: () => void;
  onGenerateVideo?: (imageUrl: string) => void;
}
