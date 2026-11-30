import React from 'react';

import { cn } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';

/** A custom field as the server projected it for a customer-facing surface (custom_fields_for_surface). */
export interface SurfaceField { key: string; label: string; value: string }

/** Label/value pairs, already formatted by the server; renders nothing when there are none. */
export const CustomFieldFactList: React.FC<{ fields: SurfaceField[] | null | undefined; className?: string }> = ({ fields, className }) => {
  if (!fields?.length) return null;
  return (
    <dl className={cn('grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2', className)}>
      {fields.map((f) => (
        <div key={f.key} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{f.label}</dt>
          <dd className="whitespace-pre-line break-words">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
};

export const CustomFieldFactsCard: React.FC<{ fields: SurfaceField[] | null | undefined; title?: string; className?: string }> = ({ fields, title = 'Details', className }) => {
  if (!fields?.length) return null;
  return (
    <Card className={className}>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent><CustomFieldFactList fields={fields} /></CardContent>
    </Card>
  );
};
