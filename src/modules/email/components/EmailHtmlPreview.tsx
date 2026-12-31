import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Monitor, Smartphone } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/core/ui/tabs';
import { emailService, type EmailDesignPreview } from '@/modules/email/services/emailService';
import { getErrorMessage } from '@/utils/errorText';

/** The email as the send path itself renders it, redrawn a moment after the last change. */
export const EmailHtmlPreview: React.FC<{
  /** null = the platform's own design. */
  workspaceId: string | null;
  layoutHtml?: string;
  sampleHtml?: string;
  brand?: Record<string, string>;
  height?: number;
  onRendered?: (r: EmailDesignPreview) => void;
}> = ({ workspaceId, layoutHtml, sampleHtml, brand, height = 620, onRendered }) => {
  const [html, setHtml] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
  const [emailType, setEmailType] = useState<'transactional' | 'marketing'>('transactional');
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const rendered = useRef(onRendered);
  rendered.current = onRendered;
  const request = JSON.stringify({ workspaceId: workspaceId ?? undefined, layoutHtml, sampleHtml, brand, emailType });

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      setRendering(true);
      try {
        const r = await emailService.previewDesign(JSON.parse(request));
        if (stale) return;
        setHtml(r.html);
        setError(r.error);
        rendered.current?.(r);
      } catch (err) {
        if (!stale) setError(getErrorMessage(err));
      } finally {
        if (!stale) setRendering(false);
      }
    }, 600);
    return () => { stale = true; clearTimeout(timer); };
  }, [request]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={emailType} onValueChange={(v) => setEmailType(v as typeof emailType)}>
          <TabsList>
            <TabsTrigger value="transactional">Transactional</TabsTrigger>
            <TabsTrigger value="marketing">Marketing</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-3">
          {rendering && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Rendering" />}
          <Tabs value={width} onValueChange={(v) => setWidth(v as typeof width)}>
            <TabsList>
              <TabsTrigger value="desktop" aria-label="Desktop width"><Monitor className="h-4 w-4" /></TabsTrigger>
              <TabsTrigger value="mobile" aria-label="Phone width"><Smartphone className="h-4 w-4" /></TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </div>
      {error ? (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0" />{error}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-sm border border-hairline bg-surface-sunken p-3">
          <iframe
            title="Email preview" sandbox="" srcDoc={html}
            className="mx-auto block max-w-full rounded-sm bg-white"
            style={{ width: width === 'mobile' ? 390 : '100%', height, border: 0 }}
          />
        </div>
      )}
    </div>
  );
};
