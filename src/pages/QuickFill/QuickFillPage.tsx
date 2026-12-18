import React, { useCallback } from 'react';
import { TextCursorInput } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { PageHeader } from '@/components/shared/PageHeader';
import { quickFillBookmark } from './bookmarklet';

const HUB_WIDGET = 'https://github.com/creativeghq/hub-widget/releases/latest';

/** Where the bookmark is picked up. The window it opens is `QuickFillWindow`. */
const QuickFillPage: React.FC = () => {
  const { toast } = useToast();
  // React refuses a javascript: href in JSX, and a bookmark is exactly that.
  const link = useCallback((a: HTMLAnchorElement | null) => { a?.setAttribute('href', quickFillBookmark(window.location.origin)); }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(quickFillBookmark(window.location.origin));
      toast({ title: 'Copied', description: 'Add a new bookmark and paste it as the address.' });
    } catch { toast({ title: 'Could not copy', variant: 'destructive' }); }
  };

  return (
    <div className="min-h-screen">
      <PageHeader icon={TextCursorInput} title="Quick Fill" subtitle="Fill any form on any website from your knowledge base and templates." />
      <div className="p-4 sm:p-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Add the Button</CardTitle>
            <CardDescription>Once per browser. Nothing is installed.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <ol className="list-decimal pl-5 space-y-2">
              <li>Show your bookmarks bar: Ctrl+Shift+B, or ⌘+Shift+B on a Mac.</li>
              <li>Drag this button onto it.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-3">
              <a ref={link} href="/quick-fill" draggable className="inline-flex h-9 items-center rounded-sm bg-primary px-4 text-sm font-medium text-primary-foreground cursor-grab"
                onClick={(e) => { e.preventDefault(); toast({ title: 'Drag it to your bookmarks bar', description: 'It works from there, on any website.' }); }}>
                Quick Fill
              </a>
              <Button variant="outline" onClick={() => { void copy(); }}>Copy the address instead</Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Use It</CardTitle>
            <CardDescription>You need to be signed in to MaterialsHub in the same browser.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <ol className="list-decimal pl-5 space-y-2">
              <li>On any website, click into the field you want to fill.</li>
              <li>Click Quick Fill in your bookmarks bar.</li>
              <li>Search, then click a line or a template. It goes into the field.</li>
            </ol>
            <p className="text-muted-foreground">
              Some sites block the connection; the text is copied there instead, ready to paste. On a Mac, the{' '}
              <a href={HUB_WIDGET} target="_blank" rel="noopener noreferrer" className="text-primary underline">Hub Widget</a> does the same from the top bar, in every app.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default QuickFillPage;
