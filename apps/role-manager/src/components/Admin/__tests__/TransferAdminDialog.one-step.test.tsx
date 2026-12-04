/**
 * The Transfer Admin dialog in one-step mode, rendered with its real
 * hook and the real mutation over a mocked access-control service.
 * Covers: form content, address in full, one screen per step, the tick
 * belongs to the address in the field, text only, nothing is sent
 * without the tick or while the action is not enabled, Back and Try Again need a new
 * tick, guarded close, full reset, success stays, roles, names, states.
 */
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExpirationMetadata } from '@openzeppelin/ui-types';

import {
  ADMIN_WALLET,
  BYSTANDER,
  createTransferRuntime,
  createTransferService,
  deferred,
  HEX_NEW_ADMIN,
  NEW_ADMIN,
  USER_REJECTION_MESSAGE,
  type TransferService,
} from '../../../__tests__/fixtures/admin-transfer';
import {
  CONTRACT_ADDRESS,
  createQueryClient,
  createWrapper,
  ISSUED_ASSET_CAPABILITIES,
  selectedContractState,
} from '../../../__tests__/fixtures/admin-views';
import {
  ADMIN_SELF_TRANSFER_ERROR,
  ADMIN_TRANSFER_BLOCK_MESSAGES,
  ADMIN_TRANSFER_CANCELLED_MESSAGE,
  ADMIN_TRANSFER_CONFIRMING_DESCRIPTION,
  ADMIN_TRANSFER_CONFIRMING_TITLE,
  ADMIN_TRANSFER_PENDING_DESCRIPTION,
  ADMIN_TRANSFER_PENDING_TITLE,
  ADMIN_TRANSFER_SUCCESS_TITLE,
  ADMIN_TRANSFER_TRANSACTION_LABEL,
  ADMIN_TRANSFER_UNCONFIRMED_MESSAGE,
  ADMIN_TRANSFER_UNCONFIRMED_TITLE,
  IMMEDIATE_ADMIN_TRANSFER_DESCRIPTION,
  IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE,
  IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL,
  immediateAdminTransferWarning,
} from '../../../constants/admin-transfer';
import { _resetPollStatesForTesting } from '../../../hooks/mutationPolling';
import type { AdminTransferAction, AdminTransferBlockReason } from '../../../utils/admin-transfer';
import { TransferAdminDialog, type TransferAdminDialogProps } from '../TransferAdminDialog';

// =============================================================================
// Mocks (edges only)
// =============================================================================

const h = vi.hoisted(() => ({
  selected: null as unknown,
  wallet: { address: undefined as string | undefined, isConnected: false },
  trackAdminTransferInitiated: vi.fn(),
}));

vi.mock('@/hooks/useSelectedContract', () => ({ useSelectedContract: () => h.selected }));
vi.mock('@openzeppelin/ui-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openzeppelin/ui-react')>()),
  useDerivedAccountStatus: () => h.wallet,
}));
vi.mock('@/hooks/useRoleManagerAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/useRoleManagerAnalytics')>()),
  useRoleManagerAnalytics: () => ({ trackAdminTransferInitiated: h.trackAdminTransferInitiated }),
}));
vi.mock('@/components/Shared/AddressFieldWithResolvedPreview', async () => ({
  AddressFieldWithResolvedPreview: (await import('../../../__tests__/fixtures/admin-transfer'))
    .AddressFieldStub,
}));
vi.mock('@/components/Shared/DynamicFormFieldWithResolvedPreview', () => ({
  DynamicFormFieldWithResolvedPreview: () => null,
}));
vi.mock('@/components/Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

// =============================================================================
// Harness
// =============================================================================

const ENABLED: AdminTransferAction = { kind: 'enabled' };
const ADMIN_NAME = 'Asset Admin';
const FIELD_LABEL = 'New Admin Address';

function blockedAction(reason: AdminTransferBlockReason): AdminTransferAction {
  return { kind: 'disabled', reason, message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason] };
}

interface SetupOptions {
  props?: Partial<TransferAdminDialogProps>;
  expiration?: ExpirationMetadata;
  txUrl?: (id: string) => string | null;
  acceptAnyAddress?: boolean;
}

