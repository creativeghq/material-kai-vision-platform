
/** Score tones, written as light/dark PAIRS and measured, not chosen. */
const SCORE_TONES = {
  good: {
    text: 'text-emerald-700 dark:text-emerald-400',
    ring: 'border-emerald-700 dark:border-emerald-400',
    tint: 'bg-emerald-500/10',
  },
  fair: {
    text: 'text-amber-800 dark:text-amber-400',
    ring: 'border-amber-800 dark:border-amber-400',
    tint: 'bg-amber-500/10',
  },
  poor: {
    text: 'text-red-700 dark:text-red-400',
    ring: 'border-red-700 dark:border-red-400',
    tint: 'bg-red-500/10',
  },
} as const;

export function scoreTone(score: number) {
  return score >= 80 ? SCORE_TONES.good : score >= 60 ? SCORE_TONES.fair : SCORE_TONES.poor;
}

export function ScoreGauge({ score, label, size = 'lg' }: { score: number; label: string; size?: 'sm' | 'lg' }) {
  const tone = scoreTone(score);
  const dims = size === 'lg' ? 'w-24 h-24' : 'w-16 h-16';
  const textSize = size === 'lg' ? 'text-3xl' : 'text-xl';

  return (
    <div className="flex flex-col items-center gap-1">
      <div className={`${dims} ${tone.tint} rounded-full flex items-center justify-center border-2 ${tone.ring}`}>
        <span className={`${textSize} font-bold tabular-nums ${tone.text}`}>{score}</span>
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}
