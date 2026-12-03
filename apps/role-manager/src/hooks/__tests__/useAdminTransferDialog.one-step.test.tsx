/**
 * SF-3 (sac-admin-transfer): the one-step path of useAdminTransferDialog.
 * INV-17, 18, 19, 20, 21, 24, 25, 26, 27, 28.
 *
 * The hook is composed the way the Roles page composes it: the real transfer mutation over a
 * mocked access-control service, a real QueryClient, and the real admin query mounted beside
 * the hook and feeding `currentAdmin`. Only the selected contract, the wallet, analytics and
 * the logger are replaced. Time is faked throughout.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdminInfo, OperationResult } from '@openzeppelin/ui-types';
import { logger } from '@openzeppelin/ui-utils';

import type { UseSelectedContractReturn } from '@/types/dashboard';

import {
  ADMIN_WALLET,
  BYSTANDER,
  createTransferRuntime,
  createTransferService,
  deferred,
  NEW_ADMIN,
  USER_REJECTION_MESSAGE,
  type Deferred,
  type TransferService,
} from '../../__tests__/fixtures/admin-transfer';
import {
  CONTRACT_ADDRESS,
  createQueryClient,
  createWrapper,
  EVM_NETWORK,
  ISSUED_ASSET_CAPABILITIES,
  selectedContractState,
} from '../../__tests__/fixtures/admin-views';
import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../constants/admin-transfer';
import type { AdminTransferAction, AdminTransferBlockReason } from '../../utils/admin-transfer';
import { _resetPollStatesForTesting, POST_MUTATION_POLL_WINDOW_MS } from '../mutationPolling';
import { queryKeys } from '../queryKeys';
import {
  useAdminTransferDialog,
  type TransferAdminFormData,
  type UseAdminTransferDialogReturn,
} from '../useAdminTransferDialog';
import { useContractAdminInfo } from '../useContractData';

// =============================================================================
// Mocks (edges only)
// =============================================================================

const h = vi.hoisted(() => {
  const track = vi.fn();
  return {
    selected: null as unknown,
    wallet: { address: undefined as string | undefined, isConnected: false },
    track,
    analytics: { trackAdminTransferInitiated: track },
  };
});

vi.mock('@/hooks/useSelectedContract', () => ({ useSelectedContract: () => h.selected }));
vi.mock('@openzeppelin/ui-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openzeppelin/ui-react')>()),
  useDerivedAccountStatus: () => h.wallet,
}));
vi.mock('@/hooks/useRoleManagerAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../useRoleManagerAnalytics')>()),
  useRoleManagerAnalytics: () => h.analytics,
}));

// =============================================================================
// Harness
// =============================================================================

const WINDOW = POST_MUTATION_POLL_WINDOW_MS;
const LOG_SOURCE = 'useAdminTransferDialog';
const CONTRACT_Y = 'CCELIKMY7RQ3BQERWSOQHLIVYC5E3UHLTLDYIO2NVS5XGFEXYER5UWSB';
const ENABLED: AdminTransferAction = { kind: 'enabled' };

function ack(address: string): TransferAdminFormData {
  return { newAdminAddress: address, expirationBlock: '', acknowledgedAddress: address };
}

interface Snapshot {
  step: UseAdminTransferDialogReturn['step'];
  errorKind: UseAdminTransferDialogReturn['errorKind'];
  submittedAdmin: string | null;
  transactionId: string | null;
}

interface Harness {
  dialog: () => UseAdminTransferDialogReturn;
  /** Every render's state, in order. */
  history: Snapshot[];
  mock: TransferService;
  /** One deferred per wallet prompt (service call), in order. */
  prompts: Deferred<OperationResult>[];
  queryClient: QueryClient;
  onClose: ReturnType<typeof vi.fn>;
  onSuccess: ReturnType<typeof vi.fn>;
  /** What the mocked chain returns for each contract's admin. */
  chain: { admins: Map<string, string | null>; failReads: boolean };
  /** Makes the chain and the page's admin read show `admin` now. */
  showAdmin: (admin: string, contract?: string) => Promise<void>;
  setAction: (action: AdminTransferAction | undefined) => void;
  selectContract: (state: UseSelectedContractReturn) => void;
  unmount: () => void;
  /** Admin refetches issued by the hook itself (not by the mutation layer or polling). */
  ownRefetches: () => string[];
  /** Read-back deadline timers created and neither cleared nor fired. */
  liveDeadlineTimers: () => number;
  warnings: () => unknown[][];
}

/** Lets pending promises, zero-delay timers and react-query notifications run. */
async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

interface SetupOptions {
  /** false: no admin query is mounted; `currentAdmin` is the fixed `admin` prop. */
  observeAdmin?: boolean;
  action?: AdminTransferAction;
  onSuccess?: () => void | Promise<void>;
}