function setup(options: SetupOptions = {}) {
  const mock: TransferService = createTransferService({
    capabilities: ISSUED_ASSET_CAPABILITIES,
    expiration: options.expiration,
  });
  const runtime = createTransferRuntime(mock.service, undefined, { txUrl: options.txUrl });
  h.selected = selectedContractState(
    options.acceptAnyAddress
      ? { ...runtime, addressing: { ...runtime.addressing, isValidAddress: () => true } }
      : runtime
  );

  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  const base: TransferAdminDialogProps = {
    open: true,
    onOpenChange,
    onSuccess,
    currentAdmin: ADMIN_WALLET,
    transferMode: 'one-step',
    transferAction: ENABLED,
    adminName: ADMIN_NAME,
    ...options.props,
  };
  let current = base;
  const view = render(<TransferAdminDialog {...base} />, {
    wrapper: createWrapper(createQueryClient()),
  });
  const update = (next: Partial<TransferAdminDialogProps>) => {
    current = { ...current, ...next };
    view.rerender(<TransferAdminDialog {...current} />);
  };
  return { mock, onOpenChange, onSuccess, update, view };
}

function mainDialog(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Transfer Admin' });
}
function field(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(FIELD_LABEL);
}
function checkbox(): HTMLElement {
  return screen.getByRole('checkbox', { name: IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL });
}
function submitButton(): HTMLElement {
  return within(mainDialog()).getByRole('button', { name: 'Transfer Admin' });
}
function form(): HTMLFormElement {
  const el = field().closest('form');
  if (!el) throw new Error('no form');
  return el;
}
function typeAddress(value: string): void {
  fireEvent.change(field(), { target: { value } });
}
/** Long enough for a refused submit to have sent something if it were going to. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/** Type a valid address and tick, leaving the form ready to submit. */
async function fillAndTick(address = NEW_ADMIN): Promise<void> {
  typeAddress(address);
  await waitFor(() => expect(checkbox()).not.toBeDisabled());
  fireEvent.click(checkbox());
  await waitFor(() => expect(submitButton()).not.toBeDisabled());
}

function submitForm(): void {
  fireEvent.click(submitButton());
}

beforeEach(() => {
  h.wallet = { address: ADMIN_WALLET, isConnected: true };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  _resetPollStatesForTesting();
});

// =============================================================================
// =============================================================================

describe('the one-step form says what the transfer is and asks for nothing that does not apply', () => {
  const metadataCases: Array<[string, ExpirationMetadata | undefined]> = [
    ['absent', undefined],
    ['none', { mode: 'none' }],
    ['required', { mode: 'required', label: 'Expiration Ledger', unit: 'ledger number' }],
    [
      'contract-managed',
      { mode: 'contract-managed', label: 'Accept Schedule', unit: 'UNIX timestamp' },
    ],
  ];

  for (const [name, expiration] of metadataCases) {
    for (const hasPendingAdminTransfer of [false, true]) {
      it(`expiration ${name}, pending transfer ${hasPendingAdminTransfer}`, async () => {
        const { mock } = setup({ expiration, props: { hasPendingAdminTransfer } });
        // Present on the first render, before any address is typed and before any read settles
        const dialog = mainDialog();
        expect(within(dialog).getByText(IMMEDIATE_ADMIN_TRANSFER_DESCRIPTION)).toBeInTheDocument();
        expect(field()).toHaveValue('');
        expect(
          within(dialog).getByText(IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE)
        ).toBeInTheDocument();
        expect(
          within(dialog).getByText(immediateAdminTransferWarning(ADMIN_NAME))
        ).toBeInTheDocument();
        expect(checkbox()).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: /cancel/i })).toBeInTheDocument();
        expect(within(dialog).getAllByRole('button', { name: /transfer/i })).toHaveLength(1);
        expect(submitButton()).toHaveAttribute('type', 'submit');
        expect(submitButton().className).toMatch(/destructive/);

        // Let the expiration metadata read (if any) settle, then check nothing appeared
        if (expiration) {
          await waitFor(() => expect(mock.getExpirationMetadata).toHaveBeenCalled());
          await settle();
        }
        const text = dialog.textContent ?? '';
        expect(text).not.toMatch(/initiate/i);
        expect(text).not.toMatch(/must accept|accept the transfer/i);
        expect(text).not.toMatch(/expir/i);
        expect(text).not.toMatch(/replace the existing pending transfer/i);
        expect(text).not.toMatch(/current (block|ledger)|accept schedule/i);
        expect(within(dialog).queryByRole('spinbutton')).toBeNull();
        expect(within(dialog).getAllByRole('textbox')).toHaveLength(1);
      });
    }
  }

  it('the warning names the adapter’s admin name, and the app’s fallback when it is omitted', () => {
    const first = setup({ props: { adminName: 'Vault Keeper' } });
    expect(screen.getByText(immediateAdminTransferWarning('Vault Keeper'))).toBeInTheDocument();
    first.view.unmount();
    setup({ props: { adminName: undefined } });
    expect(screen.getByText(/becomes the Contract Admin as soon as/)).toBeInTheDocument();
  });
});

