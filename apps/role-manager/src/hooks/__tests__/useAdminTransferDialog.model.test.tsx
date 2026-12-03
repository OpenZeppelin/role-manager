/**
 * SF-3 (sac-admin-transfer): model-based test of the one-step step machine.
 * INV-20 (nothing re-submits without the form) and INV-21 (only the listed transitions).
 *
 * fast-check generates sequences of user, wallet, chain and clock events. After every event
 * the hook is compared with a small model of the invariants: the step, the error kind, the
 * number of transactions sent and the address of each. Every step change the hook renders
 * must be in INV-21's table.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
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
} from '../../__tests__/fixtures/admin-transfer';
import {
  CONTRACT_ADDRESS,
  createQueryClient,
  createWrapper,
  ISSUED_ASSET_CAPABILITIES,
  selectedContractState,
} from '../../__tests__/fixtures/admin-views';
import { _resetPollStatesForTesting, POST_MUTATION_POLL_WINDOW_MS } from '../mutationPolling';
import { queryKeys } from '../queryKeys';
import { useAdminTransferDialog, type TransferAdminFormData } from '../useAdminTransferDialog';
import { useContractAdminInfo } from '../useContractData';

// =============================================================================
// Mocks (edges only)
// =============================================================================

const h = vi.hoisted(() => ({
  selected: null as unknown,
  wallet: { address: undefined as string | undefined, isConnected: false },
  analytics: { trackAdminTransferInitiated: () => undefined },
}));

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
// Events
// =============================================================================

const ADDRESSES = [ADMIN_WALLET, NEW_ADMIN, BYSTANDER] as const;
type Address = (typeof ADDRESSES)[number];

type Event =
  | { type: 'submit'; address: Address }
  /** A submit whose acknowledgment is missing, for another address, or re-cased. */
  | { type: 'submit-unacknowledged'; address: Address; acknowledged: string }
  | { type: 'reject' }
  | { type: 'fail' }
  | { type: 'resolve' }
  | { type: 'admin-becomes'; address: Address }
  | { type: 'deadline' }
  | { type: 'back' }
  | { type: 'retry' }
  | { type: 'reset' };

const address = fc.constantFrom<Address>(...ADDRESSES);

const event: fc.Arbitrary<Event> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ type: fc.constant('submit' as const), address }) },
  {
    weight: 2,
    arbitrary: fc
      .record({ address, wrong: fc.constantFrom('', 'other', 'lower-case', 'spaced') })
      .map(({ address: target, wrong }): Event => {
        const other = ADDRESSES.find((a) => a !== target) ?? BYSTANDER;
        const acknowledged = {
          '': '',
          other,
          'lower-case': target.toLowerCase(),
          spaced: `${target} `,
        }[wrong];
        return { type: 'submit-unacknowledged', address: target, acknowledged: acknowledged ?? '' };
      }),
  },
  { weight: 2, arbitrary: fc.constant<Event>({ type: 'reject' }) },
  { weight: 2, arbitrary: fc.constant<Event>({ type: 'fail' }) },
  { weight: 4, arbitrary: fc.constant<Event>({ type: 'resolve' }) },
  { weight: 3, arbitrary: fc.record({ type: fc.constant('admin-becomes' as const), address }) },
  { weight: 2, arbitrary: fc.constant<Event>({ type: 'deadline' }) },
  { weight: 2, arbitrary: fc.constant<Event>({ type: 'back' }) },
  { weight: 2, arbitrary: fc.constant<Event>({ type: 'retry' }) },
  { weight: 1, arbitrary: fc.constant<Event>({ type: 'reset' }) }
);

// =============================================================================
// Model: the invariants, as a state machine
// =============================================================================

type Step = 'form' | 'pending' | 'confirming' | 'success' | 'error' | 'cancelled';

interface Model {
  step: Step;
  errorKind: 'failed' | 'unconfirmed' | null;
  /** The contract's admin, as the chain and the page show it. */
  admin: Address;
  submitted: Address | null;
  /** The admin when the submission was accepted. */
  previous: Address | null;
  /** Addresses of the transactions sent, in order. */
  sent: Address[];
}

/** INV-11 for the model: only the admin being the submitted address is success. */
function readBack(model: Model, deadlineReached: boolean): void {
  if (model.step !== 'confirming') return;
  if (model.admin === model.submitted) {
    model.step = 'success';
  } else if (deadlineReached || model.admin !== model.previous) {
    model.step = 'error';
    model.errorKind = 'unconfirmed';
  }
}