async function setup(options: SetupOptions = {}): Promise<Harness> {
  const { observeAdmin = true } = options;
  const chain = {
    admins: new Map<string, string | null>([[CONTRACT_ADDRESS, ADMIN_WALLET]]),
    failReads: false,
  };
  const prompts: Deferred<OperationResult>[] = [];
  const mock = createTransferService({ capabilities: ISSUED_ASSET_CAPABILITIES });
  mock.getAdminInfo.mockImplementation(async (address: string): Promise<AdminInfo> => {
    if (chain.failReads) throw new Error('RPC request failed');
    return { admin: chain.admins.get(address) ?? null, state: 'active' };
  });
  mock.transferAdminRole.mockImplementation(() => {
    const prompt = deferred<OperationResult>();
    prompts.push(prompt);
    return prompt.promise;
  });

  const runtime = createTransferRuntime(mock.service);
  h.selected = selectedContractState(runtime);
  h.wallet = { address: ADMIN_WALLET, isConnected: true };

  const queryClient = createQueryClient();
  const refetchSpy = vi.spyOn(queryClient, 'refetchQueries');
  const onClose = vi.fn();
  const onSuccess = vi.fn(options.onSuccess);
  const history: Snapshot[] = [];

  // Track the hook's own deadline timer among react-query's timers by its unique delay
  const created: Array<{ id: unknown; at: number }> = [];
  const cleared = new Set<unknown>();
  const fakeSetTimeout = globalThis.setTimeout;
  const fakeClearTimeout = globalThis.clearTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    ...args: Parameters<typeof setTimeout>
  ) => {
    const id = fakeSetTimeout(...args);
    if (args[1] === WINDOW) created.push({ id, at: Date.now() });
    return id;
  }) as typeof setTimeout);
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((
    id?: Parameters<typeof clearTimeout>[0]
  ) => {
    cleared.add(id);
    fakeClearTimeout(id);
  }) as typeof clearTimeout);

  let action = 'action' in options ? options.action : ENABLED;

  const view = renderHook(
    (props: { action: AdminTransferAction | undefined }) => {
      const selected = h.selected as UseSelectedContractReturn;
      const info = useContractAdminInfo(
        selected.runtime,
        // Not observing: a disabled observer on the real key would block refetches of it
        observeAdmin ? (selected.selectedContract?.address ?? '') : '',
        true,
        observeAdmin
      );
      const dialog = useAdminTransferDialog({
        currentAdmin: observeAdmin ? (info.adminInfo?.admin ?? '') : ADMIN_WALLET,
        onClose,
        onSuccess,
        transferMode: 'one-step',
        transferAction: props.action,
      });
      history.push({
        step: dialog.step,
        errorKind: dialog.errorKind,
        submittedAdmin: dialog.submittedAdmin,
        transactionId: dialog.transactionId,
      });
      return dialog;
    },
    { initialProps: { action }, wrapper: createWrapper(queryClient) }
  );
  await settle();

  return {
    dialog: () => view.result.current,
    history,
    mock,
    prompts,
    queryClient,
    onClose,
    onSuccess,
    chain,
    showAdmin: async (admin, contract = CONTRACT_ADDRESS) => {
      chain.admins.set(contract, admin);
      act(() => {
        queryClient.setQueryData<AdminInfo>(queryKeys.contractAdminInfo(contract), {
          admin,
          state: 'active',
        });
      });
      await settle();
    },
    setAction: (next) => {
      action = next;
      view.rerender({ action });
    },
    selectContract: (state) => {
      h.selected = state;
      view.rerender({ action });
    },
    unmount: view.unmount,
    ownRefetches: () =>
      refetchSpy.mock.calls
        .map(([filters]) => filters)
        .filter((filters) => filters !== undefined && !('type' in filters))
        .map((filters) => JSON.stringify(filters?.queryKey)),
    liveDeadlineTimers: () =>
      created.filter(({ id, at }) => !cleared.has(id) && Date.now() - at < WINDOW).length,
    warnings: () => vi.mocked(logger.warn).mock.calls.filter(([source]) => source === LOG_SOURCE),
  };
}

