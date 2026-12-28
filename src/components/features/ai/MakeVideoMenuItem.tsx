import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Clapperboard } from 'lucide-react';

import { DropdownMenuItem } from '@/components/core/ui/dropdown-menu';
import { useEntitlements } from '@/hooks/useEntitlements';
import { usePermissions } from '@/hooks/usePermissions';
import { buildCreateVideoUrl } from '@/utils/testOnRoom';

/** Opens the agent on the videos one record can fill. Shown only to who may make them. */
export const MakeVideoMenuItem: React.FC<{ kind: 'product' | 'project' | 'property'; id: string; name: string; onOpen?: () => void }> = ({ kind, id, name, onOpen }) => {
  const navigate = useNavigate();
  const { isModuleAvailable } = useEntitlements();
  const { can } = usePermissions();
  if (!isModuleAvailable('creative-studio') || !can('marketing.seo') || !can('agent.use')) return null;
  return (
    <DropdownMenuItem onSelect={() => { navigate(buildCreateVideoUrl(kind, id, name)); onOpen?.(); }}>
      <Clapperboard className="mr-2 h-4 w-4" />Make a video
    </DropdownMenuItem>
  );
};
