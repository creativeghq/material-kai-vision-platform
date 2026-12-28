import React, { useCallback, useRef, useState } from 'react';

import { useToast } from '@/hooks/use-toast';

import { creativeStudioService } from '../services/creativeStudioService';

/** Asks for a filmed clip, stores it, and hands over its address; `input` must be on the page. */
export function useClipPicker(workspaceId: string | null | undefined, onReady: (url: string) => void) {
  const { toast } = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const take = async (file: File) => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      onReady(await creativeStudioService.uploadVideoPhoto(workspaceId, file));
    } catch (e) {
      toast({ title: 'Clip not uploaded', description: (e as Error).message, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  const pick = useCallback(() => ref.current?.click(), []);
  const input = (
    <input
      ref={ref} type="file" accept="video/mp4,video/quicktime" className="hidden" aria-label="Filmed clip"
      onChange={(e) => { const f = e.target.files?.[0]; if (f) void take(f); e.target.value = ''; }}
    />
  );
  return { pick, busy, input };
}
