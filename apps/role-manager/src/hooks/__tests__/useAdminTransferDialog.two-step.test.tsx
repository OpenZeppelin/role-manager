/**
 * SF-3 (sac-admin-transfer) INV-16: characterization of the two-step path of
 * useAdminTransferDialog. A two-step contract gets exactly the flow it had before SF-3.
 *
 * This file passes unchanged on the commit before SF-3 (bc27544) and after it. It therefore
 * uses nothing SF-3 added: the options are `currentAdmin`, `onClose` and `onSuccess` only, and
 * the one group that reads SF-3's new return fields skips itself where they do not exist.
 * The hook runs over the real transfer mutation and a mocked access-control service.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExpirationMetadata, OperationResult } from '@openzeppelin/ui-types';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';

import {
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  OTHER_ADMIN,
  selectedContractState,
  STELLAR_NETWORK,
  TWO_STEP_ADMIN_CAPABILITIES,
  type MockService,
} from '../../__tests__/fixtures/admin-views';
import { _resetPollStatesForTesting } from '../mutationPolling';
import { useAdminTransferDialog } from '../useAdminTransferDialog';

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

const REQUIRED: ExpirationMetadata = {
  mode: 'required',
  label: 'Expiration Ledger',
  unit: 'ledger number',
};
const NONE: ExpirationMetadata = { mode: 'none' };
const CONTRACT_MANAGED: ExpirationMetadata = {
  mode: 'contract-managed',
  label: 'Accept Schedule',
  currentValue: 1_800_000_000,
};
const WALLET_EXECUTION = { method: 'eoa', allowAny: true };
const CURRENT_BLOCK = 1_000;

type Dialog = ReturnType<typeof useAdminTransferDialog>;
type FormData = Parameters<Dialog['submit']>[0];

function form(newAdminAddress: string, expirationBlock = ''): FormData {
  return { newAdminAddress, expirationBlock, acknowledgedAddress: '' };
}

interface Prompt {
  resolve: (result: OperationResult) => void;
  reject: (error: unknown) => void;
}

interface Harness {
  dialog: () => Dialog;
  steps: () => string[];
  mock: MockService;
  prompts: Prompt[];
  block: { value: number | Promise<number> };
  getCurrentBlock: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
  onSuccess: ReturnType<typeof vi.fn>;
  unmount: () => void;
}

async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function setup(
  options: {
    /** Omitted: the service has no getExpirationMetadata. */
    expiration?: ExpirationMetadata;
    block?: number | Promise<number>;
    onSuccess?: () => void | Promise<void>;
  } = {}
): Promise<Harness> {
  const mock = createMockService({
    capabilities: TWO_STEP_ADMIN_CAPABILITIES,
    adminInfo: { admin: CONTRACT_ADMIN, state: 'active' },
  });
  const prompts: Prompt[] = [];
  mock.transferAdminRole.mockImplementation(
    () =>
      new Promise<OperationResult>((resolve, reject) => {
        prompts.push({ resolve, reject });
      })
  );
  if (options.expiration) {
    const metadata = options.expiration;
    mock.service.getExpirationMetadata = vi.fn(async () => metadata);
  }

  const block = { value: options.block ?? CURRENT_BLOCK };
  const getCurrentBlock = vi.fn(async () => block.value);
  const runtime: RoleManagerRuntime = Object.assign(createRuntime(mock.service), {
    query: { getCurrentBlock } as Partial<
      RoleManagerRuntime['query']
    > as RoleManagerRuntime['query'],
  });
  h.selected = selectedContractState(runtime);
  h.wallet = { address: CONTRACT_ADMIN, isConnected: true };

  const onClose = vi.fn();
  const onSuccess = vi.fn(options.onSuccess);
  const history: string[] = [];
  const view = renderHook(
    () => {
      const dialog = useAdminTransferDialog({ currentAdmin: CONTRACT_ADMIN, onClose, onSuccess });
      history.push(dialog.step);
      return dialog;
    },
    { wrapper: createWrapper(createQueryClient()) }
  );
  // The metadata read, then the current-block read it enables
  for (let round = 0; round < 4; round++) await settle(1);

  return {
    dialog: () => view.result.current,
    steps: () => history.filter((s, i) => i === 0 || history[i - 1] !== s),
    mock,
    prompts,
    block,
    getCurrentBlock,
    onClose,
    onSuccess,
    unmount: view.unmount,
  };
}

