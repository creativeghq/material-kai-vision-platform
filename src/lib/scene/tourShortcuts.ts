export type TourKey =
  | { kind: 'room'; index: number }
  | { kind: 'plan' } | { kind: 'inset' } | { kind: 'chrome' } | { kind: 'fullscreen' } | { kind: 'reset' }
  | { kind: 'sheet' } | { kind: 'save' } | { kind: 'turn'; step: 1 | -1 } | { kind: 'zoom'; step: 1 | -1 };

export interface Shortcut { keys: string[]; label: string; only?: 'walk' | 'model'; editorOnly?: boolean }

export const TOUR_SHORTCUTS: Shortcut[] = [
  { keys: ['W', 'A', 'S', 'D'], label: 'Walk forward, left, back and right', only: 'walk' },
  { keys: ['↑', '↓', '←', '→'], label: 'Walk with the Arrow Keys', only: 'walk' },
  { keys: ['Shift'], label: 'Walk Faster', only: 'walk' },
  { keys: ['←', '→'], label: 'Turn the home', only: 'model' },
  { keys: ['↑', '↓'], label: 'Move closer or further', only: 'model' },
  { keys: ['Q', 'E'], label: 'Turn left and right' },
  { keys: ['+', '−'], label: 'Zoom in and Out' },
  { keys: ['1', '…', '9'], label: 'Jump to a Room' },
  { keys: ['P'], label: 'Floor Plan' },
  { keys: ['M'], label: 'Mini Plan' },
  { keys: ['H'], label: 'Hide or show the controls' },
  { keys: ['F'], label: 'Full Screen' },
  { keys: ['R'], label: 'Reset the view' },
  { keys: ['V'], label: 'Save this view', editorOnly: true },
  { keys: ['?'], label: 'These shortcuts' },
  { keys: ['Esc'], label: 'Back, then close' },
];

export const GUIDED_WALK_SHORTCUTS: Shortcut[] = [
  { keys: ['Space'], label: 'Play or Pause' },
  { keys: ['←', '→'], label: 'Step Back or Forward' },
  { keys: ['Page Up', 'Page Down'], label: 'Previous or Next Room' },
  { keys: ['Home', 'End'], label: 'Start or end' },
];

export function typingInto(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (!!el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName ?? ''));
}

export function tourKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target'>, walking: boolean): TourKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey || typingInto(e.target)) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (/^[1-9]$/.test(k)) return { kind: 'room', index: Number(k) - 1 };
  if (walking && ['q', 'e', 'w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) return null;
  switch (k) {
    case 'a': case 'ArrowLeft': return { kind: 'turn', step: 1 };
    case 'd': case 'ArrowRight': return { kind: 'turn', step: -1 };
    case 'w': case 'ArrowUp': return { kind: 'zoom', step: 1 };
    case 's': case 'ArrowDown': return { kind: 'zoom', step: -1 };
    case 'p': return { kind: 'plan' };
    case 'm': return { kind: 'inset' };
    case 'h': return { kind: 'chrome' };
    case 'f': return { kind: 'fullscreen' };
    case 'r': return { kind: 'reset' };
    case 'v': return { kind: 'save' };
    case '?': return { kind: 'sheet' };
    case 'q': return { kind: 'turn', step: 1 };
    case 'e': return { kind: 'turn', step: -1 };
    case '+': case '=': return { kind: 'zoom', step: 1 };
    case '-': case '_': return { kind: 'zoom', step: -1 };
    default: return null;
  }
}
