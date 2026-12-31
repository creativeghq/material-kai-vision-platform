import React, { useState } from 'react';
import { Mail, Save, Send } from 'lucide-react';
import { Button } from '@/components/core/ui/button';
import { FormField, FormGrid } from '@/components/core/ui/form-layout';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { PageHeader } from '@/components/shared/PageHeader';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { getErrorMessage } from '@/utils/errorText';
import { EmailHtmlPreview } from './EmailHtmlPreview';
import { HtmlFileButton } from './HtmlFileButton';
import { TemplateTestDialog } from './TemplateTestDialog';

export interface HtmlTemplate {
  id: string; name: string; subject_template: string | null; preview_text: string | null; html_template: string | null;
}

/** A template that is HTML and has no visual design. The visual builder would open it empty and save over it. */
export const TemplateHtmlEditor: React.FC<{
  template: HtmlTemplate; backPath: string; workspaceId: string | null; marketing?: boolean;
}> = ({ template, backPath, workspaceId, marketing }) => {
  const [subject, setSubject] = useState(template.subject_template ?? '');
  const [previewText, setPreviewText] = useState(template.preview_text ?? '');
  const [html, setHtml] = useState(template.html_template ?? '');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const { toast } = useToast();

  const save = async () => {
    setSaving(true);
    try {
      const { error } = await supabase.from('email_templates').update({
        subject_template: subject,
        preview_text: previewText,
        html_template: html,
        is_active: true,
        updated_at: new Date().toISOString(),
      }).eq('id', template.id);
      if (error) throw error;
      toast({ title: 'Template saved' });
    } catch (err) {
      toast({ title: 'Template not saved', description: getErrorMessage(err), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen">
      <PageHeader
        title={template.name}
        icon={Mail}
        breadcrumbs={[{ label: 'Templates', to: backPath }, { label: template.name }]}
        actions={
          <>
            <HtmlFileButton onHtml={(next) => setHtml(next)} />
            <Button variant="outline" size="sm" disabled={!html.trim()} onClick={() => setTesting(true)}><Send className="mr-1.5 h-4 w-4" />Send Test</Button>
            <Button size="sm" disabled={saving || !html.trim()} onClick={() => void save()}>
              <Save className="mr-1.5 h-4 w-4" />{saving ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-4 sm:p-6">
        <FormGrid>
          <FormField label="Subject" htmlFor="subject">
            <Input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </FormField>
          <FormField label="Preview Text" htmlFor="preview-text" optional>
            <Input id="preview-text" value={previewText} maxLength={150} onChange={(e) => setPreviewText(e.target.value)} />
          </FormField>
        </FormGrid>
        <div className="grid gap-4 xl:grid-cols-2">
          <FormField
            label="HTML" htmlFor="template-html"
            hint='A complete page (<html>…) is sent exactly as it is. Anything less is placed inside your email design, where class="mk-btn" makes a link a button.'
          >
            <Textarea
              id="template-html" value={html} onChange={(e) => setHtml(e.target.value)} spellCheck={false}
              className="min-h-[640px] font-mono text-xs"
            />
          </FormField>
          <EmailHtmlPreview workspaceId={workspaceId} sampleHtml={html} height={640} />
        </div>
      </div>
      {testing && (
        <TemplateTestDialog
          template={template} subject={subject} workspaceId={workspaceId} marketing={marketing}
          getHtml={async () => html} onClose={() => setTesting(false)}
        />
      )}
    </div>
  );
};
