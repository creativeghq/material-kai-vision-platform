import React from 'react';
import { ChevronDown, Loader2, MoreHorizontal } from 'lucide-react';

import { Button } from '@/components/core/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/core/ui/dropdown-menu';

interface HubMoreMenuProps {
  /** `DropdownMenuItem`s, icon first. With none, nothing renders. */
  children: React.ReactNode;
  label?: string;
  icon?: React.ComponentType<{ className?: string }>;
  /** Icon only, for a table row or a card. The label stays as its accessible name. */
  compact?: boolean;
  /** The menu IS the main action: the ways of adding one thing. */
  solid?: boolean;
  size?: 'default' | 'sm';
  /** An action from the menu is still running. */
  busy?: boolean;
}

/** MORE MENU — where a row of buttons keeps everything past its first three. */
export const HubMoreMenu: React.FC<HubMoreMenuProps> = ({
  children, label = 'More', icon: Icon = MoreHorizontal, compact = false, solid = false, size = 'sm', busy = false,
}) => {
  if (React.Children.toArray(children).length === 0) return null;
  const Mark = busy ? Loader2 : Icon;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size={size} variant={compact ? 'ghost' : solid ? 'default' : 'outline'} aria-label={compact ? label : undefined}>
          <Mark className={busy ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />{!compact && <span className={Icon === MoreHorizontal && !solid && label === 'More' ? 'max-sm:sr-only' : undefined}>{label}</span>}
          {(solid || Icon !== MoreHorizontal) && !compact && <ChevronDown className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="[&_[role=menuitem]]:gap-2 [&_[role=menuitem]_svg]:h-4 [&_[role=menuitem]_svg]:w-4 [&_[role=menuitem]_svg]:shrink-0"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
