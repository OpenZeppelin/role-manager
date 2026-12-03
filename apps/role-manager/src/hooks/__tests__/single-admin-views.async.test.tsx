/**
 * SF-2 (sac-admin-views): async, error and interaction behaviour of the three page hooks over a
 * mocked access-control service (real hooks, real react-query).
 * INV-10, 22, 23, 24, 25, 26, 27, 28, 29; scenarios #5 and #9; the settle-poll option (code
 * OQ-5, commit 8fd912a).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdminInfo } from '@openzeppelin/ui-types';

import {
  ACCESS_CONTROL_CAPABILITIES,
  caps,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  ISSUED_ADMIN_INFO,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  never,
  NO_ADMIN_INFO,
  OTHER_ADMIN,
  OWNABLE_ONLY_CAPABILITIES,
  selectedContractState,
  STELLAR_NETWORK,
  TWO_ENUMERATED_ROLES,
  TWO_STEP_ADMIN_CAPABILITIES,
  VAULT_KEEPER_CAPABILITIES,
  VAULT_KEEPER_DESCRIPTION,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import {
  ADMIN_ROLE_ID,
  ADMIN_UNREADABLE_MESSAGE,
  SINGLE_ADMIN_ROLE_DESCRIPTION,
} from '../../constants/roles';
import { queryKeys } from '../queryKeys';
import { useAuthorizedAccountsPageData } from '../useAuthorizedAccountsPageData';
import { useContractRolesEnriched } from '../useContractRolesEnriched';
import { useDashboardData } from '../useDashboardData';
import { useRolesPageData } from '../useRolesPageData';

// =============================================================================
// Mocks (edges only; same as single-admin-views.render.test.tsx)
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

type Which = 'roles' | 'accounts' | 'dashboard';

interface Views {
  roles: ReturnType<typeof useRolesPageData>;
  accounts: ReturnType<typeof useAuthorizedAccountsPageData>;
  dashboard: ReturnType<typeof useDashboardData>;
}

type Runtime = ReturnType<typeof createRuntime>;

const DASHBOARD_OPTIONS = {
  networkId: STELLAR_NETWORK.id,
  networkName: STELLAR_NETWORK.name,
  label: 'Test Asset',
  isContractRegistered: true,
};

function useRolesView(): Partial<Views> {
  return { roles: useRolesPageData() };
}
function useAccountsView(): Partial<Views> {
  return { accounts: useAuthorizedAccountsPageData() };
}
function useDashboardView(runtime: Runtime): Partial<Views> {
  return { dashboard: useDashboardData(runtime, CONTRACT_ADDRESS, DASHBOARD_OPTIONS) };
}
function useRolesAndAccountsView(): Partial<Views> {
  return { roles: useRolesPageData(), accounts: useAuthorizedAccountsPageData() };
}
function useAllViews(runtime: Runtime): Partial<Views> {
  return {
    roles: useRolesPageData(),
    accounts: useAuthorizedAccountsPageData(),
    dashboard: useDashboardData(runtime, CONTRACT_ADDRESS, DASHBOARD_OPTIONS),
  };
}

/** Each page alone (for per-page call counts), or several under one render and QueryClient. */
const VIEW_HOOKS: Record<string, (runtime: Runtime) => Partial<Views>> = {
  roles: useRolesView,
  accounts: useAccountsView,
  dashboard: useDashboardView,
  'roles+accounts': useRolesAndAccountsView,
  'roles+accounts+dashboard': useAllViews,
};

/** Mount one hook (for per-page call counts) or all three under one QueryClient. */
function mount(
  setup: MockServiceSetup,
  which: Which[] = ['roles', 'accounts', 'dashboard'],
  options: { queryClient?: QueryClient; onRender?: (v: Partial<Views>) => void } = {}
) {
  const queryClient = options.queryClient ?? createQueryClient();
  const mock = createMockService(setup);
  const runtime = createRuntime(mock.service);
  h.selected = selectedContractState(runtime);
  const useViews = VIEW_HOOKS[which.join('+')];
  const rendered = renderHook(
    (): Partial<Views> => {
      const views = useViews(runtime);
      options.onRender?.(views);
      return views;
    },
    { wrapper: createWrapper(queryClient) }
  );
  return { ...rendered, mock, queryClient, runtime };
}

