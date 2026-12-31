import React, { useState } from 'react';
import { Send, X } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { FormField } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { getErrorMessage } from '@/utils/errorText';

export const TemplateTestDialog: React.FC<{
  template: { id: string; name: string };
  subject: string;
  workspaceId: string | null;
  marketing?: boolean;
  getHtml: () => Promise<string>;
  onClose: () => void;
}> = ({ template, subject, workspaceId, marketing, getHtml, onClose }) => {
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const { toast } = useToast();

  const send = async () => {
    if (!to.trim()) return;
    setSending(true);
    try {
      const { data, error } = await supabase.functions.invoke('email-api', {
        body: {
          action: 'send',
          to: to.trim(),
          subject: subject || `[Test] ${template.name}`,
          html: await getHtml(),
          emailType: marketing ? 'marketing' : 'transactional',
          // A campaign leaves from the workspace's own sender only, so its test must too.
          workspace_id: workspaceId,
          ...(marketing ? { requireWorkspaceSender: true } : {}),
          tags: { test: 'true', template_id: template.id },
        },
      });
      if (error || !data?.success) throw new Error(data?.error || error?.message || 'Failed to send');
      toast({ title: 'Test email sent', description: `Delivered to ${to}` });
      onClose();
    } catch (err) {
      toast({ title: 'Send failed', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Send Test Email</DialogTitle></DialogHeader>
        <FormField label="Recipient Email" htmlFor="test-email" hint="Sends the template as it is on screen now.">
          <Input
            id="test-email" type="email" value={to} placeholder="you@example.com" autoFocus
            onChange={(e) => setTo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void send(); }}
          />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X className="mr-1 h-4 w-4" />Cancel</Button>
          <Button disabled={!to.trim() || sending} onClick={() => void send()}>
            <Send className="mr-1 h-4 w-4" />{sending ? 'Sending…' : 'Send'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
