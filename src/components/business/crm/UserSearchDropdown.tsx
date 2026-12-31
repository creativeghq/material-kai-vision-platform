import React, { useState, useEffect } from 'react';
import { Search, User, Check } from 'lucide-react';
import { usersAPI } from '@/services/crm.service';
import { UserAvatar } from '@/components/core/ui/UserAvatar';
import { Button } from '@/components/core/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/core/ui/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/core/ui/popover';
import { Badge } from '@/components/core/ui/badge';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** Rows offered in the dropdown. The server pages, so this is a display cap, not a search cap. */
const PAGE_SIZE = 20;

interface UserSearchDropdownProps {
  onSelect: (userId: string) => void;
  excludeUserIds?: string[];
  placeholder?: string;
  selectedUserId?: string | null;
}

interface User {
  id: string;
  user_id?: string;
  email: string;
  user_profiles?: {
    full_name?: string;
    subscription_tier?: string;
  };
}

export function UserSearchDropdown({
  onSelect,
  excludeUserIds = [],
  placeholder = 'Search users by email or name...',
  selectedUserId,
}: UserSearchDropdownProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);

  // Fetch users when search changes
  useEffect(() => {
    const fetchUsers = async () => {
      if (search.length < 2) {
        setUsers([]);
        return;
      }

      setLoading(true);
      try {
        // `search` is honoured server-side now — crm-api used to accept the param and discard it,
        // leaving this component filtering the first 20 of up to 1000 in the browser (#366 BU-8).
        // Over-fetch by the exclusion count so excluded users cannot eat result slots.
        const response = await usersAPI.listUsers(PAGE_SIZE + excludeUserIds.length, 0, search);
        const filteredUsers = (response.data as User[])
          .filter((user) => !excludeUserIds.includes(user.id))
          .slice(0, PAGE_SIZE);
        setUsers(filteredUsers);
      } catch (error) {
        console.error('Error fetching users:', error);
        setUsers([]);
      } finally {
        setLoading(false);
      }
    };

    const debounce = setTimeout(fetchUsers, 300);
    return () => clearTimeout(debounce);
  }, [search, excludeUserIds]);

  // Load selected user if selectedUserId is provided
  useEffect(() => {
    const loadSelectedUser = async () => {
      if (selectedUserId) {
        try {
          const response = await usersAPI.getUser(selectedUserId);
          setSelectedUser(response.data);
        } catch (error) {
          console.error('Error loading selected user:', error);
        }
      } else {
        setSelectedUser(null);
      }
    };

    loadSelectedUser();
  }, [selectedUserId]);

  const handleSelect = (user: User) => {
    setSelectedUser(user);
    onSelect(user.id);
    setOpen(false);
    setSearch('');
  };

  const getTierBadgeColor = (tier?: string) => {
    switch (tier) {
      case 'pro':
        return 'bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))] border-transparent';
      case 'enterprise':
        return 'bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))] border-transparent';
      default:
        return 'bg-tile text-foreground border-transparent';
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between"
        >
          {selectedUser ? (
            <div className="flex items-center gap-2">
              <UserAvatar
                userId={selectedUser.user_id}
                name={selectedUser.user_profiles?.full_name || selectedUser.email}
                className="h-5 w-5"
                fallbackClassName="text-[9px]"
                fallback={<User className="h-4 w-4" />}
              />
              <span className="truncate">{selectedUser.email}</span>
              {selectedUser.user_profiles?.subscription_tier && (
                <Badge
                  variant="outline"
                  className={getTierBadgeColor(selectedUser.user_profiles.subscription_tier)}
                >
                  {selectedUser.user_profiles.subscription_tier}
                </Badge>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <Search className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[calc(100vw-2rem)] sm:w-[400px] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Type to search..."
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {loading && (
              <div className="py-6 text-center text-sm text-muted-foreground">
                Loading...
              </div>
            )}
            {!loading && search.length < 2 && (
              <CommandEmpty>Type at least 2 characters to search</CommandEmpty>
            )}
            {!loading && search.length >= 2 && users.length === 0 && (
              <CommandEmpty><NoneYet>No users found</NoneYet></CommandEmpty>
            )}
            {!loading && users.length > 0 && (
              <CommandGroup>
                {users.map((user) => (
                  <CommandItem
                    key={user.id}
                    value={user.id}
                    onSelect={() => handleSelect(user)}
                    className="cursor-pointer"
                  >
                    <div className="flex items-center justify-between w-full">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <UserAvatar
                            userId={user.user_id}
                            name={user.user_profiles?.full_name || user.email}
                            className="h-5 w-5"
                            fallbackClassName="text-[9px]"
                            fallback={<User className="h-4 w-4" />}
                          />
                          <span className="font-medium">{user.email}</span>
                        </div>
                        {user.user_profiles?.full_name && (
                          <span className="text-sm text-muted-foreground ml-6">
                            {user.user_profiles.full_name}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {user.user_profiles?.subscription_tier && (
                          <Badge
                            variant="outline"
                            className={getTierBadgeColor(user.user_profiles.subscription_tier)}
                          >
                            {user.user_profiles.subscription_tier}
                          </Badge>
                        )}
                        {selectedUserId === user.id && (
                          <Check className="h-4 w-4 text-primary" />
                        )}
                      </div>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

