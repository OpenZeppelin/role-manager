/**
 * SF-2 (sac-admin-views): the three page hooks over a mocked access-control service.
 *
 * Roles, Authorized Accounts and Dashboard hooks run for real, under one QueryClient, so the
 * shared admin query, the counts and the lists are checked together (INV-6, INV-19). Only the
 * adapter service, the selected contract, the wallet, local storage and analytics are mocked.
 * Render and prop/state invariants: INV-1, 2, 3, 5, 6, 7, 9, 13, 14, 16, 19.
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccessControlCapabilities, NetworkConfig } from '@openzeppelin/ui-types';

import {
  ACCESS_CONTROL_CAPABILITIES,
  BURNER,
  caps,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  EVM_NETWORK,
  ISSUED_ADMIN_INFO,
  ISSUED_ASSET_CAPABILITIES,
  MINTER,
  MIXED_CASE_ADMIN,
  NAMED_NO_ADMIN_CAPABILITIES,
  NO_ADMIN_INFO,
  OTHER_ADMIN,
  OWNABLE_ONLY_CAPABILITIES,
  selectedContractState,
  STELLAR_NETWORK,
  TWO_ENUMERATED_ROLES,
  TWO_STEP_ADMIN_CAPABILITIES,
  VAULT_KEEPER_CAPABILITIES,
  VAULT_KEEPER_DESCRIPTION,
  VAULT_KEEPER_NAME,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import {
  ADMIN_ROLE_DESCRIPTION,
  ADMIN_ROLE_ID,
  ADMIN_ROLE_NAME,
  OWNER_ROLE_ID,
  SINGLE_ADMIN_ROLE_DESCRIPTION,
} from '../../constants/roles';
import { queryKeys } from '../queryKeys';
import { useAuthorizedAccountsPageData } from '../useAuthorizedAccountsPageData';
import { useDashboardData } from '../useDashboardData';
import { useRolesPageData } from '../useRolesPageData';

// =============================================================================
// Mocks (edges only)
// =============================================================================

const h = vi.hoisted(() => {
  let descriptions: Record<string, string> = {};
  const listeners = new Set<() => void>();
  return {
    selected: null as unknown,
    wallet: { address: undefined as string | undefined, isConnected: false },
    descriptionStore: {
      get: () => descriptions,
      set: (next: Record<string, string>) => {
        descriptions = next;
        listeners.forEach((l) => l());
      },
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    // Stable like the real hook's state, so memoised role lists keep their identity
    aliasesState: {
      aliases: {},
      isLoading: false,
      updateAlias: async () => undefined,
      clearAlias: async () => undefined,
    },
    analytics: new Proxy({} as Record<string, () => void>, { get: () => () => undefined }),
  };
});

vi.mock('@/hooks/useSelectedContract', () => ({ useSelectedContract: () => h.selected }));
vi.mock('@openzeppelin/ui-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openzeppelin/ui-react')>()),
  useDerivedAccountStatus: () => h.wallet,
}));
vi.mock('@/hooks/useBlockPollInterval', () => ({ useBlockPollInterval: () => 10_000 }));
vi.mock('@/hooks/useCustomRoleDescriptions', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useCustomRoleDescriptions: () => {
      const descriptions = useSyncExternalStore(
        h.descriptionStore.subscribe,
        h.descriptionStore.get
      );
      return {
        descriptions,
        isLoading: false,
        updateDescription: async (roleId: string, description: string) =>
          h.descriptionStore.set({ ...h.descriptionStore.get(), [roleId]: description }),
        clearDescription: async (roleId: string) => {
          const next = { ...h.descriptionStore.get() };
          delete next[roleId];
          h.descriptionStore.set(next);
        },
      };
    },
  };
});
vi.mock('@/hooks/useCustomRoleAliases', () => ({
  useCustomRoleAliases: () => h.aliasesState,
}));
vi.mock('@/hooks/useRoleManagerAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../useRoleManagerAnalytics')>()),
  useRoleManagerAnalytics: () => h.analytics,
}));

// =============================================================================
// Harness
// =============================================================================

interface ThreeViews {
  roles: ReturnType<typeof useRolesPageData>;
  accounts: ReturnType<typeof useAuthorizedAccountsPageData>;
  dashboard: ReturnType<typeof useDashboardData>;
}

function mountAll(
  setup: MockServiceSetup,
  network: NetworkConfig = STELLAR_NETWORK,
  queryClient = createQueryClient(),
  onRender?: (views: ThreeViews) => void
) {
  const mock = createMockService(setup);
  const runtime = createRuntime(mock.service, network);
  h.selected = selectedContractState(runtime, network);
  const rendered = renderHook(
    (): ThreeViews => {
      const views = {
        roles: useRolesPageData(),
        accounts: useAuthorizedAccountsPageData(),
        dashboard: useDashboardData(runtime, CONTRACT_ADDRESS, {
          networkId: network.id,
          networkName: network.name,
          label: 'Test Asset',
          isContractRegistered: true,
        }),
      };
      onRender?.(views);
      return views;
    },
    { wrapper: createWrapper(queryClient) }
  );
  return { ...rendered, mock, queryClient };
}

type Mounted = ReturnType<typeof mountAll>;

async function settled(m: Mounted): Promise<void> {
  await waitFor(() => {
    const { roles, accounts, dashboard } = m.result.current;
    expect(roles.isLoading).toBe(false);
    expect(accounts.isLoading).toBe(false);
    expect(dashboard.isLoading).toBe(false);
  });
}

/** What a user reads off the three views, for comparing two runs. */
function observable(m: Mounted) {
  const { roles, accounts, dashboard } = m.result.current;
  return {
    roles: roles.roles,
    selectedRoleId: roles.selectedRoleId,
    roleIdentifiers: roles.roleIdentifiers,
    rolesNoAdmin: roles.showNoAdminState,
    rolesAccessModel: roles.accessModel,
    accounts: accounts.allAccounts,
    availableRoles: accounts.availableRoles,
    showRoleActions: accounts.showRoleActions,
    accountsNoAdmin: accounts.showNoAdminState,
    rolesCount: dashboard.rolesCount,
    uniqueAccountsCount: dashboard.uniqueAccountsCount,
    isRolesCountSupported: dashboard.isRolesCountSupported,
  };
}

