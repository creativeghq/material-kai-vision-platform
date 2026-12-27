import React from 'react';
import { Layers, MessagesSquare } from 'lucide-react';
import { PlatformIcon } from '@/components/core/icons/PlatformIcon';
import type { InboxMode } from '../inboxModes';

export const WhatsAppIcon: React.FC<{ className?: string }> = ({ className }) => <PlatformIcon platform="whatsapp" className={className} />;

export const ChannelIcon: React.FC<{ mode: InboxMode; className?: string; monochrome?: boolean }> = ({ mode, className = 'h-4 w-4 shrink-0', monochrome }) => {
  if (mode === 'all') return <Layers className={className} aria-hidden />;
  if (mode === 'platform') return <MessagesSquare className={className} aria-hidden />;
  return <PlatformIcon platform={mode} className={className} monochrome={monochrome} />;
};
