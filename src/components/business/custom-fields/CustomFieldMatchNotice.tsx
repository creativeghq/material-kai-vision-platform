import React from 'react';
import { AlertTriangle } from 'lucide-react';

/** Says when a server-side custom-field filter could not be applied in full, instead of a silently short list. */
export const CustomFieldMatchNotice: React.FC<{ match: { truncated: boolean; failed: boolean }; noun: string }> = ({ match, noun }) => {
  if (!match.failed && !match.truncated) return null;
  return (
    <p className="flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      {match.failed
        ? `The custom field filter could not be applied, so no ${noun} are shown. Try again or clear it.`
        : `The custom field filter matched more than 1,000 ${noun}; only the first 1,000 are listed. Narrow it to see the rest.`}
    </p>
  );
};
