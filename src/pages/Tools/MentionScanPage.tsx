import { useState } from 'react';
import { MessageSquareText } from 'lucide-react';

import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { mentionScan } from '@/services/publicToolsService';
import { PublicScanPage } from './PublicScanPage';
import { MentionResultsCard } from './toolsShared';

export default function MentionScanPage() {
  const [subjectLabel, setSubjectLabel] = useState('');
  const [country, setCountry] = useState('');

  return (
    <PublicScanPage
      kind="mention"
      icon={MessageSquareText}
      title="Mention Scan"
      intro="Type a brand or product. See recent press mentions and outlet coverage from across the web."
      subject={subjectLabel}
      subjectError="Subject must be at least 2 characters."
      scan={(turnstileToken, accessToken) => mentionScan({
        turnstileToken,
        subjectLabel: subjectLabel.trim(),
        countryCode: country.trim().toUpperCase() || undefined,
        accessToken,
      })}
      renderResult={(result) => <MentionResultsCard data={result} />}
      fields={<>
      <div className="sm:col-span-2">
        <Label htmlFor="subject-label">Brand or Product to Monitor</Label>
        <Input
          id="subject-label"
          placeholder="e.g. Kohler, Roca, Geberit AquaClean Mera"
          value={subjectLabel}
          onChange={(e) => setSubjectLabel(e.target.value)}
          maxLength={200}
          autoFocus
        />
      </div>
      <div>
        <Label htmlFor="mention-country">Country (ISO 2-letter, optional)</Label>
        <Input id="mention-country" placeholder="GR, DE, US…" value={country} onChange={(e) => setCountry(e.target.value)} maxLength={2} />
      </div>
      </>}
    />
  );
}
