import React, { useState } from 'react';
import { Check, Loader2, Send } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { LayoutThumb } from '@/components/features/scenestudio/LayoutThumb';
import { designedLook, pickedChoices, priceOf, type ChoiceGroup, type Design, type Picked, type SceneChoice } from '@/lib/scene/clientChoices';
import { cn } from '@/lib/utils';
import type { PlanRoom } from '@/lib/scene/sceneGeometry';
import type { SceneProduct } from '@/services/sceneStudioService';
import { formatMoney } from '@/utils/decimal';

export type SendChoices = (choiceIds: string[], name: string) => Promise<void>;

export interface TourChoices {
  groups: ChoiceGroup[];
  picked: Picked;
  design: Design & { rooms: PlanRoom[] };
  products: Record<string, SceneProduct>;
  pick(key: string, id: string | null): void;
  send: SendChoices;
}

const signed = (amount: number, currency: string) => `${amount > 0 ? '+' : ''}${formatMoney(amount, currency)}`;

const Option: React.FC<{ label: string; detail?: string; hex: string | null; photo?: string | null; picture?: React.ReactNode; active: boolean; onClick(): void }> = ({ label, detail, hex, photo, picture, active, onClick }) => (
  <button type="button" aria-pressed={active} onClick={onClick}
    className={cn('flex min-h-11 w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', active ? 'bg-primary/15' : 'hover:bg-surface-hover')}>
    {picture ?? <span className="h-8 w-8 shrink-0 overflow-hidden rounded-sm border border-hairline bg-surface-sunken" style={hex ? { backgroundColor: hex } : undefined}>
      {!hex && photo && <img src={photo} alt="" className="h-full w-full object-cover" />}
    </span>}
    <span className="min-w-0 flex-1"><span className="block truncate">{label}</span>{detail && <span className="block text-xs tabular-nums text-muted-foreground">{detail}</span>}</span>
    {active && <Check className="h-4 w-4 shrink-0 text-primary" />}
  </button>
);

export const ChoicesPanel: React.FC<{ choices: TourChoices; roomId: string | undefined; className?: string }> = ({ choices, roomId, className }) => {
  const { groups, picked, design, products, pick, send } = choices;
  const [name, setName] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const shown = roomId ? groups.filter((g) => g.roomId === roomId) : groups;
  const list = pickedChoices(groups, picked);
  const price = priceOf(list);
  const photoOf = (id: string | null | undefined) => (id ? products[id]?.imageUrl ?? null : null);
  const change = (key: string, id: string | null) => { setState('idle'); setError(null); pick(key, id); };
  const submit = async () => {
    setState('sending');
    setError(null);
    try { await send(list.map((c) => c.id), name.trim()); setState('sent'); }
    catch (e) { setState('idle'); setError(e instanceof Error ? e.message : 'Your choices could not be sent. Please try again.'); }
  };
  return (
    <section aria-label="Your Choices" className={className}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {shown.length === 0 && <p className="text-sm text-muted-foreground">There is nothing to choose in this room. Pick Whole Home to see every choice.</p>}
        {shown.map((g) => {
          const base = designedLook(g.options[0], design);
          const room = g.options[0].layout ? design.rooms.find((r) => r.id === g.roomId) : undefined;
          const picture = (o: SceneChoice | null) => room && <LayoutThumb outline={room.outline} roomId={room.id} objects={design.objects} layout={o?.layout ?? null} className="h-16 w-16" />;
          return (
            <div key={g.key}>
              <h3 className="mb-1 px-2 text-xs font-medium text-muted-foreground">{g.title}</h3>
              <Option label="As Designed" hex={base?.colour_hex ?? null} photo={photoOf(base?.product_id)} picture={picture(null)} active={!picked[g.key]} onClick={() => change(g.key, null)} />
              {g.options.map((o) => (
                <Option key={o.id} label={o.label} detail={o.price_delta != null ? signed(o.price_delta, o.currency) : undefined}
                  hex={o.colour_hex} photo={photoOf(o.product_id)} picture={picture(o)} active={picked[g.key] === o.id} onClick={() => change(g.key, o.id)} />
              ))}
            </div>
          );
        })}
      </div>
      {list.length > 0 && (
        <div className="space-y-2 border-t border-hairline p-3" aria-live="polite">
          {state === 'sent' ? (
            <p className="flex items-center gap-2 text-sm"><Check className="h-4 w-4 text-primary" />Sent. Your designer will confirm them.</p>
          ) : (
            <>
              {price && <p className="flex justify-between text-sm"><span>Price Difference</span><span className="font-semibold tabular-nums">{signed(price.amount, price.currency)}</span></p>}
              <Input aria-label="Your Name" placeholder="Your name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <Button className="w-full gap-2" disabled={state === 'sending'} onClick={() => void submit()}>
                {state === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Send My Choices
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
};
