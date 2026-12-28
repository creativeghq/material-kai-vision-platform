import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleHelp } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/core/ui/dialog';
import { BRAND_EXAMPLE as EX } from '@/config/brandExample';

type Place = 'profile' | 'market' | 'kit';
const PLACE: Record<Place, string> = { profile: 'Brand Profile', market: 'Search Market', kit: 'Brand Kit' };

const SETTINGS: { name: string; place: Place; example: string; changes: string }[] = [
  { name: 'Publisher', place: 'profile', example: EX.website, changes: 'The name that signs a video when there is no logo.' },
  { name: 'Tone and Writing Style', place: 'profile', example: `${EX.tone_attributes}. ${EX.writing_style}`, changes: 'How captions, articles and replies sound.' },
  { name: 'Preferred Terminology', place: 'profile', example: EX.terminology_preferences, changes: 'The words you use for what you sell.' },
  { name: 'Words to Avoid', place: 'profile', example: EX.avoid_list, changes: 'A video plan that uses one is refused; any other draft is flagged.' },
  { name: 'Proprietary Data and Credentials', place: 'profile', example: EX.proprietary_data, changes: 'True facts a caption may state. A caption says nothing that is not here or in your request.' },
  { name: 'Country and Language', place: 'market', example: EX.market, changes: 'The language of captions and hashtags, unless you ask for another.' },
  { name: 'Logo, Colours and Font', place: 'kit', example: `Café logo, ${EX.colour}`, changes: 'How videos and pictures look.' },
  { name: 'Default Call to Action', place: 'kit', example: EX.default_cta, changes: 'What the reader is asked to do, unless you name something else.' },
];

/** Explains, with one example business, what a website sets for itself and what each setting changes. */
export const WebsiteBrandGuide: React.FC<{ websiteId: string | null }> = ({ websiteId }) => {
  const [open, setOpen] = useState(false);
  const site = websiteId ? `/websites/${websiteId}` : '/profile?tab=websites';
  const route: Record<Place, string> = {
    profile: websiteId ? `${site}?section=articles&view=brand` : site,
    market: websiteId ? `${site}?section=overview` : site,
    kit: '/creative-studio?tab=brand-kit',
  };
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}><CircleHelp className="h-4 w-4" />How it works</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>How Website Settings Work</DialogTitle>
            <DialogDescription>
              The company has one brand that every website uses. A website setting is anything you change for one website only: its name, its voice, its language, its look. Use it when you run more than one website, or when one of them speaks to different customers.
            </DialogDescription>
          </DialogHeader>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">What to Do</h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm">
              <li><strong>Company first.</strong> In Brand Kit choose “Company” and add the logo, colours and call to action. One website only? You can stop after step 2.</li>
              <li><strong>Voice.</strong> Open the website’s Brand Profile and fill in how it speaks. By default this is shared by all websites; press “Give this website its own voice” to change only this one. It starts as a copy of the company’s.</li>
              <li><strong>Look.</strong> In Brand Kit choose the website under “Brand Of” and set only what is different. What you leave empty comes from the company.</li>
              <li><strong>Create.</strong> Ask the agent for a video or post and name the website. If you do not, it asks when there are several.</li>
            </ol>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Example: {EX.website}</h3>
            <dl className="divide-y divide-hairline rounded-md border border-hairline text-sm">
              {SETTINGS.map((s) => (
                <div key={s.name} className="grid gap-1 px-3 py-2.5 sm:grid-cols-[11rem_1fr_1fr] sm:gap-4">
                  <dt className="font-medium">
                    {s.name}
                    <Link to={route[s.place]} onClick={() => setOpen(false)} className="block text-xs font-normal text-primary underline">{PLACE[s.place]}</Link>
                  </dt>
                  <dd>“{s.example}”</dd>
                  <dd className="text-muted-foreground">{s.changes}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold">What It Changes</h3>
            <p className="text-sm text-muted-foreground">You ask: “Make a video about our weekend brunch, Saturday and Sunday from 10:00 to 15:00.”</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-hairline p-3 text-sm">
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">With Nothing Set</p>
                <p>Weekend brunch is served Saturday and Sunday, 10:00 to 15:00.</p>
                <p className="mt-2">Send us a message.</p>
              </div>
              <div className="rounded-md border border-hairline p-3 text-sm">
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">With the Settings Above</p>
                <p>Slow mornings are back. Brunch is on Saturday and Sunday, 10:00 to 15:00, with coffee we have roasted ourselves since 2012.</p>
                <p className="mt-2">{EX.default_cta}.</p>
              </div>
            </div>
          </section>
        </DialogContent>
      </Dialog>
    </>
  );
};
