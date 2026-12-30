import { runInBackground } from './background.ts';
import type { ClassifierVerdict } from './classifier-outcomes.ts';

type Db = any;

export const JUDGE_TASK = 'classifier_judge';

export interface JudgeAnswer {
  verdict: string;
  confidence: number;
}

/** A stronger model answers the same question blind; the rate, model and cap come from the database. */
export function judgeVerdict(db: Db, v: ClassifierVerdict | null, ask: (model: string) => Promise<JudgeAnswer>): void {
  if (!v || !v.workspace_id) return;
  runInBackground(judge(db, v, ask), JUDGE_TASK);
}

async function judge(db: Db, v: ClassifierVerdict, ask: (model: string) => Promise<JudgeAnswer>): Promise<void> {
  const { data: plan, error } = await db.rpc('classifier_judge_sample_rate', { p_classifier: v.classifier, p_confidence: v.model_confidence });
  if (error) {
    console.warn(`[classifier-judge] ${v.classifier}: no sample rate: ${error.message}`);
    return;
  }
  const rate = Number(plan?.rate);
  const model = typeof plan?.model === 'string' ? plan.model : '';
  if (!(rate > 0) || !model || Math.random() >= rate) return;

  const judgedAt = new Date().toISOString();
  let patch: Record<string, unknown>;
  try {
    const a = await ask(model);
    if (!v.inputs.options.includes(a.verdict)) throw new Error(`the judge answered "${a.verdict}", which is not an option`);
    patch = {
      judge_verdict: a.verdict,
      judge_confidence: Number.isFinite(a.confidence) ? Math.min(1, Math.max(0, a.confidence)) : null,
      judge_model: model, judged_at: judgedAt, judge_error: null,
    };
  } catch (e) {
    patch = { judge_model: model, judged_at: judgedAt, judge_error: (e instanceof Error ? e.message : String(e)).slice(0, 500) };
  }
  const { error: saveErr } = await db.from('classifier_outcomes').update(patch)
    .eq('classifier', v.classifier).eq('subject_ref', v.subject_ref).eq('verdict_at', v.verdict_at);
  if (saveErr) console.warn(`[classifier-judge] ${v.classifier}: judgement not saved: ${saveErr.message}`);
}
