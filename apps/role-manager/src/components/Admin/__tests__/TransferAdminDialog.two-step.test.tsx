/**
 * SF-3 (sac-admin-transfer) INV-16: characterization of the two-step Transfer Admin dialog.
 *
 * Every test here describes the dialog as it was before SF-3 (commit bc27544) and must pass
 * unchanged on that commit and on every later one. It uses nothing SF-3 added except the test
 * fixtures. A failure means an existing two-step contract's flow changed (scenario #8, SC-006).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExpirationMetadata } from '@openzeppelin/ui-types';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';

import {
  ADMIN_WALLET,
  createTransferRuntime,
  createTransferService,
  NEW_ADMIN,
  USER_REJECTION_MESSAGE,
} from '../../../__tests__/fixtures/admin-transfer';
import {
  CONTRACT_ADDRESS,
  createQueryClient,
  createWrapper,
  selectedContractState,
  TWO_STEP_ADMIN_CAPABILITIES,
} from '../../../__tests__/fixtures/admin-views';
import { _resetPollStatesForTesting } from '../../../hooks/mutationPolling';
import { TransferAdminDialog } from '../TransferAdminDialog';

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
// The app root's BlockTimeProvider is not part of this harness
vi.mock('@/context/useBlockTime', () => ({
  useBlockTime: () => ({ formatBlocksToTime: () => null, isCalibrating: false }),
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

const CURRENT_LEDGER = 1000;
const REQUIRED: ExpirationMetadata = {
  mode: 'required',
  label: 'Expiration Ledger',
  unit: 'ledger number',
};
const CONTRACT_MANAGED: ExpirationMetadata = {
  mode: 'contract-managed',
  label: 'Accept Schedule',
  unit: 'UNIX timestamp',
  currentValue: 1_900_000_000,
};
const NONE: ExpirationMetadata = { mode: 'none' };

const TITLE = 'Initiate Admin Transfer';
const FIELD_LABEL = 'New Admin Address';
const SUBMIT = { name: 'Transfer admin role to new address' };

function setup(
  options: {
    expiration?: ExpirationMetadata;
    hasPendingAdminTransfer?: boolean;
    currentBlock?: number | 'unavailable';
  } = {}
) {
  const mock = createTransferService({
    capabilities: TWO_STEP_ADMIN_CAPABILITIES,
    expiration: options.expiration,
  });
  const currentBlock = options.currentBlock ?? CURRENT_LEDGER;
  const runtime = {
    ...createTransferRuntime(mock.service),
    query: {
      getCurrentBlock: async () => {
        if (currentBlock === 'unavailable') throw new Error('no block');
        return currentBlock;
      },
    },
  } as Partial<RoleManagerRuntime> as RoleManagerRuntime;
  h.selected = selectedContractState(runtime);

  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  const view = render(
    <TransferAdminDialog
      open
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
      currentAdmin={ADMIN_WALLET}
      hasPendingAdminTransfer={options.hasPendingAdminTransfer}
    />,
    { wrapper: createWrapper(createQueryClient()) }
  );
  return { mock, onOpenChange, onSuccess, view };
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog', { name: TITLE });
}
function field(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(FIELD_LABEL);
}
function submitButton(): HTMLElement {
  return within(dialog()).getByRole('button', SUBMIT);
}
function typeAddress(value: string): void {
  fireEvent.change(field(), { target: { value } });
}
async function expirationInput(): Promise<HTMLElement> {
  return screen.findByRole('spinbutton');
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
// Form content
// =============================================================================

describe('INV-16: the two-step form is today’s form', () => {
  it('expiration required: title, two-step wording, the expiration field with the current value', async () => {
    setup({ expiration: REQUIRED });
    const input = await expirationInput();
    expect(dialog()).toBeInTheDocument();
    expect(
      screen.getByText(
        'Initiate a two-step admin role transfer. The new admin must accept before the expiration.'
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Expiration Ledger')).toBe(input);
    expect(input).toHaveAttribute('placeholder', 'Enter ledger number');
    expect(await screen.findByText('Current Ledger: 1,000')).toBeInTheDocument();
    expect(
      screen.getByText('The transfer must be accepted before this ledger number.')
    ).toBeInTheDocument();
    expect(submitButton()).toHaveTextContent('Transfer Admin');
  });

  it.each<[string, ExpirationMetadata | undefined]>([
    ['none', NONE],
    ['absent', undefined],
  ])('expiration %s: accept wording, no expiration field, no note', async (_, expiration) => {
    const { mock } = setup({ expiration });
    if (expiration) await waitFor(() => expect(mock.getExpirationMetadata).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(
      screen.getByText(
        'Initiate an admin role transfer. The new admin must accept the transfer to complete it.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(dialog().textContent).not.toMatch(/current (block|ledger)/i);
  });

  it('expiration contract-managed: the read-only note, no expiration field', async () => {
    setup({ expiration: CONTRACT_MANAGED });
    const note = await waitFor(() => {
      const el = dialog().querySelector('.bg-blue-50 p');
      if (!el) throw new Error('no contract-managed note yet');
      return el;
    });
    expect(note.textContent?.trim().length).toBeGreaterThan(0);
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('a pending transfer: the replace note', () => {
    setup({ expiration: NONE, hasPendingAdminTransfer: true });
    expect(dialog().textContent).toMatch(
      /This will replace the existing pending transfer\. The previous pending admin will no longer be able to accept\./
    );
  });

  it('no pending transfer: no replace note', () => {
    setup({ expiration: NONE });
    expect(dialog().textContent).not.toMatch(/replace the existing pending transfer/i);
  });

  it('no warning about an immediate transfer and no acknowledgment checkbox, in any mode', async () => {
    for (const expiration of [REQUIRED, CONTRACT_MANAGED, NONE, undefined]) {
      const { view } = setup({ expiration });
      typeAddress(NEW_ADMIN);
      await waitFor(() => expect(field()).toHaveValue(NEW_ADMIN));
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(dialog().textContent).not.toMatch(/cannot be undone|immediate|cannot be cancelled/i);
      view.unmount();
    }
  });

  it('canSubmit: a valid address is enough when no expiration is required', async () => {
    setup({ expiration: NONE });
    expect(submitButton()).toBeDisabled();
    typeAddress('not-an-address');
    await screen.findByTestId('address-error');
    expect(submitButton()).toBeDisabled();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
  });

  it('canSubmit: with a required expiration, it must be greater than the current value', async () => {
    setup({ expiration: REQUIRED });
    const input = await expirationInput();
    await screen.findByText('Current Ledger: 1,000');
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(field()).toHaveValue(NEW_ADMIN));
    expect(submitButton()).toBeDisabled();

    fireEvent.change(input, { target: { value: '1000' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Must be greater than current value (1,000)'
    );
    expect(submitButton()).toBeDisabled();

    fireEvent.change(input, { target: { value: '1001' } });
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a disconnected wallet: the wallet alert, and submit disabled', async () => {
    h.wallet = { address: undefined, isConnected: false };
    setup({ expiration: NONE });
    expect(screen.getByText('Wallet Disconnected')).toBeInTheDocument();
    typeAddress(NEW_ADMIN);
    await waitFor(() => expect(field()).toHaveValue(NEW_ADMIN));
    expect(submitButton()).toBeDisabled();
  });
});

// =============================================================================
// Submission
// =============================================================================

describe('INV-16: the two-step submission is today’s submission', () => {
  async function fill(expiration?: string): Promise<void> {
    typeAddress(NEW_ADMIN);
    if (expiration !== undefined) {
      fireEvent.change(await expirationInput(), { target: { value: expiration } });
    }
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
  }

  it('no expiration required: one call with expirationBlock 0 and wallet execution', async () => {
    const { mock } = setup({ expiration: NONE });
    await fill();
    fireEvent.click(submitButton());
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(1));
    const [contract, newAdmin, expirationBlock, executionConfig] =
      mock.transferAdminRole.mock.calls[0];
    expect(contract).toBe(CONTRACT_ADDRESS);
    expect(newAdmin).toBe(NEW_ADMIN);
    expect(expirationBlock).toBe(0);
    expect(executionConfig).toEqual({ method: 'eoa', allowAny: true });
  });

  it('expiration required: the entered number is sent as a number', async () => {
    const { mock } = setup({ expiration: REQUIRED });
    await screen.findByText('Current Ledger: 1,000');
    await fill('5000');
    fireEvent.click(submitButton());
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(1));
    expect(mock.transferAdminRole.mock.calls[0][2]).toBe(5000);
  });

  it('success on the mutation resolving: "Admin Transfer Initiated!", analytics once, auto-close after 1.5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { onOpenChange, onSuccess } = setup({ expiration: NONE });
    await fill();
    fireEvent.click(submitButton());

    expect(await screen.findByText('Admin Transfer Initiated!')).toBeInTheDocument();
    expect(
      screen.getByText('The new admin must accept the transfer to complete it.')
    ).toBeInTheDocument();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(h.trackAdminTransferInitiated).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/confirming the new admin/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();

    expect(onOpenChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1400);
    expect(onOpenChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('success with a required expiration names the expiration', async () => {
    setup({ expiration: REQUIRED });
    await screen.findByText('Current Ledger: 1,000');
    await fill('5000');
    fireEvent.click(submitButton());
    expect(
      await screen.findByText('The new admin must accept the transfer before expiration.')
    ).toBeInTheDocument();
  });

  it('self-transfer: the error step with "Cannot transfer to yourself" and Try Again; nothing sent', async () => {
    const { mock } = setup({ expiration: NONE });
    typeAddress(ADMIN_WALLET);
    await waitFor(() => expect(submitButton()).not.toBeDisabled());
    fireEvent.click(submitButton());
    expect(await screen.findByText('Transfer Failed')).toBeInTheDocument();
    expect(screen.getByText('Cannot transfer to yourself')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry the transaction' })).toBeInTheDocument();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });

  it('a failed transaction: the error step; Try Again re-submits the stored data', async () => {
    const { mock } = setup({ expiration: NONE });
    mock.transferAdminRole.mockRejectedValueOnce(new Error('boom'));
    await fill();
    fireEvent.click(submitButton());
    expect(await screen.findByText('Transfer Failed')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    expect(mock.transferAdminRole).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Retry the transaction' }));
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(2));
    expect(mock.transferAdminRole.mock.calls[1].slice(0, 3)).toEqual([
      CONTRACT_ADDRESS,
      NEW_ADMIN,
      0,
    ]);
    expect(await screen.findByText('Admin Transfer Initiated!')).toBeInTheDocument();
  });

  it('a rejected signature: the cancelled step; Try Again re-submits the stored data', async () => {
    const { mock } = setup({ expiration: NONE });
    mock.transferAdminRole.mockRejectedValueOnce(new Error(USER_REJECTION_MESSAGE));
    await fill();
    fireEvent.click(submitButton());
    expect(await screen.findByText('Transaction Cancelled')).toBeInTheDocument();
    expect(
      screen.getByText('The transaction was cancelled. You can try again or close the dialog.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Return to form and try again' }));
    await waitFor(() => expect(mock.transferAdminRole).toHaveBeenCalledTimes(2));
    expect(mock.transferAdminRole.mock.calls[1][1]).toBe(NEW_ADMIN);
  });

  it('pending: the two-step wallet prompt, and closing asks first', async () => {
    const { mock, onOpenChange } = setup({ expiration: NONE });
    mock.transferAdminRole.mockImplementationOnce(() => new Promise(() => undefined));
    await fill();
    fireEvent.click(submitButton());
    expect(await screen.findByText('Transferring Admin Role...')).toBeInTheDocument();
    expect(screen.getByText('Please confirm the transaction in your wallet')).toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Transaction In Progress')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