/** Submits from the form and waits for the wallet prompt (or for the refusal). */
async function submit(harness: Harness, data: TransferAdminFormData): Promise<void> {
  await act(async () => {
    void harness.dialog().submit(data);
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** The wallet signs and the adapter reports the transaction as sent. */
async function sign(harness: Harness, id = 'tx-1', index = harness.prompts.length - 1) {
  harness.prompts[index].resolve({ id });
  await settle();
}

async function refuse(harness: Harness, message: string) {
  harness.prompts[harness.prompts.length - 1].reject(new Error(message));
  await settle();
}

const ADMIN_KEY = JSON.stringify(queryKeys.contractAdminInfo(CONTRACT_ADDRESS));

function steps(harness: Harness): string[] {
  return harness.history.map((s) => s.step).filter((s, i, all) => i === 0 || all[i - 1] !== s);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error');
});

afterEach(() => {
  const consoleErrors = vi.mocked(console.error).mock.calls;
  // Spies first: the timer spies wrap the fake clock's functions
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  expect(consoleErrors).toEqual([]);
  h.track.mockClear();
  _resetPollStatesForTesting();
});

// =============================================================================
// INV-17: nothing is sent without an acknowledgment of the exact address
// =============================================================================

describe('INV-17: nothing is sent without an acknowledgment of the exact address', () => {
  it.each([
    ['no acknowledgment', ''],
    ['an acknowledgment for another address', BYSTANDER],
    ['an acknowledgment that differs in case', NEW_ADMIN.toLowerCase()],
    ['an acknowledgment with a trailing space', `${NEW_ADMIN} `],
    ['an acknowledgment with a leading space', ` ${NEW_ADMIN}`],
  ])('INV-17: a direct submit with %s sends nothing and stays on the form', async (_, value) => {
    const t = await setup();
    await submit(t, {
      newAdminAddress: NEW_ADMIN,
      expirationBlock: '',
      acknowledgedAddress: value,
    });
    await settle(WINDOW * 2);

    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(steps(t)).toEqual(['form']);
    expect(t.dialog().errorMessage).toBeNull();
    expect(t.dialog().errorKind).toBeNull();
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank address', { newAdminAddress: '', expirationBlock: '', acknowledgedAddress: '' }],
    [
      'a whitespace address acknowledged as typed',
      { newAdminAddress: '  ', expirationBlock: '', acknowledgedAddress: '  ' },
    ],
    ['the current admin, acknowledged', ack(ADMIN_WALLET)],
    ['the current admin in another case, acknowledged', ack(ADMIN_WALLET.toLowerCase())],
  ])('INV-17: a direct submit of %s sends nothing and sets no error step', async (_, data) => {
    const t = await setup();
    await submit(t, data);

    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(steps(t)).toEqual(['form']);
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(h.track).not.toHaveBeenCalled();
  });

  it('INV-17: an accepted submit sends exactly the acknowledged string', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));

    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(t.mock.transferAdminRole.mock.calls[0][1]).toBe(NEW_ADMIN);
    expect(t.dialog().step).toBe('pending');
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);
  });

  it('INV-17 (property): the service is called exactly when the four conditions hold, with the acknowledged address', async () => {
    const address = fc.constantFrom(
      NEW_ADMIN,
      BYSTANDER,
      ADMIN_WALLET,
      ADMIN_WALLET.toLowerCase(),
      NEW_ADMIN.toLowerCase(),
      `${NEW_ADMIN} `,
      '',
      ' '
    );
    const action = fc.constantFrom<AdminTransferAction | undefined>(
      ENABLED,
      { kind: 'hidden' },
      { kind: 'legacy' },
      {
        kind: 'disabled',
        reason: 'not-admin',
        message: ADMIN_TRANSFER_BLOCK_MESSAGES['not-admin'],
      },
      undefined
    );
    await fc.assert(
      fc.asyncProperty(address, address, action, async (newAdminAddress, acknowledged, act_) => {
        const t = await setup({ action: act_ });
        await submit(t, {
          newAdminAddress,
          expirationBlock: '',
          acknowledgedAddress: acknowledged,
        });

        const same = (a: string, b: string) =>
          a.trim().length > 0 && a.trim().toLowerCase() === b.trim().toLowerCase();
        const allowed =
          act_?.kind === 'enabled' &&
          newAdminAddress.trim().length > 0 &&
          !same(newAdminAddress, ADMIN_WALLET) &&
          acknowledged === newAdminAddress;

        expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(allowed ? 1 : 0);
        if (allowed) expect(t.mock.transferAdminRole.mock.calls[0][1]).toBe(acknowledged);
        expect(t.dialog().step).toBe(allowed ? 'pending' : 'form');
        t.unmount();
        vi.clearAllTimers();
        vi.mocked(globalThis.setTimeout).mockRestore();
        vi.mocked(globalThis.clearTimeout).mockRestore();
        _resetPollStatesForTesting();
      }),
      { numRuns: 60, seed: 1703 }
    );
  });
});

// =============================================================================
// INV-18: nothing is sent while the action is not enabled
// =============================================================================

describe('INV-18: nothing is sent while the action is not enabled', () => {
  const reasons: AdminTransferBlockReason[] = [
    'checking',
    'unsupported',
    'admin-is-contract',
    'no-wallet',
    'not-admin',
  ];
  const notEnabled: Array<[string, AdminTransferAction | undefined]> = [
    ...reasons.map((reason): [string, AdminTransferAction] => [
      `disabled (${reason})`,
      { kind: 'disabled', reason, message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason] },
    ]),
    ['hidden', { kind: 'hidden' }],
    ['legacy', { kind: 'legacy' }],
    ['undefined', undefined],
  ];

  it.each(notEnabled)(
    'INV-18: enabled, then %s: neither the latest submit nor the one captured before sends',
    async (_, next) => {
      const t = await setup();
      const captured = t.dialog().submit;

      t.setAction(next);
      await settle();
      await act(async () => {
        void captured(ack(NEW_ADMIN));
        await vi.advanceTimersByTimeAsync(0);
      });
      await submit(t, ack(NEW_ADMIN));

      expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
      expect(steps(t)).toEqual(['form']);
      expect(t.dialog().submittedAdmin).toBeNull();
    }
  );

  it.each(notEnabled)('INV-18: opened with action %s: submit sends nothing', async (_, action) => {
    const t = await setup({ action });
    await submit(t, ack(NEW_ADMIN));
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(t.dialog().step).toBe('form');
  });

  it('INV-18: the action turns enabled again: the submit captured while disabled now sends', async () => {
    const t = await setup({ action: { kind: 'hidden' } });
    const captured = t.dialog().submit;
    t.setAction(ENABLED);
    await settle();
    await act(async () => {
      void captured(ack(NEW_ADMIN));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });

  it('INV-18: the admin changes to the address in the form before the click: nothing is sent', async () => {
    const t = await setup();
    const captured = t.dialog().submit;
    await t.showAdmin(NEW_ADMIN);
    await act(async () => {
      void captured(ack(NEW_ADMIN));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(t.dialog().step).toBe('form');
  });
});

// =============================================================================
// INV-19: a one-step submission is one call of one shape
// =============================================================================

describe('INV-19: a one-step submission is one call of one shape', () => {
  it('INV-19: the service gets the contract, the address, no expiration and wallet execution', async () => {
    const t = await setup();
    await submit(t, {
      newAdminAddress: NEW_ADMIN,
      expirationBlock: '123',
      acknowledgedAddress: NEW_ADMIN,
    });

    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    const [contract, newAdmin, expiration, executionConfig] =
      t.mock.transferAdminRole.mock.calls[0];
    expect(contract).toBe(CONTRACT_ADDRESS);
    expect(newAdmin).toBe(NEW_ADMIN);
    expect(expiration).toBeUndefined();
    expect(executionConfig).toEqual({ method: 'eoa', allowAny: true });
  });

  it('INV-19: two submits in the same tick open one wallet prompt', async () => {
    const t = await setup();
    await act(async () => {
      void t.dialog().submit(ack(NEW_ADMIN));
      void t.dialog().submit(ack(NEW_ADMIN));
      void t.dialog().submit(ack(BYSTANDER));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);
  });

  it('INV-19: a submit while the wallet is open or the read-back is waiting sends nothing', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    expect(t.dialog().step).toBe('pending');
    await submit(t, ack(BYSTANDER));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    await sign(t);
    expect(t.dialog().step).toBe('confirming');
    await submit(t, ack(BYSTANDER));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);
  });

  it('INV-19: a submit on the success, failed, cancelled and unconfirmed screens sends nothing', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, USER_REJECTION_MESSAGE);
    expect(t.dialog().step).toBe('cancelled');
    await submit(t, ack(NEW_ADMIN));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    act(() => t.dialog().backToForm());
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, 'simulation failed');
    expect(t.dialog().step).toBe('error');
    await submit(t, ack(NEW_ADMIN));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(2);

    act(() => t.dialog().backToForm());
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    await submit(t, ack(NEW_ADMIN));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(3);

    act(() => t.dialog().reset());
    await submit(t, ack(NEW_ADMIN));
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await sign(t);
    expect(t.dialog().step).toBe('success');
    await submit(t, ack(BYSTANDER));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(4);
  });
});