async function submit(harness: Harness, data: FormData): Promise<void> {
  await act(async () => {
    void harness.dialog().submit(data);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function retry(harness: Harness): Promise<void> {
  await act(async () => {
    void harness.dialog().retry();
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** The first four arguments the service got: contract, new admin, expiration, execution. */
function sent(harness: Harness, call = 0): unknown[] {
  return harness.mock.transferAdminRole.mock.calls[call].slice(0, 4);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  h.track.mockClear();
  _resetPollStatesForTesting();
});

// =============================================================================
// Expiration follows the adapter's metadata
// =============================================================================

describe('INV-16 (two-step): expiration input follows the adapter’s metadata', () => {
  it('INV-16: mode "required" asks for an expiration and exposes the current block', async () => {
    const t = await setup({ expiration: REQUIRED });
    expect(t.dialog().requiresExpiration).toBe(true);
    expect(t.dialog().currentBlock).toBe(CURRENT_BLOCK);
    expect(t.dialog().expirationMetadata).toEqual(REQUIRED);
  });

  it.each([
    ['mode "none"', NONE],
    ['mode "contract-managed"', CONTRACT_MANAGED],
    ['no metadata method on the service', undefined],
  ])('INV-16: %s asks for none and reads no current block', async (_, expiration) => {
    const t = await setup({ expiration });
    expect(t.dialog().requiresExpiration).toBe(false);
    expect(t.dialog().currentBlock).toBeNull();
    expect(t.dialog().expirationMetadata).toEqual(expiration);
    expect(t.getCurrentBlock).not.toHaveBeenCalled();
  });

  it('INV-16: the wallet state is the connected address', async () => {
    const t = await setup();
    expect(t.dialog().isWalletConnected).toBe(true);
    expect(t.dialog().step).toBe('form');
    expect(t.dialog().errorMessage).toBeNull();
  });
});

// =============================================================================
// Validation goes to the error step
// =============================================================================

describe('INV-16 (two-step): validation failures go to the error step and send nothing', () => {
  it.each([
    ['the same string', CONTRACT_ADMIN],
    ['another case', CONTRACT_ADMIN.toLowerCase()],
  ])('INV-16: a self-transfer (%s) is the error step', async (_, address) => {
    const t = await setup({ expiration: NONE });
    await submit(t, form(address));
    expect(t.steps()).toEqual(['form', 'error']);
    expect(t.dialog().errorMessage).toBe('Cannot transfer to yourself');
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', ''],
    ['blank', '   '],
  ])('INV-16: a required expiration left %s is the error step', async (_, value) => {
    const t = await setup({ expiration: REQUIRED });
    await submit(t, form(OTHER_ADMIN, value));
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorMessage).toBe('Expiration is required for this transfer');
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it('INV-16: a required expiration with no current block yet is the error step', async () => {
    const t = await setup({ expiration: REQUIRED, block: new Promise<number>(() => {}) });
    expect(t.dialog().currentBlock).toBeNull();
    await submit(t, form(OTHER_ADMIN, '2000'));
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorMessage).toBe(
      'Unable to validate expiration: current block not available. Please try again.'
    );
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it.each([
    ['below the current block', String(CURRENT_BLOCK - 1)],
    ['equal to the current block', String(CURRENT_BLOCK)],
    ['not a number', 'soon'],
  ])('INV-16: a required expiration %s is the error step', async (_, value) => {
    const t = await setup({ expiration: REQUIRED });
    await submit(t, form(OTHER_ADMIN, value));
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorMessage).toBe(
      `Expiration must be greater than current block (${CURRENT_BLOCK})`
    );
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
  });
});

// =============================================================================
// What is sent
// =============================================================================

describe('INV-16 (two-step): what is sent', () => {
  it('INV-16: a required expiration is sent as a number, with wallet execution', async () => {
    const t = await setup({ expiration: REQUIRED });
    await submit(t, form(OTHER_ADMIN, String(CURRENT_BLOCK + 1)));
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(sent(t)).toEqual([CONTRACT_ADDRESS, OTHER_ADMIN, CURRENT_BLOCK + 1, WALLET_EXECUTION]);
    expect(t.dialog().step).toBe('pending');
  });

  it.each([
    ['mode "none"', NONE],
    ['mode "contract-managed"', CONTRACT_MANAGED],
    ['no metadata method on the service', undefined],
  ])(
    'INV-16: with %s the expiration sent is the number 0, whatever the form holds',
    async (_, expiration) => {
      const t = await setup({ expiration });
      await submit(t, form(OTHER_ADMIN, '777'));
      expect(sent(t)).toEqual([CONTRACT_ADDRESS, OTHER_ADMIN, 0, WALLET_EXECUTION]);
      expect(typeof t.mock.transferAdminRole.mock.calls[0][2]).toBe('number');
    }
  );

  it('INV-16: no acknowledgment is needed or read', async () => {
    const t = await setup({ expiration: NONE });
    await submit(t, { ...form(OTHER_ADMIN), acknowledgedAddress: 'something else' });
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(sent(t)[1]).toBe(OTHER_ADMIN);
  });
});

// =============================================================================
// Success is the mutation resolving
// =============================================================================

describe('INV-16 (two-step): success is the mutation resolving', () => {
  it('INV-16: pending while the wallet is open, then success, one analytics event, onSuccess, auto-close after 1.5 s', async () => {
    const t = await setup({ expiration: NONE });
    await submit(t, form(OTHER_ADMIN));
    expect(t.steps()).toEqual(['form', 'pending']);
    expect(h.track).not.toHaveBeenCalled();
    expect(t.onSuccess).not.toHaveBeenCalled();

    // The admin read still shows the old admin: two-step success does not wait for it
    t.prompts[0].resolve({ id: 'tx-1' });
    await settle();
    expect(t.steps()).toEqual(['form', 'pending', 'success']);
    expect(t.dialog().errorMessage).toBeNull();
    expect(h.track).toHaveBeenCalledTimes(1);
    expect(h.track).toHaveBeenCalledWith({
      networkId: STELLAR_NETWORK.id,
      ecosystem: STELLAR_NETWORK.ecosystem,
    });
    expect(t.onSuccess).toHaveBeenCalledTimes(1);

    expect(t.onClose).not.toHaveBeenCalled();
    await settle(1_499);
    expect(t.onClose).not.toHaveBeenCalled();
    await settle(1);
    expect(t.onClose).toHaveBeenCalledTimes(1);
  });

  it('INV-16: an onSuccess that throws does not block the auto-close', async () => {
    const t = await setup({
      expiration: NONE,
      onSuccess: async () => {
        throw new Error('refresh failed');
      },
    });
    await submit(t, form(OTHER_ADMIN));
    t.prompts[0].resolve({ id: 'tx-1' });
    await settle(1_500);
    expect(t.dialog().step).toBe('success');
    expect(t.onClose).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// Cancelled, failed, retry
// =============================================================================

describe('INV-16 (two-step): cancelled, failed and retry', () => {
  it('INV-16: a rejected signature is the cancelled step; retry (Back) re-submits the stored data', async () => {
    const t = await setup({ expiration: REQUIRED });
    await submit(t, form(OTHER_ADMIN, '1500'));
    t.prompts[0].reject(new Error('Transaction was rejected by user'));
    await settle();
    expect(t.steps()).toEqual(['form', 'pending', 'cancelled']);
    expect(h.track).not.toHaveBeenCalled();
    expect(t.onSuccess).not.toHaveBeenCalled();

    await retry(t);
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(2);
    expect(sent(t, 1)).toEqual(sent(t, 0));
    expect(sent(t, 1)).toEqual([CONTRACT_ADDRESS, OTHER_ADMIN, 1500, WALLET_EXECUTION]);
    expect(t.dialog().step).toBe('pending');
  });

  it('INV-16: a failed transaction is the error step with the message; retry re-submits and can succeed', async () => {
    const t = await setup({ expiration: NONE });
    await submit(t, form(OTHER_ADMIN));
    t.prompts[0].reject(new Error('simulation failed'));
    await settle();
    expect(t.steps()).toEqual(['form', 'pending', 'error']);
    expect(t.dialog().errorMessage).toBe('simulation failed');
    expect(h.track).not.toHaveBeenCalled();

    await retry(t);
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(2);
    expect(sent(t, 1)).toEqual([CONTRACT_ADDRESS, OTHER_ADMIN, 0, WALLET_EXECUTION]);
    expect(t.dialog().errorMessage).toBeNull();

    t.prompts[1].resolve({ id: 'tx-2' });
    await settle();
    expect(t.dialog().step).toBe('success');
    expect(h.track).toHaveBeenCalledTimes(1);
  });

  it('INV-16: retry checks a required expiration against the current block again', async () => {
    const t = await setup({ expiration: REQUIRED });
    await submit(t, form(OTHER_ADMIN, '1500'));
    t.prompts[0].reject(new Error('simulation failed'));
    await settle();

    t.block.value = 1_500;
    await settle(5_000);
    expect(t.dialog().currentBlock).toBe(1_500);

    await retry(t);
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(t.dialog().step).toBe('error');
    expect(t.dialog().errorMessage).toBe('Expiration must be greater than current block (1500)');
  });

  it('INV-16: retry with nothing submitted yet, or after reset, sends nothing', async () => {
    const t = await setup({ expiration: NONE });
    await retry(t);
    expect(t.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(t.dialog().step).toBe('form');

    await submit(t, form(OTHER_ADMIN));
    t.prompts[0].reject(new Error('simulation failed'));
    await settle();
    act(() => t.dialog().reset());
    expect(t.dialog().step).toBe('form');
    expect(t.dialog().errorMessage).toBeNull();

    await retry(t);
    expect(t.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    expect(t.dialog().step).toBe('form');
  });

  it('INV-16: reset from the error step of a validation failure clears it', async () => {
    const t = await setup({ expiration: NONE });
    await submit(t, form(CONTRACT_ADMIN));
    expect(t.dialog().step).toBe('error');
    act(() => t.dialog().reset());
    expect(t.dialog().step).toBe('form');
    expect(t.dialog().errorMessage).toBeNull();
  });
});

// =============================================================================
// Nothing of the one-step flow leaks in
// =============================================================================

describe('INV-16 (two-step): nothing of the one-step flow', () => {
  it('INV-16: the confirming step is never entered and no read-back deadline is started', async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const t = await setup({ expiration: NONE });
    await submit(t, form(OTHER_ADMIN));
    t.prompts[0].reject(new Error('simulation failed'));
    await settle();
    await retry(t);
    t.prompts[1].reject(new Error('Transaction was rejected by user'));
    await settle();
    await retry(t);
    t.prompts[2].resolve({ id: 'tx-3' });
    await settle(60_000);

    expect(t.steps()).toEqual([
      'form',
      'pending',
      'error',
      'pending',
      'cancelled',
      'pending',
      'success',
    ]);
    expect(t.steps()).not.toContain('confirming');
    const delays = setTimeoutSpy.mock.calls.map(([, delay]) => delay);
    expect(delays).toContain(1_500);
    expect(delays).not.toContain(30_000);
  });

  it('INV-16 (after SF-3): errorKind is "failed" on the error step and null otherwise; no submitted admin or transaction id', async () => {
    const t = await setup({ expiration: NONE });
    // The fields below do not exist before SF-3; there is nothing to characterize there
    if (!('errorKind' in t.dialog())) return;
    const fields = () => t.dialog() as Dialog & Record<string, unknown>;

    expect(fields().errorKind).toBeNull();
    await submit(t, form(CONTRACT_ADMIN));
    expect(fields().errorKind).toBe('failed');
    act(() => t.dialog().reset());
    expect(fields().errorKind).toBeNull();

    await submit(t, form(OTHER_ADMIN));
    expect(fields().errorKind).toBeNull();
    t.prompts[0].reject(new Error('simulation failed'));
    await settle();
    expect(fields().errorKind).toBe('failed');

    await retry(t);
    t.prompts[1].resolve({ id: 'tx-9' });
    await settle();
    expect(t.dialog().step).toBe('success');
    expect(fields().errorKind).toBeNull();
    expect(fields().submittedAdmin).toBeNull();
    expect(fields().transactionId).toBeNull();
  });
});