beforeEach(() => {
  h.descriptionStore.set({});
  h.wallet = { address: undefined, isConnected: false };
});

afterEach(() => {
  vi.clearAllMocks();
});

// =============================================================================
// INV-1, INV-3, INV-6: issued asset (scenarios #1, #2)
// =============================================================================

describe('issued asset: one admin role, one account, counts of 1 (INV-1, INV-3, INV-6)', () => {
  it('INV-1: Roles lists exactly one role, the admin, with the adapter admin as its only member, selected', async () => {
    const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await settled(m);
    const { roles } = m.result.current;

    expect(roles.roles).toHaveLength(1);
    expect(roles.roles[0]).toMatchObject({
      roleId: ADMIN_ROLE_ID,
      roleName: 'Asset Admin',
      members: [CONTRACT_ADMIN],
      isAdminRole: true,
      isOwnerRole: false,
    });
    expect(roles.selectedRoleId).toBe(ADMIN_ROLE_ID);
    expect(roles.selectedRole?.members).toEqual([CONTRACT_ADMIN]);
    expect(roles.roles.some((r) => r.roleId === OWNER_ROLE_ID)).toBe(false);
    expect(roles.accessModel).toBe('single-admin');
    expect(roles.showNoAdminState).toBe(false);
    expect(roles.hasError).toBe(false);
  });

  it('INV-3: Authorized Accounts has one active row with one badge, one filter entry and no role actions', async () => {
    const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await settled(m);
    const { accounts } = m.result.current;

    expect(accounts.allAccounts).toHaveLength(1);
    expect(accounts.allAccounts[0]).toMatchObject({
      address: CONTRACT_ADMIN,
      status: 'active',
      dateAdded: null,
      roles: [{ id: ADMIN_ROLE_ID, name: 'Asset Admin' }],
    });
    expect(accounts.availableRoles).toEqual([{ id: ADMIN_ROLE_ID, name: 'Asset Admin' }]);
    expect(accounts.showRoleActions).toBe(false);
    expect(accounts.showNoAdminState).toBe(false);
    expect(accounts.accessModel).toBe('single-admin');
  });

  it('INV-6: the dashboard counts 1 role and 1 account, shown as a number, equal to the pages', async () => {
    const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await settled(m);
    const { roles, accounts, dashboard } = m.result.current;

    expect(dashboard.rolesCount).toBe(1);
    expect(dashboard.uniqueAccountsCount).toBe(1);
    expect(dashboard.isRolesCountSupported).toBe(true);
    expect(dashboard.hasError).toBe(false);
    expect(dashboard.rolesCount).toBe(roles.roles.length);
    expect(dashboard.uniqueAccountsCount).toBe(accounts.allAccounts.length);
  });

  it('INV-7, INV-10: no ownership read; the admin is read once for all three hooks', async () => {
    const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await settled(m);

    expect(m.mock.getOwnership).not.toHaveBeenCalled();
    expect(m.mock.getAdminInfo).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// INV-2: admin text from the adapter, with fallbacks (scenario #7)
// =============================================================================

describe('INV-2: the admin name and description come from the adapter', () => {
  it('scenario #7: another adapter’s name and description reach every surface unchanged', async () => {
    const m = mountAll({ capabilities: VAULT_KEEPER_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await settled(m);
    const { roles, accounts } = m.result.current;

    expect(roles.roles[0].roleName).toBe(VAULT_KEEPER_NAME);
    expect(roles.roles[0].description).toBe(VAULT_KEEPER_DESCRIPTION);
    expect(roles.roles[0].isCustomDescription).toBe(false);
    expect(roles.roleIdentifiers).toEqual([
      { identifier: ADMIN_ROLE_ID, name: VAULT_KEEPER_NAME, description: VAULT_KEEPER_DESCRIPTION },
    ]);
    expect(accounts.allAccounts[0].roles).toEqual([{ id: ADMIN_ROLE_ID, name: VAULT_KEEPER_NAME }]);
    expect(accounts.availableRoles).toEqual([{ id: ADMIN_ROLE_ID, name: VAULT_KEEPER_NAME }]);
  });

  it('a single admin with no labels uses the generic fallbacks, not the two-step text', async () => {
    const m = mountAll({
      capabilities: caps({ hasSingleAdmin: true }),
      adminInfo: ISSUED_ADMIN_INFO,
    });
    await settled(m);
    expect(m.result.current.roles.roles[0]).toMatchObject({
      roleName: ADMIN_ROLE_NAME,
      description: SINGLE_ADMIN_ROLE_DESCRIPTION,
    });
  });

  it('INV-13: a two-step contract with no labels keeps today’s two constants exactly', async () => {
    const m = mountAll({
      capabilities: TWO_STEP_ADMIN_CAPABILITIES,
      roles: TWO_ENUMERATED_ROLES,
      adminInfo: { admin: OTHER_ADMIN, state: 'active' },
    });
    await settled(m);
    const admin = m.result.current.roles.roles.find((r) => r.roleId === ADMIN_ROLE_ID);
    expect(admin).toMatchObject({
      roleName: ADMIN_ROLE_NAME,
      description: ADMIN_ROLE_DESCRIPTION,
      members: [OTHER_ADMIN],
    });
  });
});

// =============================================================================
// INV-5, INV-27: no-admin shapes (scenarios #3, #8)
// =============================================================================

describe('no admin: one state, never a blank page (INV-5, scenario #3, #8)', () => {
  it('named no-admin (access model none): no-admin state on both pages, counts 0, no admin or ownership read', async () => {
    const m = mountAll({ capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    await settled(m);
    const { roles, accounts, dashboard } = m.result.current;

    expect(roles.accessModel).toBe('none');
    expect(roles.showNoAdminState).toBe(true);
    expect(roles.roles).toEqual([]);
    expect(roles.hasError).toBe(false);
    expect(accounts.showNoAdminState).toBe(true);
    expect(accounts.allAccounts).toEqual([]);
    expect(accounts.hasError).toBe(false);
    expect(dashboard.rolesCount).toBe(0);
    expect(dashboard.uniqueAccountsCount).toBe(0);
    expect(dashboard.isRolesCountSupported).toBe(true);
    expect(dashboard.hasError).toBe(false);
    expect(m.mock.getAdminInfo).not.toHaveBeenCalled();
    expect(m.mock.getOwnership).not.toHaveBeenCalled();
  });

  it('scenario #8: hasSingleAdmin false and { admin: null } with no state is no-admin, not renounced', async () => {
    const m = mountAll({
      capabilities: caps({ hasSingleAdmin: false, labels: { contractType: 'Named' } }),
      adminInfo: NO_ADMIN_INFO,
    });
    await settled(m);
    expect(m.result.current.roles.showNoAdminState).toBe(true);
    expect(m.result.current.roles.adminState).toBeNull();
    expect(m.result.current.roles.roles).toEqual([]);
  });

  it('a single admin that reads { admin: null } gives the no-admin state and 0 / 0', async () => {
    const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: NO_ADMIN_INFO });
    await settled(m);
    const { roles, accounts, dashboard } = m.result.current;

    expect(roles.showNoAdminState).toBe(true);
    expect(roles.roles).toEqual([]);
    expect(roles.selectedRole).toBeNull();
    expect(accounts.showNoAdminState).toBe(true);
    expect(accounts.allAccounts).toEqual([]);
    expect(dashboard.rolesCount).toBe(0);
    expect(dashboard.uniqueAccountsCount).toBe(0);
    expect(roles.hasError || accounts.hasError || dashboard.hasError).toBe(false);
  });

  it.each([
    ['empty string', ''],
    ['whitespace', '   '],
  ])(
    'A1: an admin of %s counts as no admin on every view, never a blank page',
    async (_, admin) => {
      const m = mountAll({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: { admin } });
      await settled(m);
      const { roles, accounts, dashboard } = m.result.current;

      expect(roles.roles).toEqual([]);
      expect(roles.showNoAdminState).toBe(true);
      expect(accounts.showNoAdminState).toBe(true);
      expect(accounts.allAccounts).toEqual([]);
      expect(dashboard.uniqueAccountsCount).toBe(0);
    }
  );
});

// =============================================================================
// INV-6, INV-12, INV-14: a single admin beside roles
// =============================================================================

describe('INV-14: a single admin beside AccessControl is added, never substituted', () => {
  const both = caps({ hasAccessControl: true, hasEnumerableRoles: true, hasSingleAdmin: true });

  it('admin present: one more role, standard filters and actions kept, counts include the admin once', async () => {
    const m = mountAll({
      capabilities: both,
      roles: TWO_ENUMERATED_ROLES,
      adminInfo: ISSUED_ADMIN_INFO,
    });
    await settled(m);
    const { roles, accounts, dashboard } = m.result.current;

    expect(roles.accessModel).toBe('standard');
    expect(roles.roles.map((r) => r.roleId)).toEqual([ADMIN_ROLE_ID, 'MINTER_ROLE', 'BURNER_ROLE']);
    expect(roles.roles.filter((r) => r.roleId === ADMIN_ROLE_ID)).toHaveLength(1);
    expect(accounts.showRoleActions).toBe(true);
    expect(accounts.availableRoles.map((r) => r.id)).toEqual(
      expect.arrayContaining([OWNER_ROLE_ID, ADMIN_ROLE_ID, 'MINTER_ROLE', 'BURNER_ROLE'])
    );
    expect(accounts.allAccounts).toHaveLength(3);
    expect(dashboard.rolesCount).toBe(3);
    expect(dashboard.uniqueAccountsCount).toBe(3);
    expect(roles.showNoAdminState || accounts.showNoAdminState).toBe(false);
  });

  it('admin null: no admin role (A3), never the no-admin state, no error', async () => {
    const m = mountAll({
      capabilities: both,
      roles: TWO_ENUMERATED_ROLES,
      adminInfo: NO_ADMIN_INFO,
    });
    await settled(m);
    const { roles, accounts, dashboard } = m.result.current;

    expect(roles.roles.map((r) => r.roleId)).toEqual(['MINTER_ROLE', 'BURNER_ROLE']);
    expect(roles.showNoAdminState).toBe(false);
    expect(accounts.showNoAdminState).toBe(false);
    expect(dashboard.rolesCount).toBe(2);
    expect(roles.hasError || accounts.hasError || dashboard.hasError).toBe(false);
  });

  it('INV-6, INV-12: an admin that is also a role member, in another case, is one account', async () => {
    const lowerMinterAdmin = { admin: MINTER.toLowerCase(), state: 'active' as const };
    const m = mountAll({
      capabilities: both,
      roles: TWO_ENUMERATED_ROLES,
      adminInfo: lowerMinterAdmin,
    });
    await settled(m);
    const { accounts, dashboard } = m.result.current;

    expect(dashboard.uniqueAccountsCount).toBe(2);
    expect(accounts.allAccounts).toHaveLength(2);
    const minter = accounts.allAccounts.find((a) => a.address === MINTER);
    expect(minter?.roles.map((r) => r.id).sort()).toEqual([ADMIN_ROLE_ID, 'MINTER_ROLE'].sort());
    expect(dashboard.uniqueAccountsCount).toBe(accounts.allAccounts.length);
  });
});

// =============================================================================
// INV-7: nothing pending for a one-step admin (A2)
// =============================================================================

describe('INV-7: a single admin never shows a pending transfer (A2)', () => {
  it('an adapter-sent pending state and pendingTransfer are dropped; no owner role, no ownership read', async () => {
    const m = mountAll({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: {
        admin: CONTRACT_ADMIN,
        state: 'pending',
        pendingTransfer: { pendingAdmin: OTHER_ADMIN, expirationBlock: 999_999 },
      },
    });
    await settled(m);
    const { roles } = m.result.current;

    expect(roles.pendingAdminTransfer).toBeNull();
    expect(roles.adminState).toBeNull();
    expect(roles.currentBlock).toBeNull();
    expect(roles.roles.some((r) => r.roleId === OWNER_ROLE_ID)).toBe(false);
    expect(m.mock.getOwnership).not.toHaveBeenCalled();
  });

  it('INV-13: a two-step contract still shows its pending admin transfer', async () => {
    const pendingTransfer = { pendingAdmin: OTHER_ADMIN, expirationBlock: 999_999 };
    const m = mountAll({
      capabilities: TWO_STEP_ADMIN_CAPABILITIES,
      roles: TWO_ENUMERATED_ROLES,
      adminInfo: { admin: CONTRACT_ADMIN, state: 'pending', pendingTransfer },
    });
    await settled(m);
    expect(m.result.current.roles.pendingAdminTransfer).toEqual(pendingTransfer);
    expect(m.result.current.roles.adminState).toBe('pending');
  });
});

// =============================================================================
// INV-9, INV-13: the new fields for every existing contract shape
// =============================================================================

describe('INV-13: existing contracts get the new fields at today’s values', () => {
  const shapes: Array<[string, AccessControlCapabilities, boolean]> = [
    ['AccessControl', ACCESS_CONTROL_CAPABILITIES, true],
    ['Ownable only', OWNABLE_ONLY_CAPABILITIES, true],
    ['two-step admin + AccessControl', TWO_STEP_ADMIN_CAPABILITIES, true],
    ['two-step admin only', caps({ hasTwoStepAdmin: true }), false],
  ];

  it.each(shapes)(
    '%s: standard, never no-admin, role actions as before, roles card as before',
    async (_, capabilities, expectRoleActions) => {
      const m = mountAll({
        capabilities,
        roles: TWO_ENUMERATED_ROLES,
        ownership: { owner: OTHER_ADMIN },
        adminInfo: { admin: OTHER_ADMIN, state: 'active' },
      });
      await settled(m);
      const { roles, accounts, dashboard } = m.result.current;

      expect(roles.accessModel).toBe('standard');
      expect(accounts.accessModel).toBe('standard');
      expect(dashboard.accessModel).toBe('standard');
      expect(roles.showNoAdminState).toBe(false);
      expect(accounts.showNoAdminState).toBe(false);
      expect(accounts.showRoleActions).toBe(expectRoleActions);
      expect(dashboard.isRolesCountSupported).toBe(capabilities.hasAccessControl);
    }
  );

  it('INV-10: a cached admin for a two-step contract adds no row and no count (shared query key)', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.contractAdminInfo(CONTRACT_ADDRESS), {
      admin: CONTRACT_ADMIN,
      state: 'active',
    });
    const seeded = mountAll(
      { capabilities: TWO_STEP_ADMIN_CAPABILITIES, roles: TWO_ENUMERATED_ROLES },
      STELLAR_NETWORK,
      queryClient
    );
    await settled(seeded);
    const { accounts, dashboard } = seeded.result.current;

    expect(accounts.allAccounts.map((a) => a.address).sort()).toEqual([BURNER, MINTER].sort());
    expect(dashboard.uniqueAccountsCount).toBe(2);
    expect(dashboard.rolesCount).toBe(2);
  });
});

describe('INV-9: accessModel is null until a contract and its capabilities are there', () => {
  it('no contract selected: null on all three hooks, no no-admin state', async () => {
    const mock = createMockService();
    const runtime = createRuntime(mock.service);
    h.selected = { ...selectedContractState(runtime), selectedContract: null };
    const { result } = renderHook(
      () => ({
        roles: useRolesPageData(),
        accounts: useAuthorizedAccountsPageData(),
        dashboard: useDashboardData(runtime, '', {
          networkId: 'x',
          networkName: 'x',
          isContractRegistered: true,
        }),
      }),
      { wrapper: createWrapper(createQueryClient()) }
    );

    expect(result.current.roles.accessModel).toBeNull();
    expect(result.current.accounts.accessModel).toBeNull();
    expect(result.current.dashboard.accessModel).toBeNull();
    expect(result.current.roles.showNoAdminState).toBe(false);
    expect(result.current.accounts.showNoAdminState).toBe(false);
    expect(mock.getCapabilities).not.toHaveBeenCalled();
  });

  it('capabilities still loading: null, and no no-admin state', () => {
    const m = mountAll({ capabilities: () => new Promise(() => {}) });
    expect(m.result.current.roles.accessModel).toBeNull();
    expect(m.result.current.roles.showNoAdminState).toBe(false);
    expect(m.result.current.accounts.showNoAdminState).toBe(false);
    expect(m.result.current.dashboard.rolesCount).toBeNull();
  });
});

// =============================================================================
// INV-16: capabilities only, any ecosystem
// =============================================================================

describe('INV-16: the views depend on the adapter’s answers only', () => {
  it('the same capabilities on a Stellar and an EVM network give deep-equal views', async () => {
    const setup = {
      capabilities: VAULT_KEEPER_CAPABILITIES,
      adminInfo: { admin: MIXED_CASE_ADMIN, state: 'active' as const },
    };
    const stellar = mountAll(setup, STELLAR_NETWORK);
    await settled(stellar);
    const stellarView = observable(stellar);
    stellar.unmount();

    const evm = mountAll(setup, EVM_NETWORK);
    await settled(evm);

    expect(observable(evm)).toEqual(stellarView);
    expect(observable(evm).roles[0].roleName).toBe(VAULT_KEEPER_NAME);
    expect(observable(evm).accounts[0].address).toBe(MIXED_CASE_ADMIN);
  });

  it.each([['contract' as const], ['account' as const], [undefined]])(
    'adminAddressKind %s changes nothing on the read pages',
    async (kind) => {
      const m = mountAll({
        capabilities: ISSUED_ASSET_CAPABILITIES,
        adminInfo: {
          admin: CONTRACT_ADMIN,
          state: 'active',
          ...(kind ? { adminAddressKind: kind } : {}),
        },
      });
      await settled(m);
      expect(observable(m)).toMatchObject({
        roles: [expect.objectContaining({ members: [CONTRACT_ADMIN] })],
        accounts: [expect.objectContaining({ address: CONTRACT_ADMIN })],
        rolesCount: 1,
        uniqueAccountsCount: 1,
        showRoleActions: false,
      });
    }
  );
});

// =============================================================================
// INV-19: one source for the admin
// =============================================================================

describe('INV-19: every view shows the adapter’s admin, character for character', () => {
  it('a mixed-case admin is shown unchanged on Roles and Authorized Accounts', async () => {
    const m = mountAll({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: { admin: MIXED_CASE_ADMIN, state: 'active' },
    });
    await settled(m);
    expect(m.result.current.roles.roles[0].members).toEqual([MIXED_CASE_ADMIN]);
    expect(m.result.current.accounts.allAccounts[0].address).toBe(MIXED_CASE_ADMIN);
  });

  it('after the admin changes and the query is invalidated once, all three views move together', async () => {
    let current = CONTRACT_ADMIN;
    const seen: Array<{ roles?: string; accounts?: string; count: number | null }> = [];
    let recording = false;
    const m = mountAll(
      {
        capabilities: ISSUED_ASSET_CAPABILITIES,
        adminInfo: async () => ({ admin: current, state: 'active' }),
      },
      STELLAR_NETWORK,
      createQueryClient(),
      ({ roles, accounts, dashboard }) => {
        if (!recording) return;
        seen.push({
          roles: roles.roles[0]?.members[0],
          accounts: accounts.allAccounts[0]?.address,
          count: dashboard.uniqueAccountsCount,
        });
      }
    );
    await settled(m);

    recording = true;
    current = OTHER_ADMIN;
    await act(async () => {
      await m.queryClient.invalidateQueries({
        queryKey: queryKeys.contractAdminInfo(CONTRACT_ADDRESS),
      });
    });
    await waitFor(() => expect(m.result.current.roles.roles[0]?.members).toEqual([OTHER_ADMIN]));

    const { roles, accounts, dashboard } = m.result.current;
    expect(roles.roles[0].members).toEqual([OTHER_ADMIN]);
    expect(accounts.allAccounts.map((a) => a.address)).toEqual([OTHER_ADMIN]);
    expect(dashboard.uniqueAccountsCount).toBe(1);
    // Every render during the change shows one admin on both lists, never the old beside the new
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.roles).toBe(s.accounts);
      expect(s.count).toBe(1);
    }
    expect(seen[seen.length - 1]?.roles).toBe(OTHER_ADMIN);
    expect(m.mock.getAdminInfo).toHaveBeenCalledTimes(2);
  });
});
