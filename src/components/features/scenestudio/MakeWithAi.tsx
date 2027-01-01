import React, { useId, useState } from 'react';
import { Lightbulb, Loader2, Plus, WandSparkles, X } from 'lucide-react';

import type { LibraryOption } from '@/components/features/scenestudio/LibraryFind';
import { creditsLabel } from '@/components/features/scenestudio/editor/useObjectModels';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { Button } from '@/components/core/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/core/ui/select';
import { Textarea } from '@/components/core/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { objectKindLabel } from '@/lib/scene/sceneLabels';
import { DESCRIBABLE_KINDS, SCENE_OBJECT_KINDS } from '@/lib/scene/sceneReadSchema';
import { sceneLibraryService } from '@/services/sceneLibraryService';
import { getErrorMessage } from '@/utils/errorText';

export interface NewPiece { description: string; kind: string; roomId: string; width_mm: number; depth_mm: number; height_mm: number }

interface Props {
  floorPlanId: string;
  credits: { described: number | null; texture: number | null };
  add?: { rooms: Array<{ id: string; name: string }>; roomId: string | null; onMake(piece: NewPiece): Promise<boolean> };
  piece?: { label: string; described?: string; made: boolean; width_mm: number; depth_mm: number; height_mm: number; onMake(description: string): Promise<boolean> };
  surfaces: LibraryOption[];
  onApplied(): Promise<void> | void;
  onClose?(): void;
  onNew?(): void;
}

interface Example { name: string; text: string; kind?: string; size?: string[] }
const PIECE_EXAMPLES: Example[] = [
  { name: 'Radiator', kind: 'radiator', size: ['60', '11', '180'], text: 'Tall vertical radiator with eight flat white steel bars' },
  { name: 'Wardrobe', kind: 'wardrobe', size: ['120', '60', '220'], text: 'White wardrobe with two panelled doors over two drawers, brass knobs' },
  { name: 'Planter', kind: 'planter', size: ['40', '40', '50'], text: 'Square grey concrete planter box with a thin black metal base, empty' },
];
const MATERIAL_EXAMPLES: Example[] = [
  { name: 'Green Stone', text: 'Dark green stone with thin white veins' },
  { name: 'Warm Plaster', text: 'Warm beige hand-trowelled plaster, matt' },
  { name: 'Smoked Wood', text: 'Dark smoked wood planks with fine straight grain' },
];
const KINDS = SCENE_OBJECT_KINDS.filter((k) => DESCRIBABLE_KINDS.has(k));