type Mounted = ReturnType<typeof mount>;

function current(m: Mounted): Views {
  return m.result.current as Views;
}

async function settled(m: Mounted): Promise<void> {
  await waitFor(() => {
    const v = m.result.current;
    expect(v.roles?.isLoading ?? false).toBe(false);
    expect(v.accounts?.isLoading ?? false).toBe(false);
    expect(v.dashboard?.isLoading ?? false).toBe(false);
  });
}

/** Rejects the first call, resolves after that. */
function failOnce(error: Error, then: AdminInfo) {
  let calls = 0;
  return async (): Promise<AdminInfo> => {
    calls += 1;
    if (calls === 1) throw error;
    return then;
  };
}

beforeEach(() => {
  h.descriptionStore.set({});
  h.wallet = { address: undefined, isConnected: false };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

// =============================================================================
// INV-10, INV-25: who reads the admin, and how often
// =============================================================================

describe('INV-10: the admin is read exactly when a flag says there is one', () => {
  it.each([
    ['roles', 'Ownable only', OWNABLE_ONLY_CAPABILITIES, 0],
    ['roles', 'AccessControl', ACCESS_CONTROL_CAPABILITIES, 0],
    ['roles', 'named no-admin', NAMED_NO_ADMIN_CAPABILITIES, 0],
    ['roles', 'two-step admin', TWO_STEP_ADMIN_CAPABILITIES, 1],
    ['roles', 'single admin', ISSUED_ASSET_CAPABILITIES, 1],
    ['accounts', 'two-step admin', TWO_STEP_ADMIN_CAPABILITIES, 0],
    ['accounts', 'named no-admin', NAMED_NO_ADMIN_CAPABILITIES, 0],
    ['accounts', 'single admin', ISSUED_ASSET_CAPABILITIES, 1],
    ['dashboard', 'two-step admin', TWO_STEP_ADMIN_CAPABILITIES, 0],
    ['dashboard', 'named no-admin', NAMED_NO_ADMIN_CAPABILITIES, 0],
    ['dashboard', 'single admin', ISSUED_ASSET_CAPABILITIES, 1],
  ] as const)('%s page, %s: %i getAdminInfo call(s)', async (which, _, capabilities, calls) => {
    const m = mount(
      { capabilities, roles: TWO_ENUMERATED_ROLES, ownership: { owner: OTHER_ADMIN } },
      [which]
    );
    await settled(m);
    expect(m.mock.getAdminInfo).toHaveBeenCalledTimes(calls);
  });
});

describe('INV-25: one shared admin read; no new reads for existing contracts', () => {
  it('moving between the three pages within the stale time reads the admin once', async () => {
    const queryClient = createQueryClient();
    const first = mount({ capabilities: ISSUED_ASSET_CAPABILITIES }, ['dashboard'], {
      queryClient,
    });
    await settled(first);
    first.unmount();

    const mock = first.mock;
    for (const page of ['roles', 'accounts'] as const) {
      const runtime = first.runtime;
      h.selected = selectedContractState(runtime);
      const useViews = VIEW_HOOKS[page];
      const next = renderHook(() => useViews(runtime), {
        wrapper: createWrapper(queryClient),
      });
      await waitFor(() =>
        expect((next.result.current.roles ?? next.result.current.accounts)?.isLoading).toBe(false)
      );
      next.unmount();
    }
    expect(mock.getAdminInfo).toHaveBeenCalledTimes(1);
  });

  it('a named no-admin contract causes no admin and no ownership read on any page', async () => {
    const m = mount({ capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    await settled(m);
    expect(m.mock.getAdminInfo).not.toHaveBeenCalled();
    expect(m.mock.getOwnership).not.toHaveBeenCalled();
  });

  it('an AccessControl contract reads no admin and no ownership, as before', async () => {
    const m = mount({ capabilities: ACCESS_CONTROL_CAPABILITIES, roles: TWO_ENUMERATED_ROLES });
    await settled(m);
    expect(m.mock.getAdminInfo).not.toHaveBeenCalled();
    expect(m.mock.getOwnership).not.toHaveBeenCalled();
  });
});

// =============================================================================
// INV-22: selection and the custom description
// =============================================================================

describe('INV-22: role selection and the custom description for a single admin', () => {
  it('the admin role is selected on load; when the admin goes, selection resets to the no-admin state', async () => {
    let info: AdminInfo = ISSUED_ADMIN_INFO;
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: async () => info }, [
      'roles',
    ]);
    await settled(m);
    expect(current(m).roles.selectedRoleId).toBe(ADMIN_ROLE_ID);

    info = NO_ADMIN_INFO;
    await act(async () => {
      await current(m).roles.refetch();
    });
    await waitFor(() => expect(current(m).roles.showNoAdminState).toBe(true));
    expect(current(m).roles.selectedRole).toBeNull();
    expect(current(m).roles.roles).toEqual([]);
    expect(current(m).roles.hasError).toBe(false);
  });

  it('a custom description wins over the adapter\u2019s, and clearing it brings the adapter\u2019s back', async () => {
    const m = mount({ capabilities: VAULT_KEEPER_CAPABILITIES }, ['roles']);
    await settled(m);
    expect(current(m).roles.roles[0].description).toBe(VAULT_KEEPER_DESCRIPTION);

    await act(async () => {
      await current(m).roles.updateRoleDescription(ADMIN_ROLE_ID, 'Our treasury multisig');
    });
    expect(h.descriptionStore.get()).toEqual({ [ADMIN_ROLE_ID]: 'Our treasury multisig' });
    expect(current(m).roles.roles[0]).toMatchObject({
      description: 'Our treasury multisig',
      isCustomDescription: true,
    });

    await act(async () => {
      h.descriptionStore.set({});
    });
    expect(current(m).roles.roles[0]).toMatchObject({
      description: VAULT_KEEPER_DESCRIPTION,
      isCustomDescription: false,
    });
  });

  it('with no adapter description, clearing falls back to the app sentence; an older saved description applies', async () => {
    h.descriptionStore.set({ [ADMIN_ROLE_ID]: 'Saved before the upgrade' });
    const m = mount({ capabilities: caps({ hasSingleAdmin: true }) }, ['roles']);
    await settled(m);
    expect(current(m).roles.roles[0].description).toBe('Saved before the upgrade');

    await act(async () => {
      h.descriptionStore.set({});
    });
    expect(current(m).roles.roles[0].description).toBe(SINGLE_ADMIN_ROLE_DESCRIPTION);
  });
});

// =============================================================================
// INV-23: filters act on the admin row like any row
// =============================================================================

describe('INV-23: filters on Authorized Accounts', () => {
  it('role filter and case-insensitive search keep the row; no match is a zero result, never no-admin', async () => {
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES }, ['accounts']);
    await settled(m);
    const filters = current(m).accounts.filters;

    act(() => current(m).accounts.setFilters({ ...filters, roleFilter: ADMIN_ROLE_ID }));
    expect(current(m).accounts.allAccounts.map((a) => a.address)).toEqual([CONTRACT_ADMIN]);

    act(() =>
      current(m).accounts.setFilters({
        ...filters,
        searchQuery: CONTRACT_ADMIN.slice(10, 20).toLowerCase(),
      })
    );
    expect(current(m).accounts.allAccounts).toHaveLength(1);

    act(() => current(m).accounts.setFilters({ ...filters, searchQuery: 'nothing-matches-this' }));
    expect(current(m).accounts.allAccounts).toEqual([]);
    expect(current(m).accounts.showNoAdminState).toBe(false);
    expect(current(m).accounts.hasError).toBe(false);

    act(() => current(m).accounts.resetFilters());
    expect(current(m).accounts.allAccounts).toHaveLength(1);
    expect(current(m).accounts.pagination.totalPages).toBe(1);
  });
});

