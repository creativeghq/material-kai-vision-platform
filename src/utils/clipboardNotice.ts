import { toast } from '@/hooks/use-toast';

/** Many buttons say "Copied" without waiting: when the browser refuses, this replaces that message. */
export function reportRefusedCopies(clipboard: Clipboard | undefined = navigator.clipboard): void {
  if (!clipboard?.writeText) return;
  const write = clipboard.writeText.bind(clipboard);
  clipboard.writeText = async (text: string) => {
    try { await write(text); } catch (err) {
      setTimeout(() => toast({
        title: 'Nothing was copied',
        description: text.length <= 200 ? `Your browser refused. Copy it yourself: ${text}` : 'Your browser refused. Select the text and copy it yourself.',
        variant: 'destructive',
      }), 0);
      throw err;
    }
  };
}