// =============================================================================
// =============================================================================

describe('the address to acknowledge is the field’s address, shown in full', () => {
  it.each([
    ['56 characters', NEW_ADMIN],
    ['42 characters, mixed case', '0xAbCdEf0123456789aBcDeF0123456789AbCdEf99'],
  ])('%s: the block shows the field value character for character', async (_, address) => {
    setup();
    typeAddress(address);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());
    const shown = screen.getByText(address);
    expect(shown.tagName).toBe('P');
    expect(shown.textContent).toBe(address);
    expect(shown.className).not.toMatch(/truncate/);
    expect(screen.getByText('New admin')).toBeInTheDocument();
  });

  it.each([
    ['empty', '', false],
    ['whitespace', '   ', false],
    ['invalid for the adapter', 'not-an-address', false],
    ['the current admin', ADMIN_WALLET, false],
    ['the current admin in another case', ADMIN_WALLET.toLowerCase(), true],
  ])(
    '%s: no address block, checkbox disabled and unticked, submit disabled',
    async (_, value, acceptAnyAddress) => {
      const { mock } = setup({ acceptAnyAddress });
      typeAddress(NEW_ADMIN);
      await waitFor(() => expect(checkbox()).not.toBeDisabled());
      typeAddress(value);
      await waitFor(() => expect(checkbox()).toBeDisabled());
      expect(checkbox()).not.toBeChecked();
      expect(screen.queryByText('New admin')).toBeNull();
      expect(submitButton()).toBeDisabled();
      fireEvent.submit(form());
      await settle();
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
    }
  );

  it('the current admin’s address gets an inline alert, not an error step', async () => {
    setup();
    typeAddress(ADMIN_WALLET);
    const alert = await screen.findByText(ADMIN_SELF_TRANSFER_ERROR);
    expect(alert).toHaveAttribute('role', 'alert');
    expect(field()).toBeInTheDocument();
    expect(screen.queryByText('Transfer Failed')).toBeNull();
  });
});

// =============================================================================
// =============================================================================

describe('the acknowledgment exists only for the address in the field', () => {
  it('tick, change one character, restore: off, then on again only for the exact string', async () => {
    setup();
    await fillAndTick(NEW_ADMIN);
    expect(checkbox()).toBeChecked();

    const edited = `${NEW_ADMIN.slice(0, -1)}A`;
    typeAddress(edited);
    await waitFor(() => expect(checkbox()).not.toBeChecked());
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(edited)).toBeInTheDocument();

    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).toBeChecked());
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
  });

  it('pasting another valid address over a ticked one unticks it', async () => {
    setup();
    await fillAndTick(NEW_ADMIN);
    typeAddress(BYSTANDER);
    await waitFor(() => expect(screen.getByText(BYSTANDER)).toBeInTheDocument());
    expect(checkbox()).not.toBeChecked();
    expect(submitButton()).toBeDisabled();
  });

  it('a difference in case only is another string: the tick is off', async () => {
    setup({ acceptAnyAddress: true });
    await fillAndTick(HEX_NEW_ADMIN.replace('0x', '0xAB'));
    typeAddress(HEX_NEW_ADMIN.replace('0x', '0xab'));
    await waitFor(() => expect(checkbox()).not.toBeChecked());
    expect(submitButton()).toBeDisabled();
  });

  it('unticking disables submit; the address stays', async () => {
    setup();
    await fillAndTick();
    fireEvent.click(checkbox());
    await waitFor(() => expect(checkbox()).not.toBeChecked());
    expect(submitButton()).toBeDisabled();
    expect(field()).toHaveValue(NEW_ADMIN);
  });

  it('when the current admin becomes the address in the field, the tick is off', async () => {
    const { update } = setup();
    await fillAndTick(NEW_ADMIN);
    update({ currentAdmin: NEW_ADMIN });
    await waitFor(() => expect(checkbox()).toBeDisabled());
    expect(checkbox()).not.toBeChecked();
    expect(submitButton()).toBeDisabled();
    expect(screen.getByText(ADMIN_SELF_TRANSFER_ERROR)).toBeInTheDocument();
  });

  it('reopening the dialog shows an empty, unticked form', async () => {
    const { update } = setup();
    await fillAndTick();
    update({ open: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    update({ open: true });
    await waitFor(() => expect(field()).toHaveValue(''));
    expect(checkbox()).toBeDisabled();
    expect(checkbox()).not.toBeChecked();
    expect(submitButton()).toBeDisabled();
  });

  it('property: over any sequence of edits and ticks, the tick is on exactly when the last tick was made on the current valid, non-self address', async () => {
    const POOL = [NEW_ADMIN, BYSTANDER, ADMIN_WALLET, 'not-an-address', ''];
    const opArb = fc.oneof(
      fc.record({ kind: fc.constant('type' as const), value: fc.constantFrom(...POOL) }),
      fc.record({ kind: fc.constant('tick' as const), value: fc.constant('') }),
      fc.record({ kind: fc.constant('untick' as const), value: fc.constant('') })
    );

    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 10 }), async (ops) => {
        cleanup();
        setup();
        let fieldValue = '';
        let acknowledgedFor = '';
        const reviewable = () => fieldValue === NEW_ADMIN || fieldValue === BYSTANDER;

        for (const op of ops) {
          if (op.kind === 'type') {
            typeAddress(op.value);
            fieldValue = op.value;
          } else {
            // Wait for the form to settle so the click lands on the checkbox's current state
            await waitFor(() =>
              reviewable()
                ? expect(checkbox()).not.toBeDisabled()
                : expect(checkbox()).toBeDisabled()
            );
            const isOn = checkbox().getAttribute('aria-checked') === 'true';
            const wantOn = op.kind === 'tick';
            if (!reviewable()) {
              // A disabled checkbox: the click must change nothing
              fireEvent.click(checkbox());
            } else if (isOn !== wantOn) {
              fireEvent.click(checkbox());
              acknowledgedFor = wantOn ? fieldValue : '';
            }
          }

          const expectedOn = reviewable() && acknowledgedFor === fieldValue;
          await waitFor(() => {
            expect(checkbox().getAttribute('aria-checked')).toBe(String(expectedOn));
            if (expectedOn) expect(submitButton()).not.toBeDisabled();
            else expect(submitButton()).toBeDisabled();
          });
        }
      }),
      { numRuns: 25, seed: 20261203 }
    );
  }, 60_000);
});

