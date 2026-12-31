import React from 'react';
import { Link } from 'react-router-dom';

import { PlatformIcon } from '@/components/core/icons/PlatformIcon';
import { formatNumber } from '@/utils/decimal';
import { AD_BUTTON_LABELS, AD_GOAL_LABELS, AD_NETWORK_LABELS, AD_SPECIAL_CATEGORY_LABELS, cleanAdDrafts, type AdDraft } from '../adDraft';

function ages(ad: AdDraft): string | null {
  if (ad.age_min && ad.age_max) return `${ad.age_min} to ${ad.age_max}`;
  if (ad.age_min) return `${ad.age_min} and over`;
  return ad.age_max ? `Up to ${ad.age_max}` : null;
}

export const PlanAds: React.FC<{ brief?: Record<string, unknown> | null }> = ({ brief }) => {
  const ads = cleanAdDrafts(brief?.ads);
  if (!ads.length) return null;
  return (
    <div className="space-y-3 border-t border-hairline px-3 py-3 text-xs">
      <p className="text-sm font-medium">Ad Settings</p>
      {ads.map((ad) => {
        const rows: Array<[string, React.ReactNode]> = [
          ['Goal', AD_GOAL_LABELS[ad.goal]],
          ['Headline', ad.headline],
          ['Button', ad.button && AD_BUTTON_LABELS[ad.button]],
          ['Landing Page', ad.landing_url?.startsWith('https://') && (
            <a href={ad.landing_url} target="_blank" rel="noreferrer" className="break-all text-accent-text underline">{ad.landing_url}</a>
          )],
          ['Places', [ad.area, ad.countries.join(', ')].filter(Boolean).join(' · ')],
          ['Audience', ad.audience],
          ['Ages', ages(ad)],
          ['Special Category', ad.special_category && AD_SPECIAL_CATEGORY_LABELS[ad.special_category]],
          ['Daily Budget', ad.daily_budget ? formatNumber(ad.daily_budget) : 'Not decided'],
        ];
        return (
          <div key={ad.group} className="space-y-1.5">
            <p className="flex items-center gap-1.5 font-medium">
              <PlatformIcon platform={ad.network === 'meta' ? 'facebook' : 'tiktok'} className="h-3.5 w-3.5" />
              {AD_NETWORK_LABELS[ad.network]}
              <span className="font-normal text-muted-foreground">Post {ad.group}</span>
            </p>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1">
              {rows.filter(([, v]) => v).map(([label, v]) => (
                <React.Fragment key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="min-w-0">{v}</dd>
                </React.Fragment>
              ))}
            </dl>
          </div>
        );
      })}
      <p className="text-muted-foreground">
        The ad text is the post's caption.
        {ads.some((a) => a.network === 'meta') && <>{' '}Send a Facebook or Instagram ad to your account, paused, from <Link to="/google-ads?tab=meta" className="text-accent-text underline">Ads</Link>.</>}
        {ads.some((a) => a.network === 'tiktok') && ' A TikTok ad cannot be started from here yet: use its settings in your own ad account.'}
      </p>
    </div>
  );
};
