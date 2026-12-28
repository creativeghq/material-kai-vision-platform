
import { countOf } from '../countOf.generated.ts';
import { isPicturePath, privatePhotoRef } from './privatePhotos.generated.ts';
import { videoFields, videoNeedsModel, type VideoScene } from './videoScene.generated.ts';

export const IDEA_PHOTO_SHOWS = ['surface', 'room', 'plan', 'other'] as const;
export type IdeaPhotoShows = typeof IDEA_PHOTO_SHOWS[number];
export type IdeaSubjectKind = 'product' | 'project' | 'property';

export interface IdeaPhoto { url: string; shows: IdeaPhotoShows; colour?: string | null; own?: boolean; label?: string }
export interface IdeaSubject {
  kind: IdeaSubjectKind | null;
  photos: IdeaPhoto[];
  facts: string[];
  figures: string[];
  /** Real sizes in centimetres, smallest first. */
  sizes?: string[];
  plank: boolean;
  /** Why it cannot be shown in 3D; null when it can. */
  no3d: string | null;
  price: string | null;
  colour?: string | null;
}
export interface IdeaTemplate {
  slug: string; name: string; description: string; category: string; when_to_use: string; required: string[];
  photos_min: number; photos_max: number; photo_roles: string[]; subjects: string[]; details_from: string | null; user_supplies: string | null; scene: VideoScene;
}
export interface VideoIdea {
  template: string; name: string; category: string; description: string; when_to_use: string;
  photos: string[]; photo_names?: string[]; write: string[]; needs: string[]; ready: boolean;
}

const ROLE_WORDS: Record<string, string> = {
  surface: 'a flat surface photo', plank: 'a flat surface photo of a rectangular tile or plank', colour: 'a flat surface photo in another colour',
  room: 'a room photo', plan: 'a floor plan', any: 'a product or room photo', other: 'a photo from the user',
  same_room: 'pictures of ONE room, each with another tile, made first by editing one room photo', board: 'photos of the samples or materials used in it',
};

/** One colour per video: a room photo in another colour is not the product on the surface photo. Photos the user gave always count. */
function oneColour(subject: IdeaSubject): IdeaPhoto[] {
  const groups = new Map<string, IdeaPhoto[]>();
  const own = subject.photos.filter((p) => p.own);
  for (const p of subject.photos.filter((x) => !x.own)) groups.set(p.colour ?? '', [...(groups.get(p.colour ?? '') ?? []), p]);
  if (subject.colour) return [...own, ...(groups.get(subject.colour) ?? [])];
  const score = (g: IdeaPhoto[]) => (g.some((p) => p.shows === 'surface') ? 1000 : 0) + (g.some((p) => p.shows === 'room') ? 1000 : 0) + g.length;
  return [...own, ...([...groups.values()].sort((a, b) => score(b) - score(a))[0] ?? [])];
}

export function fillVideoPhotos(t: Pick<IdeaTemplate, 'photo_roles' | 'photos_max'>, subject: IdeaSubject): { photos: string[]; names?: string[]; missing: string | null } {
  if (t.photo_roles[0] === 'colour') {
    const byColour = new Map<string, string>();
    for (const p of subject.photos) if (p.shows === 'surface' && p.colour && !byColour.has(p.colour)) byColour.set(p.colour, p.url);
    const shown = [...byColour].slice(0, t.photos_max);
    return { photos: shown.map(([, url]) => url), names: shown.map(([name]) => name), missing: 'colour' };
  }
  if (t.photo_roles[0] === 'same_room') {
    const rooms = subject.photos.filter((p) => p.own && p.shows === 'room').slice(0, t.photos_max);
    return { photos: rooms.map((p) => p.url), names: rooms.every((p) => p.colour) ? rooms.map((p) => p.colour!) : undefined, missing: 'same_room' };
  }
  const left = oneColour(subject);
  const photos: string[] = [];
  for (let i = 0; i < t.photos_max; i++) {
    const role = t.photo_roles[Math.min(i, t.photo_roles.length - 1)];
    if (role === 'plank' && !subject.plank) return { photos, missing: role };
    const wanted: IdeaPhotoShows[] = role === 'any' ? ['room', 'surface', 'other'] : role === 'plank' ? ['surface'] : role === 'board' ? ['surface', 'plan', 'other'] : [role as IdeaPhotoShows];
    const found = wanted.map((w) => left.findIndex((p) => p.shows === w)).find((n) => n >= 0);
    if (found === undefined) return { photos, missing: role };
    photos.push(left.splice(found, 1)[0].url);
  }
  return { photos, missing: null };
}

export function videoIdeas(templates: IdeaTemplate[], subject: IdeaSubject): VideoIdea[] {
  const ideas = templates.filter((t) => !subject.kind || t.subjects.includes(subject.kind)).map((t): VideoIdea => {
    const filled = fillVideoPhotos(t, subject);
    const fields = videoFields(t.scene);
    const needs: string[] = [];
    if (videoNeedsModel(t.scene) && subject.no3d) needs.push(subject.no3d);
    if (filled.photos.length < t.photos_min) needs.push(`${countOf(t.photos_min, 'photo')} (has ${filled.photos.length}); missing: ${ROLE_WORDS[filled.missing ?? 'any']}`);
    if (t.user_supplies) needs.push(`from the user: ${t.user_supplies}`);
    if (t.required.includes('price') && !t.user_supplies) {
      needs.push(subject.price ? `the user's OK to print ${subject.price}, the price on record` : 'a price from the user');
    }
    const lines = t.details_from === 'facts' ? subject.facts : t.details_from === 'figures' ? subject.figures : t.details_from === 'sizes' ? subject.sizes ?? [] : null;
    if (lines && lines.length < 2 && t.required.includes('details')) needs.push(`from the user: two or more confirmed ${t.details_from}`);
    return {
      template: t.slug, name: t.name, category: t.category, description: t.description, when_to_use: t.when_to_use,
      photos: filled.photos, ...(filled.names?.length ? { photo_names: filled.names } : {}),
      write: [...fields.copy, ...(fields.details ? ['details'] : [])], needs, ready: !needs.length,
    };
  });
  return [...ideas.filter((i) => i.ready), ...ideas.filter((i) => !i.ready).sort((a, b) => a.needs.length - b.needs.length)];
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).filter((x): x is string => typeof x === 'string' && Boolean(x.trim()));

