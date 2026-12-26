import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarCheck, CalendarClock, MessageSquare, Reply, Star } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { Card, CardContent } from '@/components/core/ui/card';
import { Skeleton } from '@/components/core/ui/skeleton';
import { HubListRow, HubSection } from '@/components/core/hub';
import { supabase } from '@/integrations/supabase/client';
import { localISODateOffset } from '@/utils/datetime';

const HOURS_LINK = '/profile?tab=schedule&section=availability';
const REVIEWS_LINK = '/profile?tab=reviews';

interface TimeRange { start: string; end: string }
interface Week { enabled: boolean; days: Map<string, TimeRange[]> }
interface Reviews { count: number; waiting: number; quote: { text: string; from: string | null } | null }

const minutes = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
const coversHour = (ranges: TimeRange[], h: number) =>
  ranges.some((r) => minutes(r.start) <= h * 60 && minutes(r.end) >= (h + 1) * 60);

/** `undefined` while loading, `null` when the read failed. */
function useGlance(userId: string | undefined) {
  const [week, setWeek] = useState<Week | null | undefined>(undefined);
  const [reviews, setReviews] = useState<Reviews | null | undefined>(undefined);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    void Promise.all([
      supabase.from('user_profiles').select('booking_enabled').eq('user_id', userId).maybeSingle(),
      supabase.from('appointment_availability').select('available_date, time_ranges').eq('user_id', userId)
        .gte('available_date', localISODateOffset(0)).lte('available_date', localISODateOffset(6)),
      supabase.from('profile_reviews').select('comment, from_name, reply').eq('to_user_id', userId)
        .order('created_at', { ascending: false }),
    ]).then(([profile, hours, said]) => {
      if (!alive) return;
      setWeek(profile.error || hours.error ? null : {
        enabled: !!profile.data?.booking_enabled,
        days: new Map(((hours.data ?? []) as { available_date: string; time_ranges: TimeRange[] | null }[])
          .map((r) => [r.available_date, r.time_ranges ?? []])),
      });
      const rows = (said.data ?? []) as { comment: string | null; from_name: string | null; reply: string | null }[];
      const quoted = rows.find((r) => r.comment?.trim());
      setReviews(said.error ? null : {
        count: rows.length,
        waiting: rows.filter((r) => !r.reply).length,
        quote: quoted ? { text: quoted.comment!.trim(), from: quoted.from_name } : null,
      });
    });
    return () => { alive = false; };
  }, [userId]);
  return { week, reviews };
}

const BookableHours: React.FC<{ week: Week | null | undefined }> = ({ week }) => {
  const keys = Array.from({ length: 7 }, (_, i) => localISODateOffset(i));
  const ranges = week ? [...week.days.values()].flat() : [];
  const from = Math.min(9, ...ranges.map((r) => Math.floor(minutes(r.start) / 60)));
  const to = Math.max(17, ...ranges.map((r) => Math.ceil(minutes(r.end) / 60)));
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const open = week ? keys.reduce((n, k) => n + hours.filter((h) => coversHour(week.days.get(k) ?? [], h)).length, 0) : 0;

  return (
    <HubSection
      icon={CalendarCheck}
      title="When people can book you"
      note={week?.enabled ? `${open} ${open === 1 ? 'hour' : 'hours'} open in the next seven days` : undefined}
    >
      {week === undefined && <Skeleton className="h-64 w-full" />}
      {week === null && <p className="text-sm text-muted-foreground">Your hours could not be loaded. Reload the page to try again.</p>}
      {week && !week.enabled && (
        <p className="text-base text-muted-foreground">Bookings are off, so your public page has no way to book a time.</p>
      )}
      {week?.enabled && (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-separate border-spacing-1">
            <caption className="sr-only">Hours open for booking in the next seven days</caption>
            <tbody>
              <tr>
                <th className="w-16"><span className="sr-only">Day</span></th>
                {hours.map((h) => <th key={h} scope="col" className="pb-1 text-left text-sm font-normal text-muted-foreground">{h}</th>)}
              </tr>
              {keys.map((k) => (
                <tr key={k}>
                  <th scope="row" className="whitespace-nowrap text-left text-sm font-normal">
                    {new Date(`${k}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}
                  </th>
                  {hours.map((h) => {
                    const on = coversHour(week.days.get(k) ?? [], h);
                    return (
                      <td key={h} className={`h-11 rounded-[3px] ${on ? 'bg-[hsl(var(--accent-text))]' : 'bg-tile'}`}>
                        <span className="sr-only">{on ? 'Open' : 'Closed'}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {week && (
        <Button asChild variant="outline" size="sm" className="mt-4">
          <Link to={HOURS_LINK}><CalendarClock />{week.enabled ? 'Change your hours' : 'Turn bookings on'}</Link>
        </Button>
      )}
    </HubSection>
  );
};

const WhatPeopleSay: React.FC<{ reviews: Reviews | null | undefined }> = ({ reviews }) => (
  <HubSection icon={Star} title="What people say">
    {reviews === undefined && <Skeleton className="h-40 w-full" />}
    {reviews === null && <p className="text-sm text-muted-foreground">Your reviews could not be loaded. Reload the page to try again.</p>}
    {reviews && (
      <>
        {reviews.quote ? (
          <blockquote>
            <p className="line-clamp-4 text-[22px] leading-snug tracking-tight">“{reviews.quote.text}”</p>
            <footer className="mt-3 text-sm text-muted-foreground">{reviews.quote.from || 'A customer'}</footer>
          </blockquote>
        ) : (
          <p className="text-base text-muted-foreground">
            {reviews.count > 0 ? 'Nobody has left a comment with their rating yet.' : 'Nobody has reviewed you yet.'}
          </p>
        )}
        <div className="mt-5 border-t border-hairline">
          <HubListRow
            icon={MessageSquare}
            title="Reviews"
            detail={reviews.waiting > 0
              ? `${reviews.waiting} waiting for a reply`
              : reviews.count > 0 ? 'All answered' : 'Share your page to get the first one'}
            attention={reviews.waiting > 0}
            end={(
              <Button asChild variant="outline" size="sm">
                <Link to={REVIEWS_LINK}>{reviews.waiting > 0 ? <Reply /> : <Star />}{reviews.waiting > 0 ? 'Reply' : 'Open'}</Link>
              </Button>
            )}
          />
        </div>
      </>
    )}
  </HubSection>
);

/** The two things a visitor reads first: your free hours and your reviews. */
export const ProfileGlance: React.FC<{ userId: string | undefined }> = ({ userId }) => {
  const { week, reviews } = useGlance(userId);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <Card className="min-w-0"><CardContent className="p-[26px]"><BookableHours week={week} /></CardContent></Card>
      <Card className="min-w-0"><CardContent className="p-[26px]"><WhatPeopleSay reviews={reviews} /></CardContent></Card>
    </div>
  );
};
