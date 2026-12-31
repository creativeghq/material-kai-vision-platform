import { AlertTriangle, RefreshCw, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { dismissReadFailures, useReadFailed } from '@/integrations/supabase/readFailures';

/** One notice per page when a read failed, so a missing list or a 0 is never taken as the answer. */
export function ReadFailureNotice() {
  if (!useReadFailed()) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-20 z-[60] mx-auto flex w-fit max-w-[calc(100vw-1.5rem)] items-center gap-3 rounded-md border border-hairline bg-card px-3 py-2 shadow-overlay md:bottom-4">
      <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
      <p className="text-sm">Part of this page did not load. A figure or list may be missing.</p>
      <Button variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw className="h-3.5 w-3.5" /> Reload</Button>
      <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={dismissReadFailures}><X className="h-4 w-4" /></Button>
    </div>
  );
}
