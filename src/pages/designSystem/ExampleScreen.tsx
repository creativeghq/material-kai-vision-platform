import React from 'react';
import { BellRing, CalendarPlus, Check, Clock, Eye, FileText, Layers, Lightbulb, List, Plus, Send } from 'lucide-react';

import { SectionHeader } from '@/components/shared/SectionHeader';
import { Badge } from '@/components/core/ui/badge';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/core/ui/table';
import { HubIconTile, HubSegmented } from '@/components/core/hub';
import { formatMoney } from '@/utils/decimal';

const money = (n: number) => formatMoney(n, 'EUR', { decimals: 0, maxDecimals: 0 });

const QUOTES = [
  { name: 'Fern Studio', what: 'Oak planks, 74 m²', items: 3, status: 'Opened once', tone: 'warning', expires: 'Tomorrow', value: 5600 },
  { name: 'Olive Court', what: 'Marble stairs, 18 steps', items: 4, status: 'Opened 3 times', tone: 'warning', expires: '16 January', value: 4200 },
  { name: 'Harbour Clinic', what: 'Slate reception, 52 m²', items: 5, status: 'Not opened', tone: 'warning', expires: '19 January', value: 7900 },
  { name: 'Garden House', what: 'Travertine path, 20 m²', items: 2, status: 'Accepted', tone: 'success', expires: '26 January', value: 3300 },
] as const;

const TRAIL = [
  { icon: Send, label: 'Sent', value: '30 December' },
  { icon: Eye, label: 'Opened', value: '4 January, 2 minutes' },
  { icon: BellRing, label: 'Reminder', value: 'None yet' },
] as const;

/** One finished screen, so a page being restyled has something whole to match. Sample data only. */
export const ExampleScreen: React.FC = () => {
  const [view, setView] = React.useState<'waiting' | 'accepted' | 'all'>('all');
  const rows = QUOTES.filter((q) => view === 'all' || (view === 'accepted') === (q.tone === 'success'));
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="min-w-0">
        <SectionHeader
          icon={FileText}
          title="Quotes Waiting for an Answer"
          actions={
            <HubSegmented
              aria-label="Which quotes"
              value={view}
              onChange={setView}
              options={[
                { value: 'all', label: <><List className="h-4 w-4" /> All</> },
                { value: 'waiting', label: <><Clock className="h-4 w-4" /> Waiting</> },
                { value: 'accepted', label: <><Check className="h-4 w-4" /> Accepted</> },
              ]}
            />
          }
        />
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quote</TableHead>
                <TableHead className="hidden md:table-cell">Items</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden sm:table-cell">Expires</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((q) => (
                <TableRow key={q.name}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <HubIconTile icon={Layers} className="hidden sm:flex" />
                      <span className="min-w-0">
                        <span className="block font-medium">{q.name}</span>
                        <span className="block text-xs text-muted-foreground">{q.what}</span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{q.items}</TableCell>
                  <TableCell><Badge variant={q.tone}>{q.status}</Badge></TableCell>
                  <TableCell className="hidden sm:table-cell">{q.expires}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{money(q.value)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </section>

      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-xs text-muted-foreground">Q-112</p>
            <h3 className="text-2xl font-medium tracking-tight">Fern Studio</h3>
            <p className="text-sm text-muted-foreground">Oak planks, 74 m²</p>
          </div>
          <p className="text-3xl font-medium tabular-nums tracking-tight">{money(5600)}</p>
          <dl>
            {TRAIL.map(({ icon: Icon, label, value }) => (
              <div key={label} className="flex items-center justify-between gap-3 border-t border-hairline py-2.5 text-sm">
                <dt className="flex items-center gap-2"><Icon className="h-4 w-4" aria-hidden="true" /> {label}</dt>
                <dd className="text-right text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="flex gap-2.5 rounded-lg bg-primary/15 px-4 py-3 text-sm">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            It runs out tomorrow and they have been quiet for a week.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button><CalendarPlus /> Extend a week</Button>
            <Button variant="outline"><Plus /> Add item</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
