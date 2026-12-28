import { describe, expect, it } from 'vitest';

import { propertyPhotoId, propertyPhotoRef, type VideoScene } from '@/modules/creative-studio/videoScene';
import { fillVideoPhotos, productSubject, propertySubject, videoIdeas, type IdeaTemplate } from '../../supabase/functions/_shared/creative-studio/video-ideas';

const scene: VideoScene = { duration: 8, background: 'dark', layers: [] };
const template = (t: Partial<IdeaTemplate>): IdeaTemplate => ({
  slug: 't', name: 'T', description: '', category: 'product', when_to_use: '', required: ['headline'], photos_min: 1, photos_max: 1,
  photo_roles: ['any'], subjects: ['product'], details_from: null, user_supplies: null, scene, ...t,
});
const tile = (colour?: string) => productSubject({
  sizes: ['60x120'], finish: 'matte', application: ['floor'], photos: [
    { url: 'room-grey', shot: 'scene', colour: 'grey' }, { url: 'flat-beige', shot: 'swatch', colour: 'beige' },
    { url: 'room-beige', shot: 'scene', colour: 'beige' }, { url: 'flat-grey', shot: 'swatch', colour: 'grey' }, { url: 'room-beige-2', shot: 'scene', colour: 'beige' },
  ],
}, { colour, no3d: null, price: '24.9 EUR per m2' });

describe('video ideas', () => {
  it('puts the right photo in each slot and never mixes two colours', () => {
    const t = { photo_roles: ['surface', 'room'], photos_max: 2 };
    expect(fillVideoPhotos(t, tile()).photos).toEqual(['flat-beige', 'room-beige']);
    expect(fillVideoPhotos(t, tile('Grey')).photos).toEqual(['flat-grey', 'room-grey']);
    expect(fillVideoPhotos(t, tile('blue')).photos).toEqual([]);
  });

  it('a colour template gets one flat photo per colour, with its name', () => {
    expect(fillVideoPhotos({ photo_roles: ['colour'], photos_max: 5 }, tile())).toMatchObject({ photos: ['flat-beige', 'flat-grey'], names: ['beige', 'grey'] });
  });

  it('a laying pattern is offered only for a rectangular piece', () => {
    const t = [template({ photo_roles: ['plank'] })];
    expect(videoIdeas(t, tile())[0].ready).toBe(true);
    expect(videoIdeas(t, { ...tile(), plank: false })[0].needs[0]).toMatch(/rectangular/);
    expect(productSubject({ sizes: ['60x60'] }, { no3d: null, price: null }).plank).toBe(false);
  });

  it('one room in several tiles is never filled with unrelated rooms, and sizes come smallest first', () => {
    const t = { photo_roles: ['same_room'], photos_max: 5 };
    expect(fillVideoPhotos(t, tile())).toMatchObject({ photos: [], missing: 'same_room' });
    const own = ['a', 'b'].map((url) => ({ url, shows: 'room' as const, colour: url.toUpperCase(), own: true }));
    expect(fillVideoPhotos(t, { ...tile(), photos: own })).toMatchObject({ photos: ['a', 'b'], names: ['A', 'B'] });
    expect(productSubject({ sizes: ['60x120', '30x60', 'mosaic'] }, { no3d: null, price: null }).sizes).toEqual(['30×60', '60×120']);
  });

  it('never calls an offer or a price ready before the user has confirmed it', () => {
    const [ready, ...rest] = videoIdeas([
      template({ slug: 'offer', required: ['price'], user_supplies: 'the old and the new price' }), template({ slug: 'price', required: ['price'] }), template({ slug: 'plain' }),
    ], tile());
    expect([ready.template, ready.ready]).toEqual(['plain', true]);
    expect(rest.every((i) => !i.ready)).toBe(true);
    expect(rest.map((i) => i.needs[0]).join()).toMatch(/OK to print 24\.9 EUR per m2/);
  });

  it('offers only templates made for that kind of record', () => {
    expect(videoIdeas([template({ subjects: ['property'] })], tile())).toEqual([]);
  });

  it('a listing keeps private photos as references and shows no private figure', () => {
    const id = '6b8f0f6e-1111-4222-8333-944445555666';
    const s = propertySubject({ area_built: 92, bedrooms: 1, price: 250000, min_offer: 230000, currency: 'EUR', price_on_request: true }, [{ id, kind: 'floor_plan' }], propertyPhotoRef);
    expect(s).toMatchObject({ price: null, facts: ['92 m²', '1 bedroom'], photos: [{ url: `property-photo:${id}`, shows: 'plan' }] });
    expect(JSON.stringify(s)).not.toContain('230000');
    expect(propertyPhotoId(s.photos[0].url)).toBe(id);
    expect(propertyPhotoId('https://x/property-photo.jpg')).toBeNull();
  });
});