// =============================================================================
// INV-24, INV-28: a failed or unreadable admin is an error with retry (scenario #5)
// =============================================================================

describe('INV-28: a single admin that cannot be read is an error, never a page of nothing', () => {
  it('scenario #5: a rejected admin read shows an error with retry on every page, no role, row or count', async () => {
    const m = mount({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: async () => {
        throw new Error('RPC request failed');
      },
    });
    await settled(m);
    const { roles, accounts, dashboard } = current(m);

    for (const page of [roles, accounts]) {
      expect(page.hasError).toBe(true);
      expect(page.errorMessage).toBeTruthy();
      expect(page.canRetry).toBe(true);
      expect(page.showNoAdminState).toBe(false);
    }
    expect(roles.roles).toEqual([]);
    expect(accounts.allAccounts).toEqual([]);
    expect(dashboard.hasError).toBe(true);
    expect(dashboard.canRetry).toBe(true);
    expect(dashboard.rolesCount).toBeNull();
    expect(dashboard.uniqueAccountsCount).toBeNull();
  });

  it.each([
    ['the service has no getAdminInfo', 'missing' as const],
    ['getAdminInfo resolves to nothing', null],
  ])('%s: a retryable error with the generic message', async (_, adminInfo) => {
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo });
    await settled(m);
    const { roles, accounts, dashboard } = current(m);

    for (const page of [roles, accounts, dashboard]) {
      expect(page.hasError).toBe(true);
      expect(page.errorMessage).toBe(ADMIN_UNREADABLE_MESSAGE);
      expect(page.canRetry).toBe(true);
    }
    expect(roles.showNoAdminState || accounts.showNoAdminState).toBe(false);
    expect(dashboard.rolesCount).toBeNull();
  });

  it('INV-13: a two-step contract whose admin read fails keeps today\u2019s result: no admin role, no page error', async () => {
    const m = mount(
      {
        capabilities: TWO_STEP_ADMIN_CAPABILITIES,
        roles: TWO_ENUMERATED_ROLES,
        adminInfo: async () => {
          throw new Error('RPC request failed');
        },
      },
      ['roles']
    );
    await settled(m);
    expect(current(m).roles.hasError).toBe(false);
    expect(current(m).roles.roles.map((r) => r.roleId)).toEqual(['MINTER_ROLE', 'BURNER_ROLE']);
  });

  it('error message order: a roles error is shown before the admin error', async () => {
    const m = mount({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: 'missing',
    });
    m.mock.getCurrentRoles.mockRejectedValue(new Error('roles read failed'));
    m.mock.getCurrentRolesEnriched.mockRejectedValue(new Error('enriched read failed'));
    await act(async () => {
      await m.queryClient.resetQueries();
    });
    await settled(m);
    expect(current(m).roles.errorMessage).not.toBe(ADMIN_UNREADABLE_MESSAGE);
    expect(current(m).roles.errorMessage).toMatch(/roles read failed/);
    expect(current(m).accounts.errorMessage).toMatch(/roles read failed/);
  });
});

