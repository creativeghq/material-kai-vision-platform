import { useMemo, useState } from 'react';
import { Layers, X } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/core/ui/table';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { PieceDrawing } from './PieceDrawing';
import { SkuTableBody } from './SkuTableCard';
import { type SkuTable, formatCell, headerLabel, normaliseLabel } from './productSkuTable';
import {
  type ProductRange, type RangeColour, type RangePhoto, groupRange, rangeColours, rangePieces,
} from './productRange';

type View = 'colours' | 'sizes' | 'decors' | 'pieces' | 'codes';

function Swatch({ hex }: { hex?: string | null }) {
  if (!hex) return null;
  return <span aria-hidden className="h-3.5 w-3.5 shrink-0 rounded-sm border border-hairline" style={{ backgroundColor: hex }} />;
}

function ColourTile({ colour, onPick }: { colour: RangeColour; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`Show the sizes of ${colour.name}`}
      className="panel-interactive flex flex-col justify-start overflow-hidden rounded-lg border border-hairline bg-card text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="block aspect-[4/3] w-full bg-surface-sunken" style={colour.hex ? { backgroundColor: colour.hex } : undefined}>
        {colour.photo && <img src={colour.photo} alt="" loading="lazy" className="h-full w-full object-cover" />}
      </span>
      <span className="block space-y-0.5 p-3">
        <span className="flex items-center gap-2 text-sm font-semibold"><Swatch hex={colour.hex} />{colour.name}</span>
        <span className="block text-xs text-muted-foreground">{colour.sizes.join(', ')}</span>
        {colour.finishes.length > 0 && <span className="block text-xs text-muted-foreground">{colour.finishes.join(', ')}</span>}
      </span>
    </button>
  );
}

function GroupTable({ table, colour, hexByName }: { table: SkuTable; colour: string; hexByName: Record<string, string> }) {
  const grouped = useMemo(() => groupRange(table, colour), [table, colour]);
  if (grouped.groups.length === 0) {
    return <p className="text-sm text-muted-foreground">{`Nothing here is listed in ${colour}.`}</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {grouped.columns.map(c => <TableHead key={c.index}>{headerLabel(c.header)}</TableHead>)}
          {grouped.hasColours && <TableHead>Colours</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {grouped.groups.map((g, i) => (
          <TableRow key={`${table.id}-${i}`}>
            {grouped.columns.map((c, j) => (
              <TableCell key={c.index} className={j === 0 ? 'whitespace-nowrap font-semibold' : 'whitespace-nowrap'}>{formatCell(g.cells[j])}</TableCell>
            ))}
            {grouped.hasColours && (
              <TableCell>
                <span className="flex min-w-[12rem] flex-wrap gap-x-4 gap-y-1">
                  {g.colours.length === 0 ? '—' : g.colours.map(name => (
                    <span key={name} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <Swatch hex={hexByName[normaliseLabel(name)]} />{name}
                    </span>
                  ))}
                </span>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PieceCards({ table }: { table: SkuTable }) {
  const pieces = useMemo(() => rangePieces(table), [table]);
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {pieces.map(p => (
        <li key={`${p.name}-${p.size}`} className="flex items-center gap-4 rounded-lg border border-hairline p-3">
          <PieceDrawing name={p.name} className="h-14 w-14 shrink-0 text-[hsl(var(--accent-text))]" />
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-semibold">{p.name}</p>
            {p.size && <p className="text-xs text-muted-foreground">{/^[\d.,x×\s]+$/.test(p.size) ? `${p.size} cm` : p.size}</p>}
            {p.colours.length > 0 && <p className="text-xs text-muted-foreground">{`Colours: ${p.colours.join(', ')}`}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ProductRangeCard({ range, hexByName, photos, colours: known }: {
  range: ProductRange; hexByName: Record<string, string>; photos: RangePhoto[]; colours: string[];
}) {
  const [view, setView] = useState<View>('colours');
  const [colour, setColour] = useState('');
  const colours = useMemo(
    () => rangeColours([...range.items, ...range.decors], hexByName, photos, known),
    [range, hexByName, photos, known],
  );
  const coded = [...range.items, ...range.decors, ...range.pieces];
  const shown: Record<View, SkuTable[]> = {
    colours: [], sizes: range.items, decors: range.decors, pieces: range.pieces, codes: coded,
  };
  const options = [
    { value: 'colours' as const, label: `Colours (${colours.length})` },
    { value: 'sizes' as const, label: 'Sizes & Finishes' },
    ...(range.decors.length > 0 ? [{ value: 'decors' as const, label: 'Decors' }] : []),
    ...(range.pieces.length > 0 ? [{ value: 'pieces' as const, label: 'Special Pieces', title: 'Steps, skirting, trims and mosaics' }] : []),
    { value: 'codes' as const, label: 'Item Codes' },
  ];
  const narrows = view === 'sizes' || view === 'decors';

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle className="flex items-center gap-2"><Layers className="h-4 w-4" />Range</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <div className="max-w-full overflow-x-auto">
            <HubSegmented aria-label="Part of the range" options={options} value={view} onChange={setView} />
          </div>
          {narrows && colour && (
            <Button variant="outline" size="sm" onClick={() => setColour('')}><X />{`Only ${colour}`}</Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {view === 'colours' && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {colours.map(c => (
              <ColourTile key={c.name} colour={c} onPick={() => { setColour(c.name); setView('sizes'); }} />
            ))}
          </div>
        )}
        {shown[view].map(t => (
          <div key={`${view}-${t.id}`} className="space-y-3">
            {shown[view].length > 1 && <p className="text-sm font-semibold">{t.title}</p>}
            {view === 'codes'
              ? <SkuTableBody table={t} hexByName={hexByName} />
              : view === 'pieces' ? <PieceCards table={t} /> : <GroupTable table={t} colour={narrows ? colour : ''} hexByName={hexByName} />}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
