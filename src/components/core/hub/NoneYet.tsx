import type { ReactNode } from 'react';

import { useReadFailed } from '@/integrations/supabase/readFailures';

export function NoneYet({ children }: { children: ReactNode }) {
  return <>{useReadFailed() ? 'This did not load. Reload the page to see it.' : children}</>;
}