describe('INV-24: Retry re-reads the admin', () => {
  it.each(['roles', 'accounts', 'dashboard'] as const)(
    '%s: rejected once, then Retry shows the admin without a reload',
    async (which) => {
      const m = mount(
        {
          capabilities: ISSUED_ASSET_CAPABILITIES,
          adminInfo: failOnce(new Error('RPC request failed'), ISSUED_ADMIN_INFO),
        },
        [which]
      );
      await settled(m);
      const page = () => current(m)[which];
      expect(page().hasError).toBe(true);

      await act(async () => {
        await page().refetch();
      });
      await waitFor(() => expect(page().hasError).toBe(false));

      if (which === 'roles') expect(current(m).roles.roles[0].members).toEqual([CONTRACT_ADMIN]);
      if (which === 'accounts') expect(current(m).accounts.allAccounts).toHaveLength(1);
      if (which === 'dashboard') expect(current(m).dashboard.rolesCount).toBe(1);
      expect(m.mock.getAdminInfo).toHaveBeenCalledTimes(2);
    }
  );

  it('a failed admin re-read on the dashboard behaves like a failed roles re-read: the cards stay in error with retry', async () => {
    // The real query hooks never reject from refetch (react-query resolves with the error), so
    // the dashboard's refetch resolves for roles and admin alike. See 05-tests.md, OQ-1.
    const adminFails = mount(
      {
        capabilities: ISSUED_ASSET_CAPABILITIES,
        adminInfo: async () => {
          throw new Error('RPC request failed');
        },
      },
      ['dashboard']
    );
    await settled(adminFails);
    await act(async () => {
      await expect(current(adminFails).dashboard.refetch()).resolves.toBeUndefined();
    });
    expect(adminFails.mock.getAdminInfo).toHaveBeenCalledTimes(2);
    expect(current(adminFails).dashboard).toMatchObject({
      hasError: true,
      canRetry: true,
      rolesCount: null,
    });
    adminFails.unmount();

    const rolesFail = mount({ capabilities: ACCESS_CONTROL_CAPABILITIES }, ['dashboard']);
    rolesFail.mock.getCurrentRoles.mockRejectedValue(new Error('roles read failed'));
    rolesFail.mock.getCurrentRolesEnriched.mockRejectedValue(new Error('enriched read failed'));
    await act(async () => {
      await rolesFail.queryClient.resetQueries();
    });
    await settled(rolesFail);
    await act(async () => {
      await expect(current(rolesFail).dashboard.refetch()).resolves.toBeUndefined();
    });
    expect(current(rolesFail).dashboard.hasError).toBe(true);
  });
});

