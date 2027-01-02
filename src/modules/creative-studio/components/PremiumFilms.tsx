import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Sparkles } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';

import { creativeStudioService, type BrandWebsite, type FilmLibrary, type FilmStory } from '../services/creativeStudioService';
import { VIDEO_FOOTAGE_CREDITS, VIDEO_TEMPO_RATES, cleanVideoSettings, filmVoiceText, timeVideoFilm } from '../videoScene';
import { brandForAgent } from './BrandPicker';
import { VideoScenePreview, type VideoBrand } from './VideoScenePreview';

const askUrl = (story: FilmStory, site: BrandWebsite | null) =>
  `/agent-hub?capability=creative-studio&prompt=${encodeURIComponent(`Make a premium film with the story "${story.name}" (${story.slug}).${brandForAgent(site)} Ask me what it is about, read its facts and photos with film_kit, and show me the script first. Then propose the plan with its credit estimate.`)}`;

const StoryCard: React.FC<{ story: FilmStory; library: FilmLibrary; brand: VideoBrand; site: BrandWebsite | null }> = ({ story, library, brand, site }) => {
  const navigate = useNavigate();
  const [playing, setPlaying] = useState(false);
  const stop = useCallback(() => setPlaying(false), []);
  const settings = useMemo(() => cleanVideoSettings(story.sample, story.default_style, story.default_music), [story]);
  const film = useMemo(() => ({ film: story.film, kinds: library.scenes }), [story, library]);
  const seconds = Math.round(timeVideoFilm(story.film, new Map(library.scenes.map((k) => [k.slug, k])), VIDEO_TEMPO_RATES[settings.tempo], null, Boolean(filmVoiceText(story.film))).duration);
  return (
    <div className="flex flex-col gap-2 rounded-md border border-hairline bg-card p-2">
      <button type="button" aria-label={`Play ${story.name}`} onClick={() => setPlaying((on) => !on)} onMouseEnter={() => setPlaying(true)} onMouseLeave={stop} onFocus={() => setPlaying(true)} onBlur={stop}>
        <VideoScenePreview film={film} settings={settings} brand={brand} playing={playing} poster={0.06} onEnd={stop} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{story.name}</p>
        <p className="text-xs text-muted-foreground">{story.description}</p>
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">{`${seconds}s · ${story.film.shots.length} scenes`}</p>
      </div>
      <div><Button size="sm" variant="secondary" onClick={() => navigate(askUrl(story, site))}><Sparkles className="mr-1 h-3.5 w-3.5" />Write the Script</Button></div>
    </div>
  );
};

/** Films of several scenes. The samples play the drawn scenes; the filmed ones exist only in a real film. */
export const PremiumFilms: React.FC<{ brand: VideoBrand; site: BrandWebsite | null }> = ({ brand, site }) => {
  const [library, setLibrary] = useState<FilmLibrary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    creativeStudioService.filmLibrary().then((l) => { if (live) setLibrary(l); }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Premium Films</CardTitle>
        <CardDescription>
          Several scenes in one film: two or three filmed from your photos, the others explain with pointers, measurements and comparisons. You approve the script and its cost first.
          {` Filming a scene costs ${VIDEO_FOOTAGE_CREDITS.moving} credits, or ${VIDEO_FOOTAGE_CREDITS.full_hd} in Full HD.`}
        </CardDescription>
      </CardHeader>
      {error ? <p className="px-6 pb-6 text-sm text-destructive">Could not load the films: {error}</p>
        : !library ? <p className="flex items-center gap-2 px-6 pb-6 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Loading the films</p>
          : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3 px-6 pb-6 pt-3">
              {library.stories.map((s) => <StoryCard key={s.slug} story={s} library={library} brand={brand} site={site} />)}
            </div>
          )}
    </Card>
  );
};
