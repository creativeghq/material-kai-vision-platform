import React, { useRef } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { useToast } from '@/hooks/use-toast';

const MAX_BYTES = 500 * 1024;

/** Reads an .html file into text. The caller decides what to do with it. */
export const HtmlFileButton: React.FC<{ label?: string; onHtml: (html: string, fileName: string) => void }> = ({
  label = 'Upload HTML', onHtml,
}) => {
  const input = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const read = async (file: File) => {
    if (file.size > MAX_BYTES) {
      toast({ title: 'That file is over 500 KB', description: 'Link to pictures instead of embedding them in the HTML.', variant: 'destructive' });
      return;
    }
    const html = await file.text();
    if (!/<[a-z][\s\S]*>/i.test(html)) {
      toast({ title: 'That file has no HTML in it', description: 'Choose the .html file of your email.', variant: 'destructive' });
      return;
    }
    onHtml(html, file.name);
  };

  return (
    <>
      <input
        ref={input} type="file" accept=".html,.htm,text/html" className="hidden" aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }}
      />
      <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
        <Upload className="mr-1.5 h-4 w-4" />{label}
      </Button>
    </>
  );
};