// =============================================================================
// INV-20: nothing re-submits without the form
// =============================================================================

describe('INV-20: nothing re-submits without the form', () => {
  it.each([
    ['retry()', (d: UseAdminTransferDialogReturn) => d.retry()],
    ['backToForm()', (d: UseAdminTransferDialogReturn) => d.backToForm()],
  ])(
    'INV-20: %s after a rejected signature returns to the form and sends nothing',
    async (_, back) => {
      const t = await setup();
      await submit(t, ack(NEW_ADMIN));
      await refuse(t, USER_REJECTION_MESSAGE);
      expect(t.dialog().step).toBe('cancelled');

      await act(async () => {
        await back(t.dialog());
      });
      await settle(WINDOW * 2);

      expect(t.dialog().step).toBe('form');
      expect(t.dialog().errorKind).toBeNull();
      expect(t.dialog().errorMessage).toBeNull();
      expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ['retry()', (d: UseAdminTransferDialogReturn) => d.retry()],
    ['backToForm()', (d: UseAdminTransferDialogReturn) => d.backToForm()],
  ])(
    'INV-20: %s after a failed transaction returns to the form and sends nothing',
    async (_, back) => {
      const t = await setup();
      await submit(t, ack(NEW_ADMIN));
      await refuse(t, 'simulation failed');
      expect(t.dialog().step).toBe('error');
      expect(t.dialog().errorMessage).toBe('simulation failed');

      await act(async () => {
        await back(t.dialog());
      });
      await settle(WINDOW * 2);

      expect(t.dialog().step).toBe('form');
      expect(t.dialog().errorKind).toBeNull();
      expect(t.dialog().errorMessage).toBeNull();
      expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    }
  );

  it('INV-20: the next transaction after Back needs a new submit from the form', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, USER_REJECTION_MESSAGE);
    await act(async () => {
      await t.dialog().retry();
    });
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    // A stale acknowledgment for another address is refused; a new one is sent
    await submit(t, {
      newAdminAddress: BYSTANDER,
      expirationBlock: '',
      acknowledgedAddress: NEW_ADMIN,
    });
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    await submit(t, ack(BYSTANDER));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(2);
    expect(t.mock.transferAdminRole.mock.calls[1][1]).toBe(BYSTANDER);
  });

  it('INV-20: the unconfirmed screen has no way back to the form except reset', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW);
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('unconfirmed');

    await act(async () => {
      await t.dialog().retry();
      t.dialog().backToForm();
    });
    await settle();
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    act(() => t.dialog().reset());
    expect(t.dialog().step).toBe('form');
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });

  it('INV-20: retry, backToForm and reset send nothing from any step', async () => {
    const t = await setup();
    const poke = async () => {
      await act(async () => {
        await t.dialog().retry();
        t.dialog().backToForm();
      });
      await settle();
    };

    await poke(); // form
    expect(t.dialog().step).toBe('form');
    await submit(t, ack(NEW_ADMIN));
    await poke(); // pending
    expect(t.dialog().step).toBe('pending');
    await sign(t);
    await poke(); // confirming
    expect(t.dialog().step).toBe('confirming');
    await t.showAdmin(NEW_ADMIN);
    await poke(); // success
    expect(t.dialog().step).toBe('success');
    act(() => t.dialog().reset());
    await settle(WINDOW * 2);

    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// INV-21: the one-step step machine has only these transitions
// =============================================================================

describe('INV-21: the one-step step machine', () => {
  it('INV-21: the happy path is form → pending → confirming → success', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await t.showAdmin(NEW_ADMIN);
    expect(steps(t)).toEqual(['form', 'pending', 'confirming', 'success']);
  });

  it('INV-21: no form → error: a self-transfer or a refused guard never shows the error step', async () => {
    const t = await setup();
    await submit(t, ack(ADMIN_WALLET));
    await submit(t, { newAdminAddress: NEW_ADMIN, expirationBlock: '', acknowledgedAddress: '' });
    t.setAction({ kind: 'hidden' });
    await submit(t, ack(NEW_ADMIN));
    expect(steps(t)).toEqual(['form']);
    expect(t.history.every((s) => s.errorKind === null)).toBe(true);
  });

  it('INV-21: nothing leaves success except reset', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await t.showAdmin(NEW_ADMIN);
    expect(t.dialog().step).toBe('success');

    await act(async () => {
      await t.dialog().retry();
      t.dialog().backToForm();
    });
    await submit(t, ack(BYSTANDER));
    t.setAction({
      kind: 'disabled',
      reason: 'not-admin',
      message: ADMIN_TRANSFER_BLOCK_MESSAGES['not-admin'],
    });
    await t.showAdmin(BYSTANDER);
    await settle(WINDOW * 2);
    expect(t.dialog().step).toBe('success');
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);

    act(() => t.dialog().reset());
    expect(t.dialog().step).toBe('form');
  });

  it('INV-21: errorKind is set exactly on the error step, in every render of every path', async () => {
    const t = await setup();
    // cancelled, back, failed, back, unconfirmed, reset, success
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, USER_REJECTION_MESSAGE);
    act(() => t.dialog().backToForm());
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, 'boom');
    expect(t.dialog().errorKind).toBe('failed');
    act(() => t.dialog().backToForm());
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    act(() => t.dialog().reset());
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await t.showAdmin(NEW_ADMIN);
    expect(t.dialog().step).toBe('success');

    for (const snapshot of t.history) {
      expect(snapshot.errorKind !== null).toBe(snapshot.step === 'error');
    }
  });

  it('INV-21: submittedAdmin lasts from the accepted submit until reset; transactionId only after the mutation resolved', async () => {
    const t = await setup();
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(t.dialog().transactionId).toBeNull();

    await submit(t, ack(NEW_ADMIN));
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);
    expect(t.dialog().transactionId).toBeNull();

    await refuse(t, USER_REJECTION_MESSAGE);
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);
    expect(t.dialog().transactionId).toBeNull();
    act(() => t.dialog().backToForm());
    expect(t.dialog().submittedAdmin).toBe(NEW_ADMIN);

    await submit(t, ack(BYSTANDER));
    expect(t.dialog().submittedAdmin).toBe(BYSTANDER);
    expect(t.dialog().transactionId).toBeNull();
    await sign(t, 'tx-77');
    expect(t.dialog().step).toBe('confirming');
    expect(t.dialog().transactionId).toBe('tx-77');
    await settle(WINDOW);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.dialog().transactionId).toBe('tx-77');
    expect(t.dialog().submittedAdmin).toBe(BYSTANDER);

    act(() => t.dialog().reset());
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(t.dialog().transactionId).toBeNull();

    for (const snapshot of t.history) {
      if (snapshot.step === 'pending' || snapshot.step === 'cancelled') {
        expect(snapshot.transactionId).toBeNull();
      }
      if (snapshot.step !== 'form') expect(snapshot.submittedAdmin).not.toBeNull();
    }
  });

  it('INV-21: a result without a string id leaves transactionId null and still confirms by the admin', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    t.prompts[0].resolve({} as Partial<OperationResult> as OperationResult);
    await settle();
    expect(t.dialog().step).toBe('success');
    expect(t.dialog().transactionId).toBeNull();
  });
});