// =============================================================================
// =============================================================================

describe('nothing is sent without an acknowledgment of the exact address', () => {
  it('tick and submit sends one call, for the string that was ticked', async () => {
    const { mock } = setup();
    await fillAndTick(NEW_ADMIN);
    submitForm();
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(1));
    const [contract, newAdmin, expiration, executionConfig] = mock.transferAdminRole.mock.calls[0];
    expect(contract).toBe(CONTRACT_ADDRESS);
    expect(newAdmin).toBe(NEW_ADMIN);
    expect(expiration).toBeUndefined();
    expect(executionConfig).toEqual({ method: 'eoa', allowAny: true });
  });

  it('a valid address with no tick: Enter in the field and a click on the disabled button send nothing', async () => {
    const { mock } = setup();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());
    expect(submitButton()).toBeDisabled();

    fireEvent.keyDown(field(), { key: 'Enter', code: 'Enter' });
    fireEvent.submit(form());
    fireEvent.click(submitButton());
    await settle();

    expect(mock.transferAdminRole).not.toHaveBeenCalled();
    expect(field()).toBeInTheDocument();
    expect(screen.queryByText(ADMIN_TRANSFER_PENDING_TITLE)).toBeNull();
    expect(screen.queryByText('Transfer Failed')).toBeNull();
    expect(h.trackAdminTransferInitiated).not.toHaveBeenCalled();
  });

  it('tick for one address, edit it, submit the form: nothing is sent for the edited address', async () => {
    const { mock } = setup();
    await fillAndTick(NEW_ADMIN);
    typeAddress(BYSTANDER);
    // The form is submitted in the same tick as the edit, before any re-render can disable it
    fireEvent.submit(form());
    await settle();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
    expect(field()).toHaveValue(BYSTANDER);
  });

  it('untick, then submit the form: nothing is sent', async () => {
    const { mock } = setup();
    await fillAndTick();
    fireEvent.click(checkbox());
    fireEvent.submit(form());
    await settle();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it('an address the adapter rejects is never sent, even with the form submitted directly', async () => {
    const { mock } = setup();
    typeAddress('not-an-address');
    await screen.findByTestId('address-error');
    fireEvent.submit(form());
    await settle();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });
});

