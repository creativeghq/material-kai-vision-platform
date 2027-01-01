import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/marketplaceService', () => ({ marketplaceService: {} }));
vi.mock('@/contexts/WorkspaceContext', () => ({ useWorkspace: () => ({}) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({}) }));

import { marketplaceJoinState } from '@/hooks/useMarketplaceParticipation';

describe('marketplaceJoinState', () => {
  it.each([
    [null, 'not_joined'],
    [{ status: 'pending', enabled: true }, 'pending'],
    [{ status: 'pending', enabled: false }, 'not_joined'],
    [{ status: 'rejected', enabled: true }, 'declined'],
    [{ status: 'approved', enabled: true }, 'active'],
    [{ status: 'approved', enabled: false }, 'paused'],
  ] as const)('%o is %s', (part, expected) => {
    expect(marketplaceJoinState(part)).toBe(expected);
  });
});
