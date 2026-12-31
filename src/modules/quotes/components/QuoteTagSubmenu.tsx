import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from 'lucide-react';

import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/core/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/utils/errorText';
import { quotesService, type StatusTag } from '../services/QuotesService';

const NO_TAG = 'none';

export const QuoteTagSubmenu: React.FC<{
  quoteId: string;
  workspaceId: string;
  value: string | null;
  onChanged: () => void | Promise<void>;
}> = ({ quoteId, workspaceId, value, onChanged }) => {
  const { toast } = useToast();
  const [tags, setTags] = useState<StatusTag[]>([]);

  useEffect(() => {
    quotesService.getStatusTags(workspaceId).then(setTags, (err) =>
      toast({ title: 'Could not load the status tags', description: getErrorMessage(err), variant: 'destructive' }));
  }, [workspaceId, toast]);

  const choose = async (next: string) => {
    try {
      await quotesService.updateQuote(quoteId, { status_tag_id: next === NO_TAG ? null : next });
      await onChanged();
    } catch (err) {
      toast({ title: 'Could not change the status tag', description: getErrorMessage(err), variant: 'destructive' });
    }
  };

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger><Tag className="mr-2 h-4 w-4" /> Status tag</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-56">
        <DropdownMenuRadioGroup value={value ?? NO_TAG} onValueChange={(next) => void choose(next)}>
          <DropdownMenuRadioItem value={NO_TAG}>No tag</DropdownMenuRadioItem>
          {tags.map((tag) => <DropdownMenuRadioItem key={tag.id} value={tag.id}>{tag.name}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link to="/quotes/settings/status-tags">Manage tags</Link></DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
};
