import React from 'react';
import { Link } from 'react-router-dom';
import { Palette } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { brandPageUrl } from '@/utils/brandPage';

import type { VideoBrand } from './VideoScenePreview';

export const BrandGapNotice: React.FC<{ brand: VideoBrand }> = ({ brand }) => {
  const missing = [!(brand.logo.light || brand.logo.dark) && 'logo', !brand.color_primary && 'colours'].filter(Boolean);
  if (!missing.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-hairline bg-card px-4 py-3 text-sm">
      <span className="flex-1">
        Your videos have no {missing.join(' or ')} yet{missing.includes('logo') && brand.logo.name ? `, so they are signed with the name ${brand.logo.name}` : ''}.
      </span>
      <Button asChild size="sm" variant="outline"><Link to={brandPageUrl(brand.website_id)}><Palette className="h-4 w-4" />Add {missing.length > 1 ? 'Them' : missing[0] === 'logo' ? 'the Logo' : 'the Colours'}</Link></Button>
    </div>
  );
};