// =============================================================================
// INV-24: one timer, no polling of its own, nothing left behind
// =============================================================================

describe('INV-24: one timer, nothing left behind', () => {
  it('INV-24: one deadline timer while confirming, none before the mutation resolves, none after success', async () => {
    const t = await setup();
    expect(t.liveDeadlineTimers()).toBe(0);
    await submit(t, ack(NEW_ADMIN));
    expect(t.liveDeadlineTimers()).toBe(0);
    await sign(t);
    expect(t.dialog().step).toBe('confirming');
    expect(t.liveDeadlineTimers()).toBe(1);

    await t.showAdmin(NEW_ADMIN);
    expect(t.dialog().step).toBe('success');
    expect(t.liveDeadlineTimers()).toBe(0);

    await settle(WINDOW * 2);
    expect(t.dialog().step).toBe('success');
    expect(t.ownRefetches()).toEqual([]);
    expect(t.warnings()).toEqual([]);
    expect(t.onSuccess).toHaveBeenCalledTimes(1);
  });

  it('INV-24: none after unconfirmed, and one extra admin refetch in total', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.liveDeadlineTimers()).toBe(0);

    await settle(WINDOW * 2);
    expect(t.ownRefetches()).toEqual([ADMIN_KEY]);
    expect(t.warnings()).toHaveLength(1);
  });

  it('INV-24: an early third-address verdict clears the timer; the deadline then does nothing', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await t.showAdmin(BYSTANDER);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.liveDeadlineTimers()).toBe(0);

    await settle(WINDOW * 2);
    expect(t.ownRefetches()).toEqual([]);
    expect(t.warnings()).toHaveLength(1);
  });

  it('INV-24: reset while confirming clears the timer; the old deadline never reaches the next visit', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    expect(t.liveDeadlineTimers()).toBe(1);

    act(() => t.dialog().reset());
    expect(t.liveDeadlineTimers()).toBe(0);
    const before = t.history.length;
    await settle(WINDOW * 2);

    expect(t.dialog().step).toBe('form');
    expect(t.history.slice(before).every((s) => s.step === 'form')).toBe(true);
    expect(t.ownRefetches()).toEqual([]);
    expect(t.warnings()).toEqual([]);
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it('INV-24: unmount while confirming clears the timer; nothing fires afterwards', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    expect(t.liveDeadlineTimers()).toBe(1);

    t.unmount();
    expect(t.liveDeadlineTimers()).toBe(0);
    // vi.getTimerCount() cannot be 0 here: react-query keeps its own cache-collection timers
    // (5 and 10 minutes) after unmount. The hook's timer is told apart by its delay, and
    // running every timer that is left must do nothing.

    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await settle(WINDOW * 2);
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(t.ownRefetches()).toEqual([]);
    expect(t.warnings()).toEqual([]);
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it('INV-24: a mutation that resolves after reset changes nothing', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    act(() => t.dialog().reset());
    expect(t.dialog().step).toBe('form');
    const before = t.history.length;

    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await sign(t);
    await settle(WINDOW * 2);

    expect(t.history.slice(before).every((s) => s.step === 'form')).toBe(true);
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(t.dialog().transactionId).toBeNull();
    expect(t.onSuccess).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    expect(t.liveDeadlineTimers()).toBe(0);
    expect(t.ownRefetches()).toEqual([]);
  });

  it('INV-24: a mutation that rejects after reset changes nothing', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    act(() => t.dialog().reset());
    const before = t.history.length;

    await refuse(t, 'late failure');
    await settle(WINDOW * 2);

    expect(t.history.slice(before).every((s) => s.step === 'form' && s.errorKind === null)).toBe(
      true
    );
    expect(t.dialog().errorMessage).toBeNull();
    expect(t.ownRefetches()).toEqual([]);
  });

  it('INV-24: a result of an earlier submission does not touch the next one', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    act(() => t.dialog().reset());
    await submit(t, ack(BYSTANDER));
    expect(t.dialog().step).toBe('pending');

    // The first wallet prompt answers late, with a failure and then nothing else
    t.prompts[0].reject(new Error('late failure'));
    await settle();
    expect(t.dialog().step).toBe('pending');
    expect(t.dialog().submittedAdmin).toBe(BYSTANDER);
    expect(t.dialog().errorMessage).toBeNull();
  });

  it('INV-24: a mutation that resolves or rejects after unmount does nothing and raises no warning', async () => {
    const resolved = await setup();
    await submit(resolved, ack(NEW_ADMIN));
    resolved.unmount();
    resolved.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await sign(resolved);
    await settle(WINDOW * 2);
    expect(resolved.onSuccess).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    expect(resolved.liveDeadlineTimers()).toBe(0);
    expect(resolved.ownRefetches()).toEqual([]);
    expect(resolved.warnings()).toEqual([]);

    vi.mocked(globalThis.setTimeout).mockRestore();
    vi.mocked(globalThis.clearTimeout).mockRestore();
    const rejected = await setup();
    await submit(rejected, ack(NEW_ADMIN));
    rejected.unmount();
    await refuse(rejected, 'late failure');
    await settle(WINDOW * 2);
    expect(rejected.ownRefetches()).toEqual([]);
    expect(rejected.warnings()).toEqual([]);
  });

  it('INV-24: the hook starts no interval', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const t = await setup({ observeAdmin: false });
    const baseline = setIntervalSpy.mock.calls.length;
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW * 2);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(setIntervalSpy.mock.calls.length).toBe(baseline);
  });
});

