import { Badge } from '@/components/core/ui/badge';
import { cn } from '@/lib/utils';

/** The meta title and description, ABOVE the article. */
const META_TITLE_MAX = 60;

const META_DESCRIPTION_MAX = 155;

function MetaField({ label, value, max, hint }: {
  label: string;
  value: string | null;
  max: number;
  hint: string;
}) {
  const len = value?.length ?? 0;
  const over = len > max;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {value
          ? (
            <span className={cn(
              'text-[11px] tabular-nums',
              over ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground',
            )}>
              {len}/{max}{over ? ' — will be truncated' : ''}
            </span>
          )
          : <Badge variant="warning" className="text-[10px]">Missing</Badge>}
      </div>
      {value
        ? <p className="text-sm mt-0.5">{value}</p>
        : <p className="text-sm mt-0.5 text-muted-foreground italic">{hint}</p>}
    </div>
  );
}

export function SearchAppearance({ metaTitle, metaDescription, slug }: {
  metaTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
}) {
  return (
    <div className="mb-4 rounded-lg border border-hairline bg-surface-sunken p-3 space-y-2.5">
      <p className="text-xs font-semibold">Search appearance</p>
      <MetaField
        label="Meta Title"
        value={metaTitle}
        max={META_TITLE_MAX}
        hint="No meta title — search engines will invent one from the page."
      />
      <MetaField
        label="Meta Description"
        value={metaDescription}
        max={META_DESCRIPTION_MAX}
        hint="No meta description — search engines will pull an arbitrary sentence from the body instead."
      />
      {slug && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">URL</p>
          <p className="text-sm mt-0.5 font-mono text-[12px] break-all">/{slug.replace(/^\/+/, '')}</p>
        </div>
      )}
    </div>
  );
}