function applyToModel(model: Model, e: Event): void {
  switch (e.type) {
    case 'submit':
      // INV-17, INV-19: accepted only from the form, for an address that is not the admin
      if (model.step === 'form' && e.address !== model.admin) {
        model.step = 'pending';
        model.submitted = e.address;
        model.previous = model.admin;
        model.sent.push(e.address);
      }
      return;
    case 'submit-unacknowledged':
      return;
    case 'reject':
      if (model.step === 'pending') model.step = 'cancelled';
      return;
    case 'fail':
      if (model.step === 'pending') {
        model.step = 'error';
        model.errorKind = 'failed';
      }
      return;
    case 'resolve':
      if (model.step === 'pending') {
        model.step = 'confirming';
        readBack(model, false);
      }
      return;
    case 'admin-becomes':
      model.admin = e.address;
      readBack(model, false);
      return;
    case 'deadline':
      readBack(model, true);
      return;
    case 'back':
    case 'retry':
      // INV-20: back to the form from cancelled or failed only, and nothing is sent
      if (model.step === 'cancelled' || (model.step === 'error' && model.errorKind === 'failed')) {
        model.step = 'form';
        model.errorKind = null;
      }
      return;
    case 'reset':
      model.step = 'form';
      model.errorKind = null;
      model.submitted = null;
      model.previous = null;
      return;
  }
}

/** INV-21's table. `→ form` is also allowed from any step when the event is a reset. */
const ALLOWED = new Set([
  'form→pending',
  'pending→cancelled',
  'pending→error',
  'pending→confirming',
  'confirming→success',
  'confirming→error',
  'cancelled→form',
  'error→form',
]);

// =============================================================================
// Real system
// =============================================================================

async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function runSequence(events: Event[]): Promise<void> {
  const chain = { admin: ADMIN_WALLET as Address };
  const prompts: Deferred<OperationResult>[] = [];
  const mock = createTransferService({ capabilities: ISSUED_ASSET_CAPABILITIES });
  mock.getAdminInfo.mockImplementation(
    async (): Promise<AdminInfo> => ({ admin: chain.admin, state: 'active' })
  );
  mock.transferAdminRole.mockImplementation(() => {
    const prompt = deferred<OperationResult>();
    prompts.push(prompt);
    return prompt.promise;
  });
  h.selected = selectedContractState(createTransferRuntime(mock.service));
  h.wallet = { address: ADMIN_WALLET, isConnected: true };

  const queryClient = createQueryClient();
  const rendered: Array<{ step: Step; errorKind: string | null }> = [];
  const view = renderHook(
    () => {
      const selected = h.selected as UseSelectedContractReturn;
      const info = useContractAdminInfo(selected.runtime, CONTRACT_ADDRESS);
      const dialog = useAdminTransferDialog({
        currentAdmin: info.adminInfo?.admin ?? '',
        onClose: () => undefined,
        transferMode: 'one-step',
        // Always enabled: the page would disable the action once the wallet stops being the
        // admin, which would only hide paths. The hook's own locks are what is under test.
        transferAction: { kind: 'enabled' },
      });
      rendered.push({ step: dialog.step as Step, errorKind: dialog.errorKind });
      return dialog;
    },
    { wrapper: createWrapper(queryClient) }
  );
  await settle();

  const model: Model = {
    step: 'form',
    errorKind: null,
    admin: ADMIN_WALLET,
    submitted: null,
    previous: null,
    sent: [],
  };
  const dialog = () => view.result.current;
  /** The wallet prompt of the submission in flight, if the wallet is still open. */
  const openPrompt = () => (dialog().step === 'pending' ? prompts[prompts.length - 1] : undefined);

  const applyToHook = async (e: Event): Promise<void> => {
    switch (e.type) {
      case 'submit':
      case 'submit-unacknowledged': {
        const data: TransferAdminFormData = {
          newAdminAddress: e.address,
          expirationBlock: '',
          acknowledgedAddress: e.type === 'submit' ? e.address : e.acknowledged,
        };
        await act(async () => {
          void dialog().submit(data);
          await vi.advanceTimersByTimeAsync(0);
        });
        return;
      }
      case 'reject':
        openPrompt()?.reject(new Error(USER_REJECTION_MESSAGE));
        return settle();
      case 'fail':
        openPrompt()?.reject(new Error('simulation failed'));
        return settle();
      case 'resolve':
        openPrompt()?.resolve({ id: `tx-${prompts.length}` });
        return settle();
      case 'admin-becomes':
        chain.admin = e.address;
        act(() => {
          queryClient.setQueryData<AdminInfo>(queryKeys.contractAdminInfo(CONTRACT_ADDRESS), {
            admin: e.address,
            state: 'active',
          });
        });
        return settle();
      case 'deadline':
        return settle(POST_MUTATION_POLL_WINDOW_MS);
      case 'back':
        act(() => dialog().backToForm());
        return settle();
      case 'retry':
        await act(async () => {
          await dialog().retry();
        });
        return settle();
      case 'reset': {
        // A wallet prompt left open by the reset answers late; the answer must change nothing
        const orphan = openPrompt();
        act(() => dialog().reset());
        orphan?.resolve({ id: 'late' });
        return settle();
      }
    }
  };

  for (const [index, e] of events.entries()) {
    const context = `event ${index} ${JSON.stringify(e)} after ${JSON.stringify(events.slice(0, index))}`;
    const renderedBefore = rendered.length - 1;
    applyToModel(model, e);
    await applyToHook(e);

    expect(dialog().step, context).toBe(model.step);
    expect(dialog().errorKind, context).toBe(model.step === 'error' ? model.errorKind : null);
    // INV-20: one service call per accepted submit, and none from anything else
    expect(mock.transferAdminRole.mock.calls.length, context).toBe(model.sent.length);
    // INV-17: each call carries the address acknowledged on that submit
    expect(
      mock.transferAdminRole.mock.calls.map((call) => call[1]),
      context
    ).toEqual(model.sent);
    expect(dialog().submittedAdmin, context).toBe(model.submitted);

    // INV-21: every step change rendered during this event is in the table
    for (let i = Math.max(renderedBefore, 0) + 1; i < rendered.length; i++) {
      const from = rendered[i - 1];
      const to = rendered[i];
      expect(to.errorKind !== null, context).toBe(to.step === 'error');
      if (from.step === to.step) continue;
      const pair = `${from.step}→${to.step}`;
      const allowed =
        (e.type === 'reset' && to.step === 'form') ||
        (ALLOWED.has(pair) && !(pair === 'error→form' && from.errorKind === 'unconfirmed'));
      expect(allowed, `${pair} during ${context}`).toBe(true);
    }
  }

  view.unmount();
  queryClient.clear();
  vi.clearAllTimers();
  _resetPollStatesForTesting();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
  _resetPollStatesForTesting();
});

