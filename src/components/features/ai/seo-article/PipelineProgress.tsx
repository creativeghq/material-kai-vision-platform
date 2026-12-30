import React from 'react';
import { Progress } from '@/components/core/ui/progress';
import { CheckCircle2, Circle, Loader2 } from 'lucide-react';

const PIPELINE_STAGES: { key: string; label: string }[] = [
  { key: 'research', label: 'Research' },
  { key: 'plan', label: 'Planning' },
  { key: 'write', label: 'Writing' },
  { key: 'analyze', label: 'Analyzing' },
  { key: 'done', label: 'Done' },
];

export function PipelineProgress({ currentStage, progress, status }: { currentStage: string | null; progress: number; status: string }) {
  const currentIndex = PIPELINE_STAGES.findIndex((s) => s.key === currentStage);

  return (
    <div className="space-y-4">
      {/* Stage indicators */}
      <div className="flex items-center justify-between">
        {PIPELINE_STAGES.map((stage, i) => {
          const isCompleted = currentIndex > i || status === 'completed';
          const isCurrent = currentIndex === i && status !== 'completed' && status !== 'failed';

          return (
            <React.Fragment key={stage.key}>
              <div className="flex flex-col items-center gap-1">
                {isCompleted ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
                ) : isCurrent ? (
                  <Loader2 className="w-6 h-6 text-blue-700 dark:text-blue-400 animate-spin" />
                ) : (
                  <Circle className="w-6 h-6 text-muted-foreground/30" />
                )}
                <span className={`text-xs ${isCurrent ? 'text-blue-700 dark:text-blue-400 font-medium' : isCompleted ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground/50'}`}>
                  {stage.label}
                </span>
              </div>
              {i < PIPELINE_STAGES.length - 1 && (
                <div className={`flex-1 h-0.5 mx-2 ${isCompleted ? 'bg-green-500' : 'bg-muted-foreground/20'}`} />
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Progress bar */}
      <div className="space-y-1">
        <Progress value={progress} className="h-2" />
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>
            {status === 'failed' ? 'Failed' : status === 'completed' ? 'Complete' : `${progress}%`}
          </span>
          <span>
            {currentStage === 'research' && 'Researching keywords with DataForSEO...'}
            {currentStage === 'plan' && 'Planning article structure with Gemini...'}
            {currentStage === 'write' && 'Writing article with Claude Opus...'}
            {currentStage === 'analyze' && 'Analyzing content quality...'}
            {currentStage === 'finalize' && 'Finalizing report...'}
            {currentStage === 'done' && 'Complete!'}
          </span>
        </div>
      </div>
    </div>
  );
}
