/**
 * SF-3 (sac-admin-transfer): `useRolesPageData().adminTransfer`, the one derivation of the
 * transfer mode and the Transfer Admin action, over a mocked access-control service (real hook,
 * real react-query).
 * INV-6 (link to SF-2 INV-7), INV-8, INV-24, INV-29 (hook part), INV-30.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccessControlCapabilities, AdminInfo } from '@openzeppelin/ui-types';

import {
  ACCOUNT_ADMIN_INFO,
  ADMIN_WALLET,
  BYSTANDER,
  createTransferRuntime,
  createTransferService,
  NEW_ADMIN,
  NO_EXPIRATION,
  type TransferServiceSetup,
} from '../../__tests__/fixtures/admin-transfer';
import {
  ACCESS_CONTROL_CAPABILITIES,
  caps,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createQueryClient,
  createWrapper,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  never,
  selectedContractState,
  TWO_STEP_ADMIN_CAPABILITIES,
} from '../../__tests__/fixtures/admin-views';
import { untrusted } from '../../__tests__/fixtures/capabilities';
import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../constants/admin-transfer';
import { ADMIN_ROLE_ID } from '../../constants/roles';
import type { AdminTransferAction, AdminTransferView } from '../../utils/admin-transfer';
import { queryKeys } from '../queryKeys';
import { useRolesPageData } from '../useRolesPageData';

// =============================================================================
// Mocks (edges only; same as single-admin-views.async.test.tsx)
// =============================================================================

const h = vi.hoisted(() => ({
  selected: null as unknown,
  wallet: { address: undefined as string | undefined, isConnected: false },
  descriptions: {
    descriptions: {},
    isLoading: false,
    updateDescription: async () => undefined,
    clearDescription: async () => undefined,
  },
  aliases: {
    aliases: {},
    isLoading: false,
    updateAlias: async () => undefined,
    clearAlias: async () => undefined,
  },
  analytics: new Proxy({} as Record<string, () => void>, { get: () => () => undefined }),
}));

vi.mock('@/hooks/useSelectedContract', () => ({ useSelectedContract: () => h.selected }));
vi.mock('@openzeppelin/ui-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openzeppelin/ui-react')>()),
  useDerivedAccountStatus: () => h.wallet,
}));
vi.mock('@/hooks/useBlockPollInterval', () => ({ useBlockPollInterval: () => 10_000 }));
vi.mock('@/hooks/useCustomRoleDescriptions', () => ({
  useCustomRoleDescriptions: () => h.descriptions,
}));
vi.mock('@/hooks/useCustomRoleAliases', () => ({ useCustomRoleAliases: () => h.aliases }));
vi.mock('@/hooks/useRoleManagerAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../useRoleManagerAnalytics')>()),
  useRoleManagerAnalytics: () => h.analytics,
}));

// =============================================================================
// Harness
// =============================================================================

const ENABLED: AdminTransferAction = { kind: 'enabled' };
const HIDDEN: AdminTransferAction = { kind: 'hidden' };

function blocked(reason: keyof typeof ADMIN_TRANSFER_BLOCK_MESSAGES): AdminTransferAction {
  return { kind: 'disabled', reason, message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason] };
}

function connect(address: string | undefined): void {
  h.wallet = { address, isConnected: address !== undefined };
}

function mount(
  setup: TransferServiceSetup,
  options: { queryClient?: QueryClient; onRender?: (view: AdminTransferView) => void } = {}
) {
  const queryClient = options.queryClient ?? createQueryClient();
  const mock = createTransferService(setup);
  const runtime = createTransferRuntime(mock.service);
  h.selected = selectedContractState(runtime);
  const rendered = renderHook(
    () => {
      const data = useRolesPageData();
      options.onRender?.(data.adminTransfer);
      return data;
    },
    { wrapper: createWrapper(queryClient) }
  );
  return { ...rendered, mock, queryClient, runtime };
}

type Mounted = ReturnType<typeof mount>;

async function settled(m: Mounted): Promise<void> {
  await waitFor(() => expect(m.result.current.isLoading).toBe(false));
}

function adminExpirationCalls(m: Mounted): number {
  return m.mock.getExpirationMetadata.mock.calls.filter((call) => call[1] === 'admin').length;
}

beforeEach(() => {
  connect(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

// =============================================================================
// INV-8: one derivation, from the page's own admin read
// =============================================================================

describe('INV-8: adminTransfer is derived from capabilities, the admin read and the wallet', () => {
  it('INV-8: the issued-asset shape with the admin’s wallet is one-step and enabled', async () => {
    connect(ADMIN_WALLET);
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES });
    await settled(m);
    expect(m.result.current.adminTransfer).toEqual({ mode: 'one-step', action: ENABLED });
  });

  it('INV-8: a wallet in another case is still the admin', async () => {
    connect(ADMIN_WALLET.toLowerCase());
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES });
    await settled(m);
    expect(m.result.current.adminTransfer.action).toEqual(ENABLED);
  });

  it('INV-8: switching the wallet from the admin to another address disables the action in one render', async () => {
    connect(ADMIN_WALLET);
    const actions: AdminTransferAction[] = [];
    const m = mount(
      { capabilities: ISSUED_ASSET_CAPABILITIES },
      { onRender: (view) => actions.push(view.action) }
    );
    await settled(m);
    expect(m.result.current.adminTransfer.action).toEqual(ENABLED);

    const before = actions.length;
    connect(BYSTANDER);
    m.rerender();
    // The very first render after the wallet changed already carries the new action
    expect(actions[before]).toEqual(blocked('not-admin'));
    expect(m.result.current.adminTransfer).toEqual({
      mode: 'one-step',
      action: blocked('not-admin'),
    });
  });

  it('INV-8: disconnecting the wallet gives the no-wallet reason in one render', async () => {
    connect(ADMIN_WALLET);
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES });
    await settled(m);
    connect(undefined);
    m.rerender();
    expect(m.result.current.adminTransfer.action).toEqual(blocked('no-wallet'));
  });

  it('INV-8: an admin that is a contract gives the admin-is-contract reason, with or without a wallet', async () => {
    const contractAdmin: AdminInfo = {
      admin: CONTRACT_ADMIN,
      state: 'active',
      adminAddressKind: 'contract',
    };
    connect(BYSTANDER);
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: contractAdmin });
    await settled(m);
    expect(m.result.current.adminTransfer.action).toEqual(blocked('admin-is-contract'));
    connect(undefined);
    m.rerender();
    expect(m.result.current.adminTransfer.action).toEqual(blocked('admin-is-contract'));
  });

  it('INV-8: with no contract selected the action is hidden', () => {
    connect(ADMIN_WALLET);
    const queryClient = createQueryClient();
    h.selected = {
      ...selectedContractState(createTransferRuntime(createTransferService().service)),
      selectedContract: null,
    };
    const { result } = renderHook(() => useRolesPageData(), {
      wrapper: createWrapper(queryClient),
    });
    expect(result.current.adminTransfer).toEqual({ mode: 'none', action: HIDDEN });
  });

  it('INV-8: while capabilities are not loaded the action is hidden on every render', async () => {
    connect(ADMIN_WALLET);
    const actions: AdminTransferAction[] = [];
    const m = mount(
      { capabilities: () => never<AccessControlCapabilities>() },
      { onRender: (view) => actions.push(view.action) }
    );
    await waitFor(() => expect(m.mock.getCapabilities).toHaveBeenCalled());
    expect(m.result.current.adminTransfer).toEqual({ mode: 'none', action: HIDDEN });
    expect(actions.every((a) => a.kind === 'hidden')).toBe(true);
  });

  it.each([
    ['named no-admin', NAMED_NO_ADMIN_CAPABILITIES, 'none'],
    ['AccessControl without an admin role', ACCESS_CONTROL_CAPABILITIES, 'none'],
    [
      'one-step flag without hasSingleAdmin or hasTwoStepAdmin',
      caps({ hasOneStepAdminTransfer: true }),
      'one-step',
    ],
  ] as const)(
    'INV-8 (A6): %s is hidden even when the query cache holds admin data',
    async (_, capabilities, mode) => {
      connect(ADMIN_WALLET);
      const queryClient = createQueryClient();
      queryClient.setQueryData(queryKeys.contractAdminInfo(CONTRACT_ADDRESS), ACCOUNT_ADMIN_INFO);
      const actions: AdminTransferAction[] = [];
      const m = mount({ capabilities }, { queryClient, onRender: (v) => actions.push(v.action) });
      await settled(m);
      await waitFor(() => expect(m.result.current.capabilities).not.toBeNull());
      expect(m.result.current.adminTransfer).toEqual({ mode, action: HIDDEN });
      expect(actions.every((a) => a.kind === 'hidden')).toBe(true);
    }
  );

  it('INV-8: a two-step contract gets mode two-step and the legacy action', async () => {
    connect(ADMIN_WALLET);
    const m = mount({ capabilities: TWO_STEP_ADMIN_CAPABILITIES });
    await settled(m);
    expect(m.result.current.adminTransfer).toEqual({
      mode: 'two-step',
      action: { kind: 'legacy' },
    });
  });
});

// =============================================================================
// INV-6 (with SF-2 INV-7): a truthy two-step flag is never one-step
// =============================================================================

describe('INV-6: contradictory capabilities fail closed', () => {
  it.each([
    ['true', true],
    ['1', 1],
    ['"true"', 'true'],
  ])(
    'INV-6: hasTwoStepAdmin %s with the one-step flag is conflict and disabled for the admin’s wallet',
    async (_, twoStep) => {
      connect(ADMIN_WALLET);
      const m = mount({
        capabilities: untrusted({ ...ISSUED_ASSET_CAPABILITIES, hasTwoStepAdmin: twoStep }),
      });
      await settled(m);
      expect(m.result.current.adminTransfer).toEqual({
        mode: 'conflict',
        action: blocked('unsupported'),
      });
    }
  );

  it('INV-6: a truthy non-boolean one-step flag does not turn the flow on', async () => {
    connect(ADMIN_WALLET);
    const m = mount({
      capabilities: untrusted({ ...ISSUED_ASSET_CAPABILITIES, hasOneStepAdminTransfer: 'true' }),
    });
    await settled(m);
    expect(m.result.current.adminTransfer).toEqual({ mode: 'none', action: HIDDEN });
  });
});

// =============================================================================
// INV-24: stable identity, and no extra expiration read
// =============================================================================

describe('INV-24: stability of the derivation', () => {
  it('INV-24: adminTransfer keeps its identity across re-renders with unchanged inputs', async () => {
    connect(ADMIN_WALLET);
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, expiration: NO_EXPIRATION });
    await settled(m);
    await waitFor(() => expect(m.result.current.adminTransfer.action).toEqual(ENABLED));
    const first = m.result.current.adminTransfer;
    m.rerender();
    m.rerender();
    expect(m.result.current.adminTransfer).toBe(first);
    // A new wallet object with the same address is not a new input
    connect(ADMIN_WALLET);
    m.rerender();
    expect(m.result.current.adminTransfer).toBe(first);
  });

  it.each([
    ['mode none (AccessControl only)', ACCESS_CONTROL_CAPABILITIES, 0],
    ['mode none (named no-admin)', NAMED_NO_ADMIN_CAPABILITIES, 0],
    ['mode two-step, as before SF-3', TWO_STEP_ADMIN_CAPABILITIES, 1],
    ['mode one-step', ISSUED_ASSET_CAPABILITIES, 1],
  ] as const)(
    'INV-24: %s reads the admin expiration metadata %i time(s)',
    async (_, capabilities, expected) => {
      connect(ADMIN_WALLET);
      const m = mount({ capabilities, expiration: NO_EXPIRATION });
      await settled(m);
      await waitFor(() => expect(adminExpirationCalls(m)).toBe(expected));
      m.rerender();
      m.rerender();
      expect(adminExpirationCalls(m)).toBe(expected);
    }
  );
});

// =============================================================================
// INV-30: the action waits while the expiration mode is unknown, and the wait ends
// =============================================================================

describe('INV-30: the expiration mode gates the action', () => {
  it('INV-30: while the metadata request is in flight the action is "checking", for the admin too', async () => {
    connect(ADMIN_WALLET);
    const m = mount({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      expiration: () => never(),
    });
    await settled(m);
    await waitFor(() => expect(adminExpirationCalls(m)).toBe(1));
    expect(m.result.current.adminTransfer).toEqual({
      mode: 'one-step',
      action: blocked('checking'),
    });
  });

  it('INV-30: mode none ends the wait as enabled for the admin’s wallet', async () => {
    connect(ADMIN_WALLET);
    const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, expiration: NO_EXPIRATION });
    await waitFor(() => expect(m.result.current.adminTransfer.action).toEqual(ENABLED));
  });

  it.each([
    ['required', { mode: 'required', label: 'Expiration Ledger', unit: 'ledger number' }],
    ['contract-managed', { mode: 'contract-managed', label: 'Accept Schedule' }],
  ] as const)(
    'INV-30: mode %s contradicts a one-step transfer: disabled as unsupported, for the admin too',
    async (_, expiration) => {
      connect(ADMIN_WALLET);
      const m = mount({ capabilities: ISSUED_ASSET_CAPABILITIES, expiration });
      await waitFor(() =>
        expect(m.result.current.adminTransfer.action).toEqual(blocked('unsupported'))
      );
      expect(m.result.current.adminTransfer.mode).toBe('one-step');
    }
  );

  it('INV-30: a failed metadata read falls through to the wallet rule', async () => {
    connect(ADMIN_WALLET);
    const m = mount({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      expiration: async () => {
        throw new Error('RPC request failed');
      },
    });
    await waitFor(() => expect(adminExpirationCalls(m)).toBe(1));
    await waitFor(() => expect(m.result.current.adminTransfer.action).toEqual(ENABLED));
    connect(BYSTANDER);
    m.rerender();
    expect(m.result.current.adminTransfer.action).toEqual(blocked('not-admin'));
  });

  it('INV-30: a service without getExpirationMetadata never shows "checking", on any render', async () => {
    connect(ADMIN_WALLET);
    const actions: AdminTransferAction[] = [];
    const m = mount(
      { capabilities: ISSUED_ASSET_CAPABILITIES },
      { onRender: (view) => actions.push(view.action) }
    );
    await settled(m);
    await waitFor(() => expect(m.result.current.adminTransfer.action).toEqual(ENABLED));
    expect(actions.length).toBeGreaterThan(1);
    expect(actions.filter((a) => a.kind === 'disabled' && a.reason === 'checking')).toEqual([]);
  });

  it('INV-30: a refetch with cached metadata keeps the action enabled', async () => {
    connect(ADMIN_WALLET);
    const actions: AdminTransferAction[] = [];
    const m = mount(
      { capabilities: ISSUED_ASSET_CAPABILITIES, expiration: NO_EXPIRATION },
      { onRender: (view) => actions.push(view.action) }
    );
    await waitFor(() => expect(m.result.current.adminTransfer.action).toEqual(ENABLED));

    const before = actions.length;
    await act(async () => {
      await m.queryClient.refetchQueries({
        queryKey: queryKeys.expirationMetadata(
          CONTRACT_ADDRESS,
          'admin',
          m.runtime.networkConfig.id
        ),
      });
    });
    expect(adminExpirationCalls(m)).toBe(2);
    expect(actions.slice(before).every((a) => a.kind === 'enabled')).toBe(true);
    expect(m.result.current.adminTransfer.action).toEqual(ENABLED);
  });
});

// =============================================================================
// INV-29 (hook part): the new admin and the action arrive in the same render
// =============================================================================

describe('INV-29: after the admin changes, the role and the action agree', () => {
  it.each([
    ['an account', 'account', 'not-admin'],
    ['a contract', 'contract', 'admin-is-contract'],
    ['of unknown kind', undefined, 'not-admin'],
  ] as const)(
    'INV-29: when the new admin is %s, the member is the new address and the old admin’s wallet is disabled (%s)',
    async (_, kind, reason) => {
      connect(ADMIN_WALLET);
      let info: AdminInfo = ACCOUNT_ADMIN_INFO;
      const seen: Array<{ members: readonly string[]; action: AdminTransferAction }> = [];
      const queryClient = createQueryClient();
      const mock = createTransferService({
        capabilities: ISSUED_ASSET_CAPABILITIES,
        adminInfo: async () => info,
      });
      const runtime = createTransferRuntime(mock.service);
      h.selected = selectedContractState(runtime);
      const { result } = renderHook(
        () => {
          const data = useRolesPageData();
          const adminRole = data.roles.find((r) => r.roleId === ADMIN_ROLE_ID);
          seen.push({ members: adminRole?.members ?? [], action: data.adminTransfer.action });
          return data;
        },
        { wrapper: createWrapper(queryClient) }
      );
      await waitFor(() => expect(result.current.adminTransfer.action).toEqual(ENABLED));
      const roleName = result.current.roles.find((r) => r.roleId === ADMIN_ROLE_ID)?.roleName;
      expect(roleName).toBe('Asset Admin');

      info = { admin: NEW_ADMIN, state: 'active', ...(kind ? { adminAddressKind: kind } : {}) };
      await act(async () => {
        await queryClient.refetchQueries({
          queryKey: queryKeys.contractAdminInfo(CONTRACT_ADDRESS),
        });
      });

      await waitFor(() => expect(result.current.adminTransfer.action).toEqual(blocked(reason)));
      const adminRole = result.current.roles.find((r) => r.roleId === ADMIN_ROLE_ID);
      expect(adminRole?.members).toEqual([NEW_ADMIN]);
      expect(adminRole?.roleName).toBe(roleName);
      // No render showed the new member with the old action, or the old member with the new one
      for (const render of seen) {
        const showsNew = render.members.includes(NEW_ADMIN);
        expect(render.action.kind === 'disabled').toBe(showsNew);
        expect(render.members.includes(ADMIN_WALLET)).toBe(!showsNew && render.members.length > 0);
      }
    }
  );
});