describe('nothing is sent while the action is not enabled', () => {
  const REASONS: AdminTransferBlockReason[] = [
    'not-admin',
    'no-wallet',
    'admin-is-contract',
    'checking',
    'check-failed',
    'unsupported',
  ];

  it.each(REASONS)(
    'the action turns disabled / %s after the tick: the alert shows, submit is disabled, nothing is sent',
    async (reason) => {
      const { mock, update } = setup();
      await fillAndTick();
      update({ transferAction: blockedAction(reason) });

      await waitFor(() => expect(submitButton()).toBeDisabled());
      expect(
        within(mainDialog()).getByText(ADMIN_TRANSFER_BLOCK_MESSAGES[reason])
      ).toBeInTheDocument();
      // The tick is still on: the action is the lock here, not the acknowledgment
      expect(checkbox()).toBeChecked();

      fireEvent.click(submitButton());
      fireEvent.submit(form());
      await settle();
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
    }
  );

  it.each<[string, AdminTransferAction | undefined]>([
    ['hidden', { kind: 'hidden' }],
    ['legacy', { kind: 'legacy' }],
    ['undefined', undefined],
  ])('action %s: submit is disabled and a submitted form sends nothing', async (_, action) => {
    const { mock } = setup({ props: { transferAction: action } });
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());
    fireEvent.click(checkbox());
    await waitFor(() => expect(checkbox()).toBeChecked());
    expect(submitButton()).toBeDisabled();
    fireEvent.submit(form());
    await settle();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it('re-enabled after being disabled: the same tick can be submitted', async () => {
    const { mock, update } = setup();
    await fillAndTick();
    update({ transferAction: blockedAction('not-admin') });
    await waitFor(() => expect(submitButton()).toBeDisabled());
    update({ transferAction: ENABLED });
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
    submitForm();
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(1));
  });

  it('a disconnected wallet shows the wallet alert and disables submit', async () => {
    h.wallet = { address: undefined, isConnected: false };
    setup({ props: { transferAction: blockedAction('no-wallet') } });
    expect(screen.getByText('Wallet Disconnected')).toBeInTheDocument();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());
    fireEvent.click(checkbox());
    expect(submitButton()).toBeDisabled();
  });
});

// =============================================================================
// =============================================================================

const SCREEN_TITLES = [
  ADMIN_TRANSFER_PENDING_TITLE,
  ADMIN_TRANSFER_CONFIRMING_TITLE,
  ADMIN_TRANSFER_SUCCESS_TITLE,
  'Transfer Failed',
  'Network Error',
  ADMIN_TRANSFER_UNCONFIRMED_TITLE,
  'Transaction Cancelled',
];

function expectOnlyScreen(title: string): void {
  for (const other of SCREEN_TITLES) {
    if (other === title) expect(screen.getByText(other)).toBeInTheDocument();
    else expect(screen.queryByText(other)).toBeNull();
  }
  expect(screen.queryByLabelText(FIELD_LABEL)).toBeNull();
}

