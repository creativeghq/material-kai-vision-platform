import React, { useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { choiceKey, sameLook, type SceneChoice } from '@/lib/scene/clientChoices';
import type { SceneProduct } from '@/services/sceneStudioService';
import { formatMoney, parseDecimal } from '@/utils/decimal';

export type ChoiceDraft = Omit<SceneChoice, 'id' | 'currency'>;

export interface ChoiceTarget {
  name: string;
  finishLabel: string;
  draft: Omit<ChoiceDraft, 'label' | 'price_delta'>;
  blocked?: string;
}

const Target: React.FC<{
  target: ChoiceTarget; options: SceneChoice[]; products: Record<string, SceneProduct>;
  onOffer(draft: ChoiceDraft): Promise<boolean>; onWithdraw(id: string): void;
}> = ({ target, options, products, onOffer, onWithdraw }) => {
  const [label, setLabel] = useState(target.finishLabel);
  const [price, setPrice] = useState('');
  const [saving, setSaving] = useState(false);
  const { draft } = target;
  const offered = options.some((o) => sameLook(o, draft));
  const amount = price.trim() ? parseDecimal(price) : null;
  const badPrice = !!price.trim() && amount === null;
  const offer = async () => {
    setSaving(true);
    if (await onOffer({ ...draft, label: label.trim().slice(0, 80), price_delta: amount })) setPrice('');
    setSaving(false);
  };
  return (
    <div className="space-y-1.5 py-2">
      <p className="font-medium">{target.name}</p>
      {options.map((o) => {
        const photo = o.product_id ? products[o.product_id]?.imageUrl : null;
        return (
          <div key={o.id} className="flex items-center gap-2">
            <span className="h-5 w-5 shrink-0 overflow-hidden rounded-sm border border-hairline" style={{ backgroundColor: o.colour_hex ?? undefined }}>
              {!o.colour_hex && photo && <img src={photo} alt="" className="h-full w-full object-cover" />}
            </span>
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {o.price_delta != null && <span className="tabular-nums text-muted-foreground">{o.price_delta > 0 ? '+' : ''}{formatMoney(o.price_delta, o.currency)}</span>}
            <Button variant="ghost" size="sm" className="h-6 w-6 p-0" aria-label={`Stop offering ${o.label}`} onClick={() => onWithdraw(o.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>
        );
      })}
      {target.blocked ? <p className="text-muted-foreground">{target.blocked}</p> : offered ? (
        <p className="text-muted-foreground">{target.finishLabel} is offered. Choose another material or colour above to offer more.</p>
      ) : (
        <div className="space-y-1.5">
          <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-1.5">
            <Input aria-label="Name the Client Sees" className="h-8 text-xs" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
            <Input aria-label="Price Difference" className="h-8 text-xs" inputMode="decimal" placeholder="± Price" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          {badPrice && <p className="text-destructive">Write the price difference as a number, such as 120 or -45.</p>}
          <Button size="sm" variant="outline" className="h-8 w-full gap-1.5 text-xs" disabled={saving || badPrice || !label.trim()} onClick={() => void offer()}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}Offer to the Client
          </Button>
        </div>
      )}
    </div>
  );
};

/** The finishes a client may try on the shared walkthrough and send back; the design itself never changes from there. */
export const ClientChoices: React.FC<{
  targets: ChoiceTarget[]; choices: SceneChoice[]; products: Record<string, SceneProduct>; empty: string;
  onOffer(draft: ChoiceDraft): Promise<boolean>; onWithdraw(id: string): void;
}> = ({ targets, choices, products, empty, onOffer, onWithdraw }) => (
  <Card>
    <CardContent className="p-3 text-xs">
      <Label className="text-xs">Client Choices</Label>
      <p className="mt-1 text-muted-foreground">{targets.length ? 'The client can try these in the shared walkthrough and send you the ones they like.' : empty}</p>
      <div className="divide-y divide-hairline">
        {targets.map((t) => {
          const key = choiceKey(t.draft);
          return <Target key={`${key}:${t.finishLabel}`} target={t} options={choices.filter((c) => choiceKey(c) === key)} products={products} onOffer={onOffer} onWithdraw={onWithdraw} />;
        })}
      </div>
    </CardContent>
  </Card>
);