const area = (size: string) => size.split('×').map(Number).reduce((a, b) => a * b, 1);

export function productSubject(row: Record<string, unknown>, extra: { colour?: string | null; no3d: string | null; price: string | null }): IdeaSubject {
  const sizes = list(row.sizes);
  const photos = (Array.isArray(row.photos) ? row.photos : []) as Array<{ url?: string; shot?: string; colour?: string | null }>;
  const colours = [...new Set(photos.map((p) => p.colour).filter(Boolean))] as string[];
  const asked = extra.colour?.trim().toLowerCase();
  return {
    kind: 'product', no3d: extra.no3d, price: extra.price, figures: [],
    colour: asked ? colours.find((c) => c.toLowerCase() === asked) ?? extra.colour : null,
    photos: photos.filter((p) => p.url).map((p) => ({ url: p.url!, shows: p.shot === 'scene' ? 'room' : p.shot === 'swatch' ? 'surface' : 'other', colour: p.colour ?? null })),
    sizes: sizes.map((s) => s.replace('x', '×')).filter((s) => /^[\d.]+×[\d.]+$/.test(s)).sort((a, b) => area(a) - area(b)).slice(0, 4),
    facts: [
      sizes.length ? `${sizes.slice(0, 3).map((s) => s.replace('x', '×')).join(', ')} cm` : '',
      list(row.finish).slice(0, 2).join(', '), list(row.application).slice(0, 2).join(', '),
      list(row.slip_resistance).length ? `slip rating ${list(row.slip_resistance)[0]}` : '',
    ].filter(Boolean),
    plank: sizes.some((s) => { const [a, b] = s.split('x').map(Number); return a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) >= 1.5; }),
  };
}

/** `logs` come newest first, so an unfinished site is not shown as the finished room; never the budget, the client or the notes. */
export function projectSubject(
  row: { cover_image_url?: string | null; practical_completion_on?: string | null },
  logs: Array<{ id: string; log_date: string; photo_paths: string[] | null }>, rooms: Array<{ id: string; name: string; width_mm: number | null; length_mm: number | null; plan_storage_path: string | null }>,
): IdeaSubject {
  const measured = rooms.filter((r) => Number(r.width_mm) > 0 && Number(r.length_mm) > 0);
  const floor = Math.round(measured.reduce((sum, r) => sum + (Number(r.width_mm) * Number(r.length_mm)) / 1e6, 0));
  const figures = [rooms.length ? countOf(rooms.length, 'room') : '', rooms.length > 0 && measured.length === rooms.length && floor > 0 ? `${floor} m² of floor` : ''].filter(Boolean);
  return {
    kind: 'project', plank: false, no3d: 'a catalogue product to show in 3D', price: null, figures,
    facts: [...figures, row.practical_completion_on ? `finished ${row.practical_completion_on.slice(0, 7)}` : ''].filter(Boolean),
    photos: [
      ...(row.cover_image_url ? [{ url: row.cover_image_url, shows: 'room' as const, label: 'cover' }] : []),
      ...logs.flatMap((l) => (l.photo_paths ?? []).flatMap((p, i) => (isPicturePath(p) ? [{ url: privatePhotoRef('site', l.id, i), shows: 'room' as const, label: l.log_date }] : []))),
      ...rooms.filter((r) => isPicturePath(r.plan_storage_path)).map((r) => ({ url: privatePhotoRef('plan', r.id), shows: 'plan' as const, label: r.name })),
    ],
  };
}

/** Only facts a listing prints publicly; never its owner, costs or lowest offer. */
export function propertySubject(row: Record<string, any>, photos: Array<{ id: string; kind: string }>, ref: (id: string) => string): IdeaSubject {
  const area = Number(row.area_built) > 0 ? `${Number(row.area_built)} m²` : '';
  const rooms = [Number(row.bedrooms) > 0 ? countOf(Number(row.bedrooms), 'bedroom') : '', Number(row.bathrooms) > 0 ? countOf(Number(row.bathrooms), 'bathroom') : ''];
  return {
    kind: 'property', plank: false, no3d: 'a catalogue product to show in 3D',
    price: !row.price_on_request && Number(row.price) > 0 ? `${Number(row.price)} ${row.currency ?? 'EUR'}${row.price_period ? ` per ${row.price_period}` : ''}` : null,
    facts: [area, ...rooms, row.year_built ? `built ${row.year_built}` : ''].filter(Boolean),
    figures: [area && `${area} of space`, ...rooms].filter(Boolean),
    photos: photos.map((p) => ({ url: ref(p.id), shows: p.kind === 'floor_plan' ? 'plan' : 'room' })),
  };
}