describe('after submission, each step shows one screen that says only what is known', () => {
  it('pending: the wallet prompt, and nothing about a transfer having happened', async () => {
    const { mock } = setup();
    const wallet = deferred<{ id: string }>();
    mock.transferAdminRole.mockImplementationOnce(() => wallet.promise);
    await fillAndTick();
    submitForm();

    await screen.findByText(ADMIN_TRANSFER_PENDING_TITLE);
    expectOnlyScreen(ADMIN_TRANSFER_PENDING_TITLE);
    expect(screen.getByText(ADMIN_TRANSFER_PENDING_DESCRIPTION)).toBeInTheDocument();
    wallet.resolve({ id: 'tx-1' });
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
  });

  it('confirming: says submitted, shows the submitted address in full, does not say transferred', async () => {
    const { onSuccess } = setup();
    await fillAndTick();
    submitForm();

    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    expectOnlyScreen(ADMIN_TRANSFER_CONFIRMING_TITLE);
    expect(screen.getByText(ADMIN_TRANSFER_CONFIRMING_DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByText(NEW_ADMIN).textContent).toBe(NEW_ADMIN);
    expect(mainDialog().textContent).not.toMatch(/transferred/i);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('success: only once the admin is the submitted address; names the admin, the address, and Done', async () => {
    const { update, onSuccess } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);

    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);
    expectOnlyScreen(ADMIN_TRANSFER_SUCCESS_TITLE);
    expect(screen.getByText(`The ${ADMIN_NAME} is now`)).toBeInTheDocument();
    expect(screen.getByText(NEW_ADMIN).textContent).toBe(NEW_ADMIN);
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it('success: the transaction id as text when the runtime has no explorer URL', async () => {
    const { update } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);

    expect(screen.getByText(ADMIN_TRANSFER_TRANSACTION_LABEL)).toBeInTheDocument();
    expect(screen.getByText('tx-1')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('success with an explorer: the id is a link built by the runtime, opened safely', async () => {
    const txHash = '6e67ba1d9645bf7c3dd75c20652dd4ed568a9b7c565067fd37542c92204ea9dc';
    const { mock, update } = setup({ txUrl: (id) => `https://explorer.example/tx/${id}` });
    mock.transferAdminRole.mockResolvedValueOnce({ id: txHash });
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);

    const link = screen.getByRole('link', { name: txHash });
    expect(link).toHaveAttribute('href', `https://explorer.example/tx/${txHash}`);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('success without a transaction id: no id block, and no "null" or "undefined" on screen', async () => {
    const { mock, update } = setup({ txUrl: (id) => `https://explorer.example/tx/${id}` });
    mock.transferAdminRole.mockResolvedValueOnce({});
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);

    expect(screen.queryByText(ADMIN_TRANSFER_TRANSACTION_LABEL)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(mainDialog().textContent).not.toMatch(/null|undefined/);
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it.each<[string, AdminTransferAction | undefined]>([
    ['disabled / not-admin', blockedAction('not-admin')],
    ['hidden', { kind: 'hidden' }],
    ['undefined', undefined],
  ])('success is unchanged when the action turns %s', async (_, action) => {
    const { update } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);

    update({ transferAction: action });
    expectOnlyScreen(ADMIN_TRANSFER_SUCCESS_TITLE);
    expect(screen.getByText(NEW_ADMIN)).toBeInTheDocument();
    for (const message of Object.values(ADMIN_TRANSFER_BLOCK_MESSAGES)) {
      expect(screen.queryByText(message)).toBeNull();
    }
  });

  it('failed: the adapter’s message and Try Again', async () => {
    const { mock } = setup();
    mock.transferAdminRole.mockRejectedValueOnce(new Error('simulation: host invocation failed'));
    await fillAndTick();
    submitForm();

    await screen.findByText('Transfer Failed');
    expectOnlyScreen('Transfer Failed');
    expect(screen.getByText('simulation: host invocation failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toHaveTextContent('Try Again');
    expect(mainDialog().textContent).not.toMatch(/transferred/i);
  });

  it('failed with a network error: the Network Error screen', async () => {
    const { mock } = setup();
    mock.transferAdminRole.mockRejectedValueOnce(new Error('network disconnected'));
    await fillAndTick();
    submitForm();
    await screen.findByText('Network Error');
    expectOnlyScreen('Network Error');
  });

  it('cancelled: says nothing was sent', async () => {
    const { mock } = setup();
    mock.transferAdminRole.mockRejectedValueOnce(new Error(USER_REJECTION_MESSAGE));
    await fillAndTick();
    submitForm();
    await screen.findByText('Transaction Cancelled');
    expectOnlyScreen('Transaction Cancelled');
    expect(screen.getByText(ADMIN_TRANSFER_CANCELLED_MESSAGE)).toBeInTheDocument();
  });

  it('unconfirmed: neither failed nor transferred, the transaction id, Close only', async () => {
    const { update, onSuccess } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);

    // The admin moved to a third address: this submission did not take effect
    update({ currentAdmin: BYSTANDER });
    await screen.findByText(ADMIN_TRANSFER_UNCONFIRMED_TITLE);
    expectOnlyScreen(ADMIN_TRANSFER_UNCONFIRMED_TITLE);
    expect(screen.getByText(ADMIN_TRANSFER_UNCONFIRMED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(ADMIN_TRANSFER_TRANSACTION_LABEL)).toBeInTheDocument();
    expect(screen.getByText('tx-1')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: /retry|try again|back/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveTextContent('Close');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('unconfirmed with an explorer: the id is a link built by the runtime, opened safely', async () => {
    const { update } = setup({ txUrl: (id) => `https://explorer.example/tx/${id}` });
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: BYSTANDER });
    const link = await screen.findByRole('link', { name: 'tx-1' });
    expect(link).toHaveAttribute('href', 'https://explorer.example/tx/tx-1');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('unconfirmed without a transaction id: no id block, and no "null" or "undefined" on screen', async () => {
    const { mock, update } = setup();
    mock.transferAdminRole.mockResolvedValueOnce({});
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: BYSTANDER });
    await screen.findByText(ADMIN_TRANSFER_UNCONFIRMED_TITLE);
    expect(screen.queryByText(ADMIN_TRANSFER_TRANSACTION_LABEL)).toBeNull();
    expect(mainDialog().textContent).not.toMatch(/null|undefined/);
  });
});

// =============================================================================
// =============================================================================

describe('everything from outside is rendered as text', () => {
  const MARKUP = '<img src=x onerror=alert(1)>';

  it('a markup-looking admin name, address and error message stay literal', async () => {
    const { mock } = setup({ props: { adminName: MARKUP }, acceptAnyAddress: true });
    mock.transferAdminRole.mockRejectedValueOnce(new Error(`${MARKUP} boom`));
    expect(screen.getByText(immediateAdminTransferWarning(MARKUP))).toBeInTheDocument();

    const address = `${MARKUP}<b>new</b>`;
    await fillAndTick(address);
    expect(screen.getByText(address).textContent).toBe(address);
    submitForm();
    await screen.findByText(`${MARKUP} boom`);

    expect(document.body.querySelector('img')).toBeNull();
    expect(document.body.querySelector('b')).toBeNull();
    expect(document.body.querySelector('[onerror]')).toBeNull();
    expect(mock.transferAdminRole.mock.calls[0][1]).toBe(address);
  });

  it('a markup-looking submitted address and transaction id stay literal on the result screens', async () => {
    const { mock, update } = setup({ acceptAnyAddress: true });
    mock.transferAdminRole.mockResolvedValueOnce({ id: `${MARKUP}-tx` });
    const address = `${MARKUP}-new`;
    await fillAndTick(address);
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    expect(screen.getByText(address)).toBeInTheDocument();
    update({ currentAdmin: BYSTANDER });
    await screen.findByText(`${MARKUP}-tx`);
    expect(document.body.querySelector('img')).toBeNull();
  });
});

// =============================================================================
// =============================================================================

describe('nothing re-submits without the form', () => {
  it.each([
    ['a rejected signature', new Error(USER_REJECTION_MESSAGE), 'Transaction Cancelled'],
    ['a failed transaction', new Error('boom'), 'Transfer Failed'],
  ])(
    'after %s, Try Again returns to the form with the address kept and the tick cleared',
    async (_, error, title) => {
      const { mock } = setup();
      mock.transferAdminRole.mockRejectedValueOnce(error);
      await fillAndTick(NEW_ADMIN);
      submitForm();
      await screen.findByText(title);
      expect(mock.transferAdminRole).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));

      await waitFor(() => expect(field()).toHaveValue(NEW_ADMIN));
      expect(checkbox()).not.toBeChecked();
      expect(checkbox()).not.toBeDisabled();
      expect(submitButton()).toBeDisabled();
      expect(screen.queryByText(title)).toBeNull();
      await settle();
      // The wallet was not opened again
      expect(mock.transferAdminRole).toHaveBeenCalledTimes(1);

      // A new tick and a new click send the second transaction
      fireEvent.click(checkbox());
      await waitFor(() => expect(submitButton()).not.toBeDisabled());
      submitForm();
      await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(2));
      expect(mock.transferAdminRole.mock.calls[1][1]).toBe(NEW_ADMIN);
    }
  );

  it('Close and Done never send', async () => {
    const { mock, update, onOpenChange } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await settle();
    expect(mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// =============================================================================

describe('closing is guarded while a transaction is out, and closing resets everything', () => {
  async function reachPending() {
    const ctx = setup();
    const wallet = deferred<{ id: string }>();
    ctx.mock.transferAdminRole.mockImplementationOnce(() => wallet.promise);
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_PENDING_TITLE);
    return { ...ctx, wallet };
  }

  async function reachConfirming() {
    const ctx = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    return ctx;
  }

  function closeButton(): HTMLElement {
    return within(mainDialog()).getByRole('button', { name: 'Close' });
  }

  /** A primary-button press outside the dialog: Radix dismisses on the click that follows. */
  function clickOutside(): void {
    fireEvent.pointerDown(document.body, { button: 0 });
    fireEvent.mouseDown(document.body, { button: 0 });
    fireEvent.pointerUp(document.body, { button: 0 });
    fireEvent.mouseUp(document.body, { button: 0 });
    fireEvent.click(document.body, { button: 0 });
  }

  it.each([
    ['pending', reachPending, ADMIN_TRANSFER_PENDING_TITLE],
    ['confirming', reachConfirming, ADMIN_TRANSFER_CONFIRMING_TITLE],
  ])('%s: Escape does not close, and the close button asks first', async (_, reach, title) => {
    const { onOpenChange } = await reach();

    fireEvent.keyDown(mainDialog(), { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText(title)).toBeInTheDocument();

    fireEvent.click(closeButton());
    expect(await screen.findByText('Transaction In Progress')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    // Go Back keeps the dialog on its screen
    fireEvent.click(screen.getByRole('button', { name: 'Go back to transaction' }));
    await waitFor(() => expect(screen.queryByText('Transaction In Progress')).toBeNull());
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  // A click outside the dialog is a close request through `onOpenChange`, so it
  // prompts like the close button does.
  it.each([
    ['pending', reachPending, ADMIN_TRANSFER_PENDING_TITLE],
    ['confirming', reachConfirming, ADMIN_TRANSFER_CONFIRMING_TITLE],
  ])(
    '%s: a click outside the dialog asks first, and the prompt decides',
    async (_, reach, title) => {
      const { onOpenChange } = await reach();

      clickOutside();
      expect(await screen.findByText('Transaction In Progress')).toBeInTheDocument();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByText(title)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Go back to transaction' }));
      await waitFor(() => expect(screen.queryByText('Transaction In Progress')).toBeNull());
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(onOpenChange).not.toHaveBeenCalled();

      clickOutside();
      fireEvent.click(await screen.findByRole('button', { name: 'Close dialog anyway' }));
      expect(onOpenChange).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    }
  );

  it('confirming the close resets everything: a reopened dialog is an empty, unticked form', async () => {
    const { onOpenChange, update, mock } = await reachConfirming();
    fireEvent.click(closeButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Close dialog anyway' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    update({ open: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    update({ open: true });

    await waitFor(() => expect(field()).toHaveValue(''));
    expect(checkbox()).not.toBeChecked();
    expect(checkbox()).toBeDisabled();
    for (const title of SCREEN_TITLES) expect(screen.queryByText(title)).toBeNull();
    expect(screen.queryByText(NEW_ADMIN)).toBeNull();
    expect(mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });

  it('a late wallet result after a confirmed close does not touch the reopened form', async () => {
    const { update, wallet, onSuccess } = await reachPending();
    fireEvent.click(closeButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Close dialog anyway' }));
    update({ open: false });
    update({ open: true });
    await waitFor(() => expect(field()).toHaveValue(''));

    wallet.resolve({ id: 'tx-late' });
    await settle();
    update({ currentAdmin: NEW_ADMIN });
    await settle();

    expect(field()).toBeInTheDocument();
    for (const title of SCREEN_TITLES) expect(screen.queryByText(title)).toBeNull();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('the success screen stays until the user closes it: no timer closes it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { update, onOpenChange } = setup();
    await fillAndTick();
    submitForm();
    await screen.findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    update({ currentAdmin: NEW_ADMIN });
    await screen.findByText(ADMIN_TRANSFER_SUCCESS_TITLE);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(screen.getByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('from the form, Cancel closes at once and asks nothing', async () => {
    const { onOpenChange } = setup();
    await fillAndTick();
    fireEvent.click(within(mainDialog()).getByRole('button', { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Transaction In Progress')).toBeNull();
  });
});

// =============================================================================
// =============================================================================

describe('the warning, the acknowledgment and the reason reach every user', () => {
  it('the form’s controls are native, labelled and in reading order: field, checkbox, Cancel, submit', async () => {
    setup();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());

    const focusable = Array.from(
      form().querySelectorAll<HTMLElement>('input, button, [tabindex]')
    ).filter(
      (el) => el.getAttribute('tabindex') !== '-1' && el.getAttribute('aria-hidden') !== 'true'
    );
    const cancel = within(form()).getByRole('button', { name: /cancel/i });
    const order = [field(), checkbox(), cancel, submitButton()].map((el) => focusable.indexOf(el));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(checkbox().tagName).toBe('BUTTON');
    expect(submitButton().tagName).toBe('BUTTON');
    expect(submitButton()).toHaveAccessibleName('Transfer Admin');
    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveAttribute('disabled');
  });

  it('clicking the label ticks the checkbox', async () => {
    setup();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(checkbox()).not.toBeDisabled());
    fireEvent.click(screen.getByText(IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL));
    await waitFor(() => expect(checkbox()).toBeChecked());
  });

  it('the disabled checkbox is exposed as disabled while there is no address', () => {
    setup();
    expect(checkbox()).toBeDisabled();
    expect(checkbox()).toHaveAttribute('disabled');
  });

  it('the warning is in a live region and its words carry the meaning, not its colour', () => {
    setup();
    const title = screen.getByText(IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE);
    const region = title.closest('[aria-live], [role="alert"]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toMatch(/immediate/i);
    expect(region?.textContent).toMatch(/cannot be undone/i);
    expect(region?.textContent).toMatch(/cannot be cancelled or reversed/i);
  });
});
