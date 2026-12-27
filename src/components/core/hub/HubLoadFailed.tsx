import React from 'react';
import { RefreshCw } from 'lucide-react';

import { Button } from '@/components/core/ui/button';

import { HubEmptyState } from './HubEmptyState';

/** A read that failed: says so and offers another go, where a spinner would turn forever. */
export const HubLoadFailed: React.FC<{ what: string; onRetry: () => void; className?: string }> = ({ what, onRetry, className }) => (
  <HubEmptyState
    variant="error"
    title={`${what} could not be loaded`}
    description="Nothing was changed. Check your connection and try again."
    action={<Button variant="outline" onClick={onRetry}><RefreshCw />Try again</Button>}
    className={className}
  />
);
