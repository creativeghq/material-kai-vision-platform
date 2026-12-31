// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MoneyInput } from '@/components/core/ui/money-input';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let fill: (v: number | null) => void = () => {};
let held: number | null = null;

function mount(initial: number | null, onEmpty: number | null = null): HTMLInputElement {
  const Form = () => {
    const [value, setValue] = useState<number | null>(initial);
    fill = setValue; held = value;
    return createElement(MoneyInput, { value, onValueChange: (n: number | null) => setValue(n ?? onEmpty) });
  };
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(createElement(Form)));
  return host.querySelector('input')!;
}
const type = (el: HTMLInputElement, text: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});

afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

describe('the amount field shows the amount the form holds', () => {
  it('shows an amount the form fills in after the field took focus', () => {
    const el = mount(null);
    act(() => el.focus());
    act(() => fill(372));
    expect(el.value).toBe('372');
  });

  it('keeps what is being typed, a half-written decimal included', () => {
    const el = mount(null);
    act(() => el.focus());
    type(el, '12.');
    expect(el.value).toBe('12.');
    type(el, '12.5');
    expect(held).toBe(12.5);
  });

  it('can be cleared in a form that stores an empty amount as 0', () => {
    const el = mount(248, 0);
    act(() => el.focus());
    type(el, '');
    expect(el.value).toBe('');
    expect(held).toBe(0);
  });
});