// =============================================================================
// INV-27, scenario #9: "no admin" never for a pending or failed read
// =============================================================================

describe('INV-27: no "no admin" and no count while a read is pending or failed', () => {
  it('capabilities failing on a named no-admin contract: an error on both pages and the dashboard, not no-admin', async () => {
    const m = mount({
      capabilities: async () => {
        throw new Error('RPC request failed');
      },
    });
    // The dashboard may stay loading while its empty roles read settles (accessModel is null);
    // INV-27 allows loading or error there, never a number
    await waitFor(() => {
      expect(current(m).roles.isLoading).toBe(false);
      expect(current(m).accounts.isLoading).toBe(false);
      expect(current(m).dashboard.hasError).toBe(true);
    });
    const { roles, accounts, dashboard } = current(m);

    expect(roles.hasError).toBe(true);
    expect(roles.showNoAdminState).toBe(false);
    expect(accounts.hasError).toBe(true);
    expect(accounts.showNoAdminState).toBe(false);
    expect(dashboard.hasError).toBe(true);
    expect(dashboard.rolesCount).toBeNull();
    expect(dashboard.uniqueAccountsCount).toBeNull();
  });

  it('scenario #9: an AccessControl contract whose capabilities read fails shows an error with retry, not a count', async () => {
    let fail = true;
    const m = mount(
      {
        capabilities: async () => {
          if (fail) throw new Error('RPC request failed');
          return ACCESS_CONTROL_CAPABILITIES;
        },
        roles: TWO_ENUMERATED_ROLES,
      },
      ['dashboard']
    );
    await settled(m);
    const { dashboard } = current(m);
    expect(dashboard.hasError).toBe(true);
    expect(dashboard.canRetry).toBe(true);
    expect(dashboard.errorMessage).toMatch(/RPC request failed/);
    expect(dashboard.rolesCount).toBeNull();
    expect(dashboard.uniqueAccountsCount).toBeNull();
    expect(dashboard.isRolesCountSupported).toBe(false);

    fail = false;
    await act(async () => {
      await current(m).dashboard.refetch();
    });
    await waitFor(() => expect(current(m).dashboard.hasError).toBe(false));
    expect(current(m).dashboard.rolesCount).toBe(2);
    expect(current(m).dashboard.uniqueAccountsCount).toBe(2);
    expect(m.mock.getCapabilities).toHaveBeenCalledTimes(2);
  });

  it('a roles read failing on a named no-admin contract is an error, not no-admin', async () => {
    const m = mount({ capabilities: NAMED_NO_ADMIN_CAPABILITIES }, ['roles', 'accounts']);
    m.mock.getCurrentRoles.mockRejectedValue(new Error('roles read failed'));
    m.mock.getCurrentRolesEnriched.mockRejectedValue(new Error('enriched read failed'));
    await act(async () => {
      await m.queryClient.resetQueries();
    });
    await settled(m);
    expect(current(m).roles.hasError).toBe(true);
    expect(current(m).roles.showNoAdminState).toBe(false);
    expect(current(m).accounts.hasError).toBe(true);
    expect(current(m).accounts.showNoAdminState).toBe(false);
  });

  it('an admin read that never settles: loading on every page, no no-admin state, no count', async () => {
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: () => never() });
    await waitFor(() => expect(m.mock.getAdminInfo).toHaveBeenCalled());
    await waitFor(() => expect(current(m).roles.isCapabilitiesLoading).toBe(false));
    const { roles, accounts, dashboard } = current(m);

    expect(roles.isLoading).toBe(true);
    expect(accounts.isLoading).toBe(true);
    expect(dashboard.isLoading).toBe(true);
    expect(roles.showNoAdminState || accounts.showNoAdminState).toBe(false);
    expect(dashboard.rolesCount).toBeNull();
    expect(dashboard.uniqueAccountsCount).toBeNull();
  });
});