// =============================================================================
// INV-25: the read-back belongs to the contract the transaction was sent to
// =============================================================================

describe('INV-25: the read-back belongs to its contract', () => {
  function otherContract(t: Harness, address: string, id: string): UseSelectedContractReturn {
    const current = h.selected as UseSelectedContractReturn;
    t.chain.admins.set(address, NEW_ADMIN);
    return {
      ...current,
      selectedContract: current.selectedContract
        ? { ...current.selectedContract, id, address }
        : null,
    };
  }

  it('INV-25: another contract whose admin equals the submitted address never gives success', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    expect(t.dialog().step).toBe('confirming');

    t.selectContract(otherContract(t, CONTRACT_Y, 'contract-y'));
    await settle();

    expect(t.onClose).toHaveBeenCalledTimes(1);
    expect(t.dialog().step).toBe('form');
    expect(t.dialog().submittedAdmin).toBeNull();
    expect(t.liveDeadlineTimers()).toBe(0);

    await settle(WINDOW * 2);
    expect(steps(t)).not.toContain('success');
    expect(t.onSuccess).not.toHaveBeenCalled();
    // No refetch of the hook's own was aimed at the other contract
    expect(
      t.ownRefetches().filter((key) => key !== ADMIN_KEY),
      'refetches for another contract'
    ).toEqual([]);
  });

  it('INV-25: the same address on another network counts as another contract', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);

    const current = h.selected as UseSelectedContractReturn;
    t.selectContract({
      ...selectedContractState(createTransferRuntime(t.mock.service, EVM_NETWORK), EVM_NETWORK),
      selectedContract: current.selectedContract
        ? { ...current.selectedContract, id: 'same-address-other-network' }
        : null,
    });
    await settle();
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await settle(WINDOW * 2);

    expect(t.onClose).toHaveBeenCalledTimes(1);
    expect(steps(t)).not.toContain('success');
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it('INV-25: switching contracts while the wallet is open discards the late result', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.selectContract(otherContract(t, CONTRACT_Y, 'contract-y'));
    await settle();
    expect(t.onClose).toHaveBeenCalledTimes(1);

    await sign(t);
    await settle(WINDOW * 2);
    expect(steps(t)).toEqual(['form', 'pending', 'form']);
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it('INV-25: with no submission, selecting another contract neither resets nor closes', async () => {
    const t = await setup();
    t.selectContract(otherContract(t, CONTRACT_Y, 'contract-y'));
    await settle();
    expect(t.onClose).not.toHaveBeenCalled();
  });

  it('INV-25: the deadline refetch targets the submission’s contract', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW);
    expect(t.ownRefetches()).toEqual([ADMIN_KEY]);
  });
});

