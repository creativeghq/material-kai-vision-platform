import React from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/core/ui/button';
import { HubEmptyState } from './HubEmptyState';

export const HubRecordMissing: React.FC<{ noun: string; backTo: string; backLabel: string }> = ({ noun, backTo, backLabel }) => (
  <HubEmptyState
    variant="error"
    className="min-h-[50vh] justify-center"
    title={`This ${noun} could not be opened`}
    description="It may have been deleted, it may belong to another workspace, or the connection failed. Nothing was changed."
    action={<>
      <Button variant="outline" onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" /> Try again</Button>
      <Button asChild variant="outline"><Link to={backTo}><ArrowLeft className="h-4 w-4" /> {backLabel}</Link></Button>
    </>}
  />
);