// =============================================================================
// INV-29: no empty flash while the admin loads
// =============================================================================

describe('INV-29: no render shows an empty page, the no-admin state or 0 while the admin loads', () => {
  it.each([
    ['issued asset', ISSUED_ADMIN_INFO],
    ['single admin reading none', NO_ADMIN_INFO],
  ])(
    '%s: every render from mount to settled is loading, content or the final state',
    async (_, info) => {
      const renders: Array<Partial<Views>> = [];
      let resolveAdmin: (v: AdminInfo) => void = () => undefined;
      const m = mount(
        {
          capabilities: ISSUED_ASSET_CAPABILITIES,
          adminInfo: () => new Promise<AdminInfo>((r) => (resolveAdmin = r)),
        },
        ['roles', 'accounts', 'dashboard'],
        { onRender: (v) => renders.push(v) }
      );
      await waitFor(() => expect(m.mock.getAdminInfo).toHaveBeenCalled());
      const beforeAdmin = renders.length;
      await act(async () => {
        resolveAdmin(info);
      });
      await settled(m);

      const pending = renders.slice(0, beforeAdmin);
      expect(pending.length).toBeGreaterThan(0);
      for (const v of pending) {
        expect(v.roles?.showNoAdminState).toBe(false);
        expect(v.accounts?.showNoAdminState).toBe(false);
        expect(v.dashboard?.rolesCount).toBeNull();
        expect(v.dashboard?.uniqueAccountsCount).toBeNull();
      }
      for (const v of renders) {
        const r = v.roles!;
        const a = v.accounts!;
        if (!r.isLoading && !r.hasError)
          expect(r.roles.length > 0 || r.showNoAdminState).toBe(true);
        if (!a.isLoading && !a.hasError)
          expect(a.allAccounts.length > 0 || a.showNoAdminState).toBe(true);
      }
    }
  );
});