// =============================================================================
// INV-26: "Admin Transferred" means the contract's admin is the submitted address
// =============================================================================

describe('INV-26: success is the read-back', () => {
  it('INV-26: a resolved mutation with the old admin is confirming, never success; the new admin then gives success once', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW / 2);

    expect(t.dialog().step).toBe('confirming');
    expect(steps(t)).not.toContain('success');
    expect(t.onSuccess).not.toHaveBeenCalled();
    expect(t.mock.getAdminInfo.mock.calls.length).toBeGreaterThan(1);

    await t.showAdmin(NEW_ADMIN);
    expect(t.dialog().step).toBe('success');
    expect(t.onSuccess).toHaveBeenCalledTimes(1);

    // Later reads, a later admin and the old deadline do not call it again
    await t.showAdmin(BYSTANDER);
    await settle(WINDOW * 2);
    expect(t.onSuccess).toHaveBeenCalledTimes(1);
    expect(t.dialog().step).toBe('success');
  });

  it('INV-26: the admin read that confirms is the one the page shows (case and spacing ignored)', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await t.showAdmin(` ${NEW_ADMIN.toLowerCase()} `);
    expect(t.dialog().step).toBe('success');
  });

  it('INV-26: an onSuccess that throws leaves the success screen', async () => {
    const t = await setup({
      onSuccess: () => {
        throw new Error('refresh failed');
      },
    });
    await submit(t, ack(NEW_ADMIN));
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await sign(t);
    await settle();
    expect(t.dialog().step).toBe('success');
    expect(t.onSuccess).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// INV-27: the wait for the read-back is bounded and starts by looking
// =============================================================================

describe('INV-27: the wait is bounded and starts by looking', () => {
  it('INV-27 (a): the admin is already new when the mutation resolves: success with no wait', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await sign(t);

    expect(t.dialog().step).toBe('success');
    expect(t.liveDeadlineTimers()).toBe(0);
    expect(t.onSuccess).toHaveBeenCalledTimes(1);
    expect(t.ownRefetches()).toEqual([]);
  });

  it('INV-27 (b): the admin changes at 12 s: success at 12 s', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(11_999);
    expect(t.dialog().step).toBe('confirming');

    await settle(1);
    await t.showAdmin(NEW_ADMIN);
    expect(t.dialog().step).toBe('success');
  });

  it('INV-27 (b): the page’s own polling brings the new admin: success without a reload', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(6_000);
    expect(t.dialog().step).toBe('confirming');

    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await settle(5_000);
    expect(t.dialog().step).toBe('success');
    expect(t.ownRefetches()).toEqual([]);
  });

  it('INV-27 (c): the admin never changes: unconfirmed at the deadline after one refetch, one warning', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t, 'tx-42');
    await settle(WINDOW - 1);
    expect(t.dialog().step).toBe('confirming');
    expect(t.ownRefetches()).toEqual([]);

    await settle(1);
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.ownRefetches()).toEqual([ADMIN_KEY]);
    expect(t.onSuccess).not.toHaveBeenCalled();

    const warnings = t.warnings();
    expect(warnings).toHaveLength(1);
    expect(String(warnings[0][1])).toContain(CONTRACT_ADDRESS);
    expect(String(warnings[0][1])).toContain('tx-42');
  });

  it('INV-27 (c): the wait ends only when the deadline refetch settles', async () => {
    const t = await setup({ observeAdmin: false });
    const slowRead = deferred<AdminInfo>();
    await t.queryClient.prefetchQuery({
      queryKey: queryKeys.contractAdminInfo(CONTRACT_ADDRESS),
      queryFn: () => t.mock.getAdminInfo(CONTRACT_ADDRESS),
    });
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    t.mock.getAdminInfo.mockImplementation(() => slowRead.promise);

    await settle(WINDOW + 5_000);
    expect(t.dialog().step).toBe('confirming');

    slowRead.resolve({ admin: ADMIN_WALLET, state: 'active' });
    await settle();
    expect(t.dialog().errorKind).toBe('unconfirmed');
  });

  it('INV-27 (d): the admin read fails throughout: unconfirmed at the deadline, not earlier, never success', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.chain.failReads = true;
    await sign(t);
    await settle(WINDOW - 1);
    expect(t.dialog().step).toBe('confirming');

    await settle(1);
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(steps(t)).not.toContain('success');
    expect(t.onSuccess).not.toHaveBeenCalled();
    expect(t.warnings()).toHaveLength(1);
  });

  it('INV-27 (e): the deadline refetch returns the new admin: success', async () => {
    // No admin query is mounted, so the only read after the mutation's own is the deadline's
    const t = await setup({ observeAdmin: false });
    await t.queryClient.prefetchQuery({
      queryKey: queryKeys.contractAdminInfo(CONTRACT_ADDRESS),
      queryFn: () => t.mock.getAdminInfo(CONTRACT_ADDRESS),
    });
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(WINDOW - 1);
    expect(t.dialog().step).toBe('confirming');

    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await settle(1);
    expect(t.dialog().step).toBe('success');
    expect(t.onSuccess).toHaveBeenCalledTimes(1);
    expect(t.warnings()).toEqual([]);
  });

  it('INV-27 (f): a third address at 7 s: unconfirmed at 7 s, one warning', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    await settle(7_000);
    expect(t.dialog().step).toBe('confirming');

    await t.showAdmin(BYSTANDER);
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.warnings()).toHaveLength(1);
    expect(t.onSuccess).not.toHaveBeenCalled();

    // The submitted address showing up later does not turn it into success
    await t.showAdmin(NEW_ADMIN);
    await settle(WINDOW * 2);
    expect(t.dialog().errorKind).toBe('unconfirmed');
    expect(t.warnings()).toHaveLength(1);
  });

  it('INV-27: an admin read that turns blank during the wait is not a verdict', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    await sign(t);
    act(() => {
      t.queryClient.setQueryData<AdminInfo>(queryKeys.contractAdminInfo(CONTRACT_ADDRESS), {
        admin: null,
      });
    });
    await settle();
    expect(t.dialog().step).toBe('confirming');
  });
});