// =============================================================================
// Tests
// =============================================================================

describe('INV-20, INV-21: the one-step step machine against its model', () => {
  it('INV-20, INV-21 (model): for generated event sequences the hook sends once per accepted submit and makes only the listed transitions', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(event, { minLength: 1, maxLength: 24 }), runSequence),
      { numRuns: 150, seed: 20261203 }
    );
  }, 60_000);

  it.each<[string, Event[], Step]>([
    [
      'reject, back, submit again, resolve, admin becomes new',
      [
        { type: 'submit', address: NEW_ADMIN },
        { type: 'reject' },
        { type: 'back' },
        { type: 'submit', address: NEW_ADMIN },
        { type: 'resolve' },
        { type: 'admin-becomes', address: NEW_ADMIN },
      ],
      'success',
    ],
    [
      'fail, retry, unacknowledged submit, deadline',
      [
        { type: 'submit', address: NEW_ADMIN },
        { type: 'fail' },
        { type: 'retry' },
        { type: 'submit-unacknowledged', address: NEW_ADMIN, acknowledged: '' },
        { type: 'deadline' },
      ],
      'form',
    ],
    [
      'resolve, deadline, back and retry do not leave unconfirmed',
      [
        { type: 'submit', address: NEW_ADMIN },
        { type: 'resolve' },
        { type: 'deadline' },
        { type: 'back' },
        { type: 'retry' },
        { type: 'submit', address: BYSTANDER },
      ],
      'error',
    ],
    [
      'the admin moves to a third address while the wallet is open',
      [
        { type: 'submit', address: NEW_ADMIN },
        { type: 'admin-becomes', address: BYSTANDER },
        { type: 'resolve' },
      ],
      'error',
    ],
    [
      'reset with the wallet open, then a new submission to another address',
      [
        { type: 'submit', address: NEW_ADMIN },
        { type: 'reset' },
        { type: 'submit', address: BYSTANDER },
        { type: 'resolve' },
        { type: 'admin-becomes', address: BYSTANDER },
      ],
      'success',
    ],
  ])('INV-20, INV-21 (model, fixed sequence): %s', async (_, events, lastStep) => {
    // The model must itself end where the invariants say, so the comparison is not vacuous
    const model: Model = {
      step: 'form',
      errorKind: null,
      admin: ADMIN_WALLET,
      submitted: null,
      previous: null,
      sent: [],
    };
    events.forEach((e) => applyToModel(model, e));
    expect(model.step).toBe(lastStep);
    await runSequence(events);
  });
});