export const MakeWithAi: React.FC<Props> = ({ floorPlanId, credits, add, piece, surfaces, onApplied, onClose, onNew }) => {
  const uid = useId();
  const { toast } = useToast();
  const canPiece = !!add || !!piece;
  const [mode, setMode] = useState<'piece' | 'material'>(canPiece ? 'piece' : 'material');
  const [words, setWords] = useState<{ piece: string | null; material: string }>({ piece: null, material: '' });
  const [kind, setKind] = useState('other');
  const [size, setSize] = useState(['', '', '']);
  const [roomId, setRoomId] = useState(add?.roomId ?? '');
  const [where, setWhere] = useState(0);
  const [busy, setBusy] = useState(false);

  const making = canPiece && (mode === 'piece' || !surfaces.length) ? 'piece' : 'material';
  const typed = words[making] ?? piece?.described ?? '';
  const text = typed.trim();
  const mm = size.map((v) => Math.round(Number(v.replace(',', '.')) * 10));
  const sized = making === 'material' || !!piece || mm.every((v) => v >= 20 && v <= 20000);
  const room = add?.rooms.find((r) => r.id === roomId) ?? add?.rooms[0];
  const target = surfaces[Math.min(where, surfaces.length - 1)];
  const price = making === 'piece' ? credits.described : credits.texture;
  const missing = price == null ? 'The price could not be read. Open the room again.'
    : text.length < 3 ? 'First describe it, or press an example.'
      : !sized ? 'Fill in the width, depth and height (2 cm to 20 m).' : null;

  const make = async () => {
    if (missing || busy) return;
    setBusy(true);
    try {
      if (making === 'piece') {
        if (piece) await piece.onMake(text);
        else if (add && room) await add.onMake({ description: text, kind, roomId: room.id, width_mm: mm[0], depth_mm: mm[1], height_mm: mm[2] });
      } else if (target) {
        const res = await sceneLibraryService.make(floorPlanId, target.target, text);
        await onApplied();
        toast({ title: `${res.asset?.label ?? 'The material'} is in the room`, description: res.charged ? `${res.credits_used} credits used. It is kept, so the same words are free next time.` : 'Made before, so nothing was charged.' });
      }
    } catch (e) { toast({ title: 'It could not be made', description: getErrorMessage(e), variant: 'destructive' }); }
    finally { setBusy(false); }
  };

  if (!canPiece && !surfaces.length) return null;
  const examples = making === 'piece' ? (piece ? [] : PIECE_EXAMPLES) : MATERIAL_EXAMPLES;
  return (
    <Card id="make-with-ai">
      <CardHeader className="space-y-1 pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5"><WandSparkles className="h-4 w-4" />Make with AI</CardTitle>
          {onClose && <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="Close Make with AI" onClick={onClose}><X className="h-4 w-4" /></Button>}
        </div>
        <p className="text-xs text-muted-foreground">
          {piece ? `Describe how ${piece.label} should look, or a material for it.` : canPiece ? 'Not in your catalogue or the library? Describe it and it is made for this room.' : 'Describe a material and it is made and laid here.'}
        </p>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        {canPiece && surfaces.length > 0 && (
          <HubSegmented aria-label="What to make" value={making} onChange={setMode} className="w-full"
            options={[{ value: 'piece', label: piece ? 'The Piece' : 'A Piece' }, { value: 'material', label: 'A Material' }]} />
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${uid}-words`} className="text-xs">1. Describe It</Label>
          <Textarea id={`${uid}-words`} rows={3} maxLength={making === 'piece' ? 600 : 200} value={typed} onChange={(e) => setWords({ ...words, [making]: e.target.value })}
            placeholder={making === 'piece' ? 'Shape, parts, colours and materials' : 'Colour, pattern and finish'} />
          {examples.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-muted-foreground">Try:</span>
              {examples.map((x) => (
                <Button key={x.name} size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" onClick={() => {
                  setWords({ ...words, [making]: x.text });
                  if (x.kind && x.size) { setKind(x.kind); setSize(x.size); }
                }}><Lightbulb className="h-3 w-3" />{x.name}</Button>
              ))}
            </div>
          )}
        </div>
        {making === 'material' ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-where`} className="text-xs">2. Where It Goes</Label>
            <Select value={String(Math.min(where, surfaces.length - 1))} onValueChange={(v) => setWhere(Number(v))}>
              <SelectTrigger id={`${uid}-where`} className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>{surfaces.map((s, i) => <SelectItem key={s.label} value={String(i)}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        ) : piece ? (
          <p><span className="font-medium">2. Size: </span>{[piece.width_mm, piece.depth_mm, piece.height_mm].map((v) => Math.round(v / 10)).join(' × ')} cm, as set above.</p>
        ) : (
          <>
            <div className="space-y-1.5">
              <span className="font-medium">2. Size in cm</span>
              <div className="grid grid-cols-3 gap-1.5">
                {['Width', 'Depth', 'Height'].map((n, i) => (
                  <div key={n} className="space-y-1">
                    <Label htmlFor={`${uid}-${n}`} className="text-xs text-muted-foreground">{n}</Label>
                    <Input id={`${uid}-${n}`} className="h-9" inputMode="decimal" value={size[i]} onChange={(e) => setSize(size.map((v, k) => (k === i ? e.target.value.replace(/[^0-9.,]/g, '') : v)))} />
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-kind`} className="text-xs">3. What It Is</Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger id={`${uid}-kind`} className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{objectKindLabel(k)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {add!.rooms.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor={`${uid}-room`} className="text-xs">4. Which Room</Label>
                <Select value={room?.id} onValueChange={setRoomId}>
                  <SelectTrigger id={`${uid}-room`} className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>{add!.rooms.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
          </>
        )}
        <Button className="w-full gap-1.5" variant="secondary" disabled={!!missing || busy} onClick={() => void make()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
          {busy ? 'Making It…' : `${making === 'material' ? 'Make This Material' : piece?.made ? 'Make It Again' : 'Make This Piece'}${creditsLabel(price)}`}
        </Button>
        {missing ? <p>{missing}</p> : (
          <p className="text-muted-foreground">
            {making === 'piece' ? 'It appears in the room in about a minute.' : 'It is laid in about 15 seconds.'} It is checked first; if it does not match your words, your credits come back.
          </p>
        )}
        {making === 'piece' && <p className="text-muted-foreground">Works for straight and round shapes. For a sofa, a plant or anything carved, use the free library or Make 3D.</p>}
        {onNew && <Button size="sm" variant="ghost" className="h-8 w-full gap-1.5 text-xs" onClick={onNew}><Plus className="h-3.5 w-3.5" />Make a New Piece Instead</Button>}
      </CardContent>
    </Card>
  );
};