// =============================================================================
// INV-28: a rejected signature or a failed transaction leaves the truth on the page
// =============================================================================

describe('INV-28: rejection and failure', () => {
  it('INV-28: the adapter’s rejection text gives cancelled, with no refetch, no success and no analytics', async () => {
    const t = await setup();
    const readsBefore = t.mock.getAdminInfo.mock.calls.length;
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, USER_REJECTION_MESSAGE);
    await settle(WINDOW * 2);

    expect(steps(t)).toEqual(['form', 'pending', 'cancelled']);
    expect(t.dialog().errorKind).toBeNull();
    expect(t.dialog().transactionId).toBeNull();
    expect(t.ownRefetches()).toEqual([]);
    expect(t.mock.getAdminInfo.mock.calls.length).toBe(readsBefore);
    expect(t.onSuccess).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    expect(t.liveDeadlineTimers()).toBe(0);
  });

  it('INV-28: any other error gives error/failed with the message and one admin refetch', async () => {
    const t = await setup();
    const readsBefore = t.mock.getAdminInfo.mock.calls.length;
    await submit(t, ack(NEW_ADMIN));
    await refuse(t, 'HostError: Error(Auth, InvalidAction)');
    await settle(WINDOW * 2);

    expect(steps(t)).toEqual(['form', 'pending', 'error']);
    expect(t.dialog().errorKind).toBe('failed');
    expect(t.dialog().errorMessage).toBe('HostError: Error(Auth, InvalidAction)');
    expect(t.dialog().transactionId).toBeNull();
    expect(t.ownRefetches()).toEqual([ADMIN_KEY]);
    expect(t.mock.getAdminInfo.mock.calls.length).toBe(readsBefore + 1);
    expect(t.onSuccess).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    expect(t.liveDeadlineTimers()).toBe(0);
  });

  it('INV-28: a non-Error rejection is still a failure with its text', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.prompts[0].reject('plain failure');
    await settle();
    expect(t.dialog().errorKind).toBe('failed');
    expect(t.dialog().errorMessage).toBe('plain failure');
  });

  it('INV-28: a failure is not reinterpreted as success when the refetch shows the submitted address', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.chain.admins.set(CONTRACT_ADDRESS, NEW_ADMIN);
    await refuse(t, 'timeout waiting for confirmation');
    await settle(WINDOW * 2);

    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorKind).toBe('failed');
    expect(steps(t)).not.toContain('success');
    expect(steps(t)).not.toContain('confirming');
    expect(t.onSuccess).not.toHaveBeenCalled();
  });

  it('INV-28: a failing refetch after a failed transfer does not escape the hook', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    t.chain.failReads = true;
    await refuse(t, 'boom');
    await settle(WINDOW);
    expect(t.dialog().errorKind).toBe('failed');
    expect(t.dialog().errorMessage).toBe('boom');
  });

  it('INV-28: analytics fires once, when the mutation resolves', async () => {
    const t = await setup();
    await submit(t, ack(NEW_ADMIN));
    expect(h.track).not.toHaveBeenCalled();
    await sign(t);
    expect(h.track).toHaveBeenCalledTimes(1);
    await t.showAdmin(NEW_ADMIN);
    expect(h.track).toHaveBeenCalledTimes(1);
  });
});
