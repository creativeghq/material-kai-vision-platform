import React from 'react';
import type { LucideIcon } from 'lucide-react';

import { AgentAvatar } from '@/components/features/ai/AgentAvatar';
import { cn } from '@/lib/utils';

/** NOTICE: the one thing worth pointing at on a page, on a warm dark ground in both themes. */
export const HubNotice: React.FC<{
  icon?: LucideIcon;
  label: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}> = ({ icon: Icon, label, title, children, action, className }) => (
  <section className={cn('on-photo rounded-[1.5rem] bg-[hsl(var(--notice))] p-6 text-white', className)}>
    <div className="flex items-center gap-2.5 text-sm text-white/80">
      <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-white/15">
        {Icon ? <Icon className="h-[18px] w-[18px]" /> : <AgentAvatar agentId="kai" className="h-9 w-9" />}
      </span>
      {label}
    </div>
    <div className="mt-3 text-[1.375rem] font-medium leading-tight tracking-tight">{title}</div>
    {children && <div className="mt-2.5 text-sm leading-relaxed text-white/90">{children}</div>}
    {action && <div className="mt-4">{action}</div>}
  </section>
);
