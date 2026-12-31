import { useState, useMemo } from 'react';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Loader2, Plus } from 'lucide-react';
import type { BriefData, ArticleSection } from '@/components/features/ai/seo-article/articleTypes';

/** Put a new question into the article's FAQ section. */
function AddFaqControl({ onAdd }: {
  onAdd: (question: string, answer: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!question.trim() || busy) return;
    setBusy(true);
    try {
      if (await onAdd(question.trim(), answer.trim())) {
        setQuestion('');
        setAnswer('');
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setOpen(true)}>
        <Plus className="h-3.5 w-3.5" />
        Add a Question
      </Button>
    );
  }

  return (
    <div className="rounded-lg border border-hairline bg-surface-sunken p-3 space-y-2">
      <Input
        autoFocus
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="The question, as someone would search it"
        className="h-9"
      />
      <Textarea
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        placeholder="Answer (optional) — leave blank and it is written for you, 40-60 words, about 2-3 credits"
        rows={3}
        className="text-sm"
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          Goes into the article's FAQ section and its FAQ schema. Revertible.
        </p>
        <div className="flex shrink-0 gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button size="sm" onClick={submit} disabled={busy || !question.trim()} className="gap-1.5">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {busy ? 'Adding' : answer.trim() ? 'Add' : 'Write & Add'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function BriefTab({ data, onAddFaq }: {
  data: BriefData;
  onAddFaq?: (question: string, answer: string) => Promise<boolean>;
}) {
  // Flatten sections into outline items for rendering
  const outlineItems = useMemo(() => {
    const items: { level: number; text: string }[] = [];
    const headingToLevel = (h: string) => parseInt(h.replace('h', ''), 10) || 2;
    const flatten = (sections: ArticleSection[]) => {
      for (const section of sections) {
        items.push({ level: headingToLevel(section.headingLevel), text: section.heading });
        if (section.subsections?.length) {
          flatten(section.subsections);
        }
      }
    };
    if (data.outline) flatten(data.outline);
    return items;
  }, [data.outline]);

  // Convert generalInstructions object to array for rendering
  const instructions = useMemo(() => {
    if (!data.generalInstructions) return [];
    const gi = data.generalInstructions;
    return [
      { label: 'Target Images', value: gi.targetImages },
      { label: 'Target Word Count', value: gi.targetWordCount },
      { label: 'Target Headings', value: gi.targetHeadings },
    ].filter((inst) => inst.value);
  }, [data.generalInstructions]);

  return (
    <div className="space-y-6">
      {/* Instructions */}
      {instructions.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">General Instructions</h3>
          <div className="space-y-2">
            {instructions.map((inst, i) => (
              <div key={i} className="flex gap-2 text-sm">
                <span className="font-medium text-muted-foreground min-w-[140px]">{inst.label}:</span>
                <span>{inst.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Outline */}
      {outlineItems.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">Content Outline</h3>
          <div className="space-y-1 border rounded-lg p-3">
            {outlineItems.map((item, i) => (
              <div key={i} className="flex items-start gap-2" style={{ paddingLeft: `${(item.level - 1) * 16}px` }}>
                <span className="text-xs text-muted-foreground font-mono min-w-[24px]">H{item.level}</span>
                <span className="text-sm">{item.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* FAQ Questions. Rendered even when there are none: "no FAQ yet" plus the way to add
          one beats an absent section, which reads as a surface that does not exist. */}
      <div>
        <h3 className="text-sm font-semibold mb-3">FAQ Questions</h3>
        {data.faqQuestions?.length > 0 ? (
          <ul className="space-y-1">
            {data.faqQuestions.map((q, i) => (
              <li key={i} className="text-sm text-muted-foreground flex items-start gap-2">
                <span className="text-blue-700 dark:text-blue-400 mt-0.5">Q:</span>
                <span>{typeof q === 'string' ? q : q.question}</span>
              </li>
            ))}
          </ul>
        ) : (
          // Deliberately not "no FAQ entries yet": a sentence about absence with the control
          // beneath it is a dead end followed by a way out. Say what the section is for, once.
          <p className="text-sm text-muted-foreground">
            Add the questions buyers actually ask — each one goes into the article's FAQ section
            and its FAQ schema, which is what a rich result is built from.
          </p>
        )}
        {onAddFaq && <div className="mt-3"><AddFaqControl onAdd={onAddFaq} /></div>}
      </div>

      {/* Key Terms */}
      {data.keyTerms?.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-3">Key Terms to Include</h3>
          <div className="flex flex-wrap gap-1.5">
            {data.keyTerms.map((term, i) => (
              <Badge key={i} variant="outline" className="text-xs">
                {term}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