describe('INV-29: a paused admin read (offline) is loading, not an empty page', () => {
  // In react-query v5 an enabled query that can run is isLoading from its first render. Pending
  // without loading happens when the read cannot start, as offline: capabilities and roles come
  // from the cache, the admin read is paused. isPending is what keeps this render loading.
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('roles and accounts are loading with no no-admin state, and the dashboard has no count', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(
      queryKeys.contractCapabilities(CONTRACT_ADDRESS),
      ISSUED_ASSET_CAPABILITIES
    );
    queryClient.setQueryData(queryKeys.contractRoles(CONTRACT_ADDRESS), []);
    queryClient.setQueryData(queryKeys.contractRolesEnriched(CONTRACT_ADDRESS), []);
    onlineManager.setOnline(false);

    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES }, undefined, { queryClient });
    await waitFor(() => {
      const state = queryClient.getQueryState(queryKeys.contractAdminInfo(CONTRACT_ADDRESS));
      expect(state?.fetchStatus).toBe('paused');
    });
    const v = current(m);
    expect(m.mock.getAdminInfo).not.toHaveBeenCalled();
    expect(v.roles.isLoading).toBe(true);
    expect(v.roles.showNoAdminState).toBe(false);
    expect(v.accounts.isLoading).toBe(true);
    expect(v.accounts.showNoAdminState).toBe(false);
    expect(v.dashboard.rolesCount).toBeNull();
    expect(v.dashboard.uniqueAccountsCount).toBeNull();

    // Back online, the read runs and the admin appears
    act(() => {
      onlineManager.setOnline(true);
    });
    await settled(m);
    expect(current(m).roles.roles.map((r) => r.roleId)).toEqual([ADMIN_ROLE_ID]);
  });
});

// =============================================================================
// INV-26: stable derived role
// =============================================================================

describe('INV-26: the derived role is stable between renders', () => {
  it('rerendering with the same inputs keeps the roles array and the admin role by reference', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let renderCount = 0;
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES }, ['roles'], {
      onRender: () => {
        renderCount += 1;
      },
    });
    await settled(m);
    const before = current(m).roles;
    const countAtSettle = renderCount;

    m.rerender();
    m.rerender();
    expect(current(m).roles.roles).toBe(before.roles);
    expect(current(m).roles.roles[0]).toBe(before.roles[0]);
    expect(renderCount).toBe(countAtSettle + 2);
    expect(countAtSettle).toBeLessThan(25);
    expect(errorSpy.mock.calls.flat().join(' ')).not.toMatch(/Maximum update depth/);
    errorSpy.mockRestore();
  });
});

// =============================================================================
// Settle poll (code OQ-5, commit 8fd912a)
// =============================================================================

describe('settleWhenEmpty: single-admin and no-admin contracts do not wait on the empty-roles poll', () => {
  it('useContractRolesEnriched: false reports no settling and polls nothing; the default still polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const mock = createMockService({ roles: [] });
    const runtime = createRuntime(mock.service);
    const queryClient = createQueryClient();
    const off = renderHook(
      () => useContractRolesEnriched(runtime, CONTRACT_ADDRESS, true, { settleWhenEmpty: false }),
      { wrapper: createWrapper(queryClient) }
    );
    await waitFor(() => expect(off.result.current.isPending).toBe(false));
    expect(off.result.current.isSettling).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_500);
    });
    expect(mock.getCurrentRolesEnriched).toHaveBeenCalledTimes(1);
    off.unmount();

    const otherMock = createMockService({ roles: [] });
    const otherRuntime = createRuntime(otherMock.service);
    const on = renderHook(() => useContractRolesEnriched(otherRuntime, CONTRACT_ADDRESS), {
      wrapper: createWrapper(createQueryClient()),
    });
    await waitFor(() => expect(on.result.current.isPending).toBe(false));
    expect(on.result.current.isSettling).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_500);
    });
    expect(otherMock.getCurrentRolesEnriched.mock.calls.length).toBeGreaterThan(1);
  });

  it.each([
    ['single admin', ISSUED_ASSET_CAPABILITIES, false],
    ['named no-admin', NAMED_NO_ADMIN_CAPABILITIES, false],
    ['Ownable only, no roles', OWNABLE_ONLY_CAPABILITIES, true],
  ] as const)('dashboard, %s: still loading after 1 s is %s', async (_, capabilities, waits) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const m = mount({ capabilities, roles: [], ownership: { owner: OTHER_ADMIN } }, ['dashboard']);
    await waitFor(() => expect(m.mock.getCurrentRolesEnriched).toHaveBeenCalled());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(current(m).dashboard.isLoading).toBe(waits);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_500);
    });
    if (waits) {
      expect(m.mock.getCurrentRolesEnriched.mock.calls.length).toBeGreaterThan(1);
    } else {
      expect(m.mock.getCurrentRolesEnriched).toHaveBeenCalledTimes(1);
    }
  });
});
