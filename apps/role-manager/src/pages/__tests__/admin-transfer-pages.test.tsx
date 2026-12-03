/**
 * SF-3 (sac-admin-transfer): the Roles page with its real hooks and the real Transfer Admin
 * dialog over a mocked access-control service. Only the service, the selected contract, the
 * wallet and the address field's renderer are replaced.
 * INV-3, 4, 8, 13, 15, 17, 18, 20, 22, 26, 28, 29; scenarios #1, #3, #4, #6, #7; SC-004,
 * SC-005, SC-008.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import 'fake-indexeddb/auto';

import type { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities, AdminInfo, NetworkConfig } from '@openzeppelin/ui-types';

import {
  ACCOUNT_ADMIN_INFO,
  ADMIN_WALLET,
  BYSTANDER,
  createTransferRuntime,
  createTransferService,
  HEX_ADMIN,
  HEX_NEW_ADMIN,
  NEW_ADMIN,
  USER_REJECTION_MESSAGE,
  type TransferService,
  type TransferServiceSetup,
} from '../../__tests__/fixtures/admin-transfer';
import {
  caps,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createQueryClient,
  createWrapper,
  EVM_NETWORK,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  selectedContractState,
  STELLAR_NETWORK,
  VAULT_KEEPER_CAPABILITIES,
  VAULT_KEEPER_NAME,
} from '../../__tests__/fixtures/admin-views';
import {
  ADMIN_SELF_TRANSFER_ERROR,
  ADMIN_TRANSFER_BLOCK_MESSAGES,
  ADMIN_TRANSFER_CONFIRMING_TITLE,
  ADMIN_TRANSFER_SUCCESS_TITLE,
  ADMIN_TRANSFER_UNCONFIRMED_TITLE,
  IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE,
  IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL,
  immediateAdminTransferWarning,
} from '../../constants/admin-transfer';
import { _resetPollStatesForTesting } from '../../hooks/mutationPolling';
import { queryKeys } from '../../hooks/queryKeys';
import { Roles } from '../Roles';

// =============================================================================
// Mocks (edges only; same as single-admin-pages.test.tsx, plus a working address field)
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
  networks: { networks: [], isLoading: false },
  analytics: new Proxy({} as Record<string, () => void>, { get: () => () => undefined }),
  // Only the two-step transfer forms read the block time; the count shows whether one rendered
  blockTimeReads: 0,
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
vi.mock('@/hooks/useAllNetworks', () => ({ useAllNetworks: () => h.networks }));
vi.mock('@/hooks/useRoleManagerAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useRoleManagerAnalytics')>()),
  useRoleManagerAnalytics: () => h.analytics,
}));
// App.tsx provides this through BlockTimeProvider, which polls the chain
vi.mock('@/context/useBlockTime', () => ({
  useBlockTime: () => {
    h.blockTimeReads += 1;
    return { formatBlocksToTime: () => null, isCalibrating: false };
  },
}));
vi.mock('@/components/Shared/AddressFieldWithResolvedPreview', async () => ({
  AddressFieldWithResolvedPreview: (await import('../../__tests__/fixtures/admin-transfer'))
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

const MSG = ADMIN_TRANSFER_BLOCK_MESSAGES;
const EOA = { method: 'eoa', allowAny: true };

interface PageSetup extends TransferServiceSetup {
  wallet?: string;
  network?: NetworkConfig;
  path?: string;
}

interface Page {
  mock: TransferService;
  queryClient: QueryClient;
  rerender: () => void;
  container: HTMLElement;
}

function connect(address: string | undefined): void {
  h.wallet = { address, isConnected: address !== undefined };
}

function renderRoles(setup: PageSetup = {}): Page {
  const { wallet, network = STELLAR_NETWORK, path = '/', ...serviceSetup } = setup;
  connect(wallet);
  const mock = createTransferService({ capabilities: ISSUED_ASSET_CAPABILITIES, ...serviceSetup });
  const runtime = createTransferRuntime(mock.service, network);
  const saved =
    typeof serviceSetup.capabilities === 'object' ? serviceSetup.capabilities : undefined;
  h.selected = selectedContractState(runtime, network, saved);
  const queryClient = createQueryClient();
  const Inner = createWrapper(queryClient, path);
  const tree = () => (
    <Inner>
      <TooltipProvider>
        <Roles />
      </TooltipProvider>
    </Inner>
  );
  const view = render(tree());
  return { mock, queryClient, rerender: () => view.rerender(tree()), container: view.container };
}

async function waitForRolesContent(): Promise<void> {
  await waitFor(() => expect(screen.getByText(/Assigned Accounts \(/)).toBeInTheDocument());
}

/** Every Transfer control on the page (row buttons of either flow). */
function transferControls(): HTMLElement[] {
  return screen
    .queryAllByRole('button')
    .filter((b) => /^transfer/i.test((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()));
}

function rowButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Transfer Admin' });
}

function transferDialog(): HTMLElement | null {
  return screen.queryByRole('dialog', { name: /transfer/i });
}

async function openDialog(): Promise<HTMLElement> {
  fireEvent.click(rowButton());
  return screen.findByRole('dialog', { name: 'Transfer Admin' });
}

function addressField(dialog: HTMLElement): HTMLInputElement {
  return within(dialog).getByLabelText<HTMLInputElement>('New Admin Address');
}

function tickBox(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('checkbox', { name: IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL });
}

function submitButton(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('button', { name: 'Transfer Admin' });
}

function formOf(dialog: HTMLElement): HTMLFormElement {
  const form = addressField(dialog).closest('form');
  if (!form) throw new Error('The address field is not inside a form');
  return form;
}

async function typeAddress(dialog: HTMLElement, value: string): Promise<void> {
  fireEvent.change(addressField(dialog), { target: { value } });
  await waitFor(() => expect(addressField(dialog).value).toBe(value));
}

/** Type a valid address and tick the acknowledgment; the submit button ends up enabled. */
async function fillAndTick(dialog: HTMLElement, value: string): Promise<void> {
  await typeAddress(dialog, value);
  await waitFor(() => expect(tickBox(dialog)).not.toBeDisabled());
  fireEvent.click(tickBox(dialog));
  await waitFor(() => expect(tickBox(dialog)).toBeChecked());
  await waitFor(() => expect(submitButton(dialog)).not.toBeDisabled());
}

/** A getAdminInfo that the test can move to another admin. */
function movableAdmin(initial: AdminInfo) {
  const state = { info: initial };
  return {
    read: async () => state.info,
    moveTo: (admin: string, kind?: 'account' | 'contract') => {
      state.info = { admin, state: 'active', ...(kind ? { adminAddressKind: kind } : {}) };
    },
  };
}

beforeEach(() => {
  connect(undefined);
  h.blockTimeReads = 0;
  _resetPollStatesForTesting();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

// =============================================================================
// INV-3: the row shows the action exactly as the action rule says
// =============================================================================

describe('INV-3: the Transfer Admin control on the admin role’s member row', () => {
  it('INV-3 (scenario #1): the admin’s own wallet sees one enabled button and no reason text', async () => {
    renderRoles({ wallet: ADMIN_WALLET });
    await waitForRolesContent();

    const button = rowButton();
    expect(button).toBeEnabled();
    expect(button).not.toHaveAccessibleDescription();
    expect(transferControls()).toHaveLength(1);
    for (const message of Object.values(MSG)) expect(screen.queryByText(message)).toBeNull();
  });

  const disabledRows: Array<[string, AdminInfo, string | undefined, string]> = [
    ['scenario #3: another wallet', ACCOUNT_ADMIN_INFO, BYSTANDER, MSG['not-admin']],
    ['scenario #3: no wallet', ACCOUNT_ADMIN_INFO, undefined, MSG['no-wallet']],
    [
      'scenario #4: the admin is a contract, another wallet',
      { admin: CONTRACT_ADMIN, state: 'active', adminAddressKind: 'contract' },
      BYSTANDER,
      MSG['admin-is-contract'],
    ],
    [
      'scenario #4: the admin is a contract, no wallet',
      { admin: CONTRACT_ADMIN, state: 'active', adminAddressKind: 'contract' },
      undefined,
      MSG['admin-is-contract'],
    ],
    [
      'scenario #4: kind omitted, another wallet (wallet match only)',
      { admin: CONTRACT_ADMIN, state: 'active' },
      BYSTANDER,
      MSG['not-admin'],
    ],
    [
      'scenario #4: kind omitted, no wallet',
      { admin: CONTRACT_ADMIN, state: 'active' },
      undefined,
      MSG['no-wallet'],
    ],
  ];

  it.each(disabledRows)(
    'INV-3 (%s): one disabled button with the reason as visible, linked text',
    async (_, adminInfo, wallet, message) => {
      const { mock } = renderRoles({ wallet, adminInfo });
      await waitForRolesContent();

      const button = rowButton();
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(message);
      expect(screen.getByText(message)).toBeVisible();
      expect(transferControls()).toHaveLength(1);

      fireEvent.click(button);
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(transferDialog()).toBeNull();
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
    }
  );

  it('INV-3 (scenario #4): with the kind omitted, a matching wallet is enabled', async () => {
    renderRoles({ wallet: CONTRACT_ADMIN, adminInfo: { admin: CONTRACT_ADMIN, state: 'active' } });
    await waitForRolesContent();
    expect(rowButton()).toBeEnabled();
  });

  it('INV-3 (scenario #7): the named no-admin shape has no Transfer control anywhere', async () => {
    renderRoles({
      wallet: ADMIN_WALLET,
      capabilities: NAMED_NO_ADMIN_CAPABILITIES,
      adminInfo: { admin: null },
    });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Roles' })).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText(/loading/i)).toBeNull());
    expect(transferControls()).toEqual([]);
    expect(screen.queryByText(/transfer admin/i)).toBeNull();
  });

  it.each([
    ['the admin’s wallet', ADMIN_WALLET],
    ['another wallet', BYSTANDER],
  ])(
    'INV-3: both transfer flags, %s: one disabled button with the unsupported reason',
    async (_, wallet) => {
      renderRoles({
        wallet,
        capabilities: caps({ ...ISSUED_ASSET_CAPABILITIES, hasTwoStepAdmin: true }),
      });
      await waitForRolesContent();
      const button = rowButton();
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(MSG.unsupported);
      expect(screen.getByText(MSG.unsupported)).toBeVisible();
      expect(transferControls()).toHaveLength(1);
    }
  );
});

// =============================================================================
// INV-4: one-step mode never shows a pending transfer
// =============================================================================

describe('INV-4: no pending state in one-step mode', () => {
  it.each([
    ['the admin’s wallet', ADMIN_WALLET],
    ['the "pending" admin’s wallet', NEW_ADMIN],
  ])(
    'INV-4: an adapter-sent pending transfer shows no panel, Accept or Cancel-transfer, for %s',
    async (_, wallet) => {
      renderRoles({
        wallet,
        adminInfo: {
          admin: ADMIN_WALLET,
          state: 'pending',
          adminAddressKind: 'account',
          pendingTransfer: { pendingAdmin: NEW_ADMIN, expirationBlock: 999_999 },
        },
      });
      await waitForRolesContent();

      expect(screen.queryByText(/pending/i)).toBeNull();
      expect(screen.queryByText(NEW_ADMIN)).toBeNull();
      expect(screen.queryByRole('button', { name: /accept/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
      expect(transferControls()).toHaveLength(1);
    }
  );
});

// =============================================================================
// Scenario #1: the whole transfer, and what the page shows afterwards
// =============================================================================

describe('scenario #1: a confirmed transfer', () => {
  it('scenario #1 (INV-19, INV-26, INV-29, SC-005): one call, success once the admin is the new address, then the page offers nothing stale', async () => {
    const admin = movableAdmin(ACCOUNT_ADMIN_INFO);
    const page = renderRoles({ wallet: ADMIN_WALLET, adminInfo: admin.read });
    // The chain applies the transfer when the transaction is sent
    page.mock.transferAdminRole.mockImplementation(async (_contract: string, next: string) => {
      admin.moveTo(next, 'account');
      return { id: 'tx-confirmed' };
    });
    await waitForRolesContent();

    const dialog = await openDialog();
    expect(within(dialog).getByText(IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE)).toBeInTheDocument();
    expect(within(dialog).getByText(immediateAdminTransferWarning('Asset Admin'))).toBeVisible();
    await fillAndTick(dialog, NEW_ADMIN);
    fireEvent.click(submitButton(dialog));

    await within(dialog).findByText(ADMIN_TRANSFER_SUCCESS_TITLE);
    expect(within(dialog).getByText('The Asset Admin is now')).toBeInTheDocument();
    expect(within(dialog).getByText(NEW_ADMIN)).toBeInTheDocument();

    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);
    const [contract, newAdmin, expiration, execution] = page.mock.transferAdminRole.mock.calls[0];
    expect(contract).toBe(CONTRACT_ADDRESS);
    expect(newAdmin).toBe(NEW_ADMIN);
    expect(expiration).toBeUndefined();
    expect(execution).toEqual(EOA);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(transferDialog()).toBeNull());

    // INV-29: the new admin under the same role, the old one gone, nothing pending, and the
    // sender's wallet can no longer open the dialog
    expect(screen.getByText('Assigned Accounts (1)')).toBeInTheDocument();
    expect(screen.getAllByText(NEW_ADMIN).length).toBeGreaterThan(0);
    expect(screen.queryByText(ADMIN_WALLET)).toBeNull();
    expect(screen.getAllByText('Asset Admin').length).toBeGreaterThan(0);
    expect(screen.queryByText(/pending/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /accept/i })).toBeNull();

    const button = rowButton();
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(MSG['not-admin']);
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(transferDialog()).toBeNull();
    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);
  });

  it('INV-29: when the new admin is a contract, the sender’s wallet reads the admin-is-contract reason', async () => {
    const admin = movableAdmin(ACCOUNT_ADMIN_INFO);
    const page = renderRoles({ wallet: ADMIN_WALLET, adminInfo: admin.read });
    page.mock.transferAdminRole.mockImplementation(async (_contract: string, next: string) => {
      admin.moveTo(next, 'contract');
      return { id: 'tx-to-contract' };
    });
    await waitForRolesContent();

    const dialog = await openDialog();
    await fillAndTick(dialog, CONTRACT_ADMIN);
    fireEvent.click(submitButton(dialog));
    await within(dialog).findByText(ADMIN_TRANSFER_SUCCESS_TITLE);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(transferDialog()).toBeNull());

    expect(rowButton()).toBeDisabled();
    expect(rowButton()).toHaveAccessibleDescription(MSG['admin-is-contract']);
  });
});

// =============================================================================
// INV-26: "Admin Transferred" needs the contract's admin, not the call
// =============================================================================

describe('INV-26: a resolved call alone is not success', () => {
  it('INV-26 (INV-5, INV-27): the admin never changes → "Confirming…", then "Transfer Not Confirmed" with the id and no retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = renderRoles({ wallet: ADMIN_WALLET });
    page.mock.transferAdminRole.mockResolvedValue({ id: 'tx-unconfirmed' });
    await waitForRolesContent();

    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);
    fireEvent.click(submitButton(dialog));

    await within(dialog).findByText(ADMIN_TRANSFER_CONFIRMING_TITLE);
    expect(within(dialog).getByText(NEW_ADMIN)).toBeInTheDocument();
    expect(within(dialog).queryByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeNull();

    // Well inside the window the dialog still waits and claims nothing
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(within(dialog).getByText(ADMIN_TRANSFER_CONFIRMING_TITLE)).toBeInTheDocument();
    expect(within(dialog).queryByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    await within(dialog).findByText(ADMIN_TRANSFER_UNCONFIRMED_TITLE);
    expect(within(dialog).getByText('tx-unconfirmed')).toBeInTheDocument();
    expect(within(dialog).queryByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeNull();
    expect(within(dialog).queryByText(/transfer failed/i)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /retry|try again/i })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toBeInTheDocument();
    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);
  }, 20_000);
});

// =============================================================================
// INV-28 (scenario #6): rejection and failure leave the truth on the page
// =============================================================================

describe('INV-28: a rejected signature or a failed transaction', () => {
  it('INV-28 (scenario #6, INV-20): a rejection shows the cancelled state, the row keeps the old admin, and Back needs a new tick', async () => {
    const page = renderRoles({ wallet: ADMIN_WALLET });
    page.mock.transferAdminRole.mockRejectedValue(new Error(USER_REJECTION_MESSAGE));
    await waitForRolesContent();

    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);
    fireEvent.click(submitButton(dialog));

    await within(dialog).findByText('Transaction Cancelled');
    expect(within(dialog).queryByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeNull();
    expect(within(dialog).queryByText(ADMIN_TRANSFER_CONFIRMING_TITLE)).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Return to form and try again' }));
    await waitFor(() => expect(addressField(dialog).value).toBe(NEW_ADMIN));
    expect(tickBox(dialog)).not.toBeChecked();
    expect(submitButton(dialog)).toBeDisabled();
    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel and close dialog' }));
    await waitFor(() => expect(transferDialog()).toBeNull());
    expect(screen.getAllByText(ADMIN_WALLET).length).toBeGreaterThan(0);
    expect(screen.queryByText(NEW_ADMIN)).toBeNull();
    expect(rowButton()).toBeEnabled();
  });

  it('INV-28 (scenario #6, INV-20): a failure shows "Transfer Failed" with the adapter’s message, the row is unchanged, and Try Again sends nothing', async () => {
    const page = renderRoles({ wallet: ADMIN_WALLET });
    page.mock.transferAdminRole.mockRejectedValue(new Error('Simulation failed: HostError'));
    await waitForRolesContent();
    const adminReads = page.mock.getAdminInfo.mock.calls.length;

    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);
    fireEvent.click(submitButton(dialog));

    await within(dialog).findByText('Transfer Failed');
    expect(within(dialog).getByText('Simulation failed: HostError')).toBeInTheDocument();
    expect(within(dialog).queryByText(ADMIN_TRANSFER_SUCCESS_TITLE)).toBeNull();
    // The admin is read again, so the page shows whatever the chain holds
    await waitFor(() =>
      expect(page.mock.getAdminInfo.mock.calls.length).toBeGreaterThan(adminReads)
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry the transaction' }));
    await waitFor(() => expect(addressField(dialog).value).toBe(NEW_ADMIN));
    expect(tickBox(dialog)).not.toBeChecked();
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.submit(formOf(dialog));
    await act(async () => {});
    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel and close dialog' }));
    await waitFor(() => expect(transferDialog()).toBeNull());
    expect(screen.getAllByText(ADMIN_WALLET).length).toBeGreaterThan(0);
    expect(screen.queryByText(NEW_ADMIN)).toBeNull();
    expect(rowButton()).toBeEnabled();
  });
});

// =============================================================================
// INV-8, INV-18: an open form follows the page's action
// =============================================================================

describe('INV-18: nothing is sent while the action is not enabled', () => {
  it.each([
    ['switches to another account', BYSTANDER, MSG['not-admin']],
    ['disconnects', undefined, MSG['no-wallet']],
  ])(
    'INV-8, INV-18 (SC-004): the wallet %s with the form open and ticked → alert, submit disabled, nothing sent',
    async (_, nextWallet, message) => {
      const page = renderRoles({ wallet: ADMIN_WALLET });
      await waitForRolesContent();
      const dialog = await openDialog();
      await fillAndTick(dialog, NEW_ADMIN);

      connect(nextWallet);
      page.rerender();

      expect(within(dialog).getByText(message)).toBeInTheDocument();
      expect(submitButton(dialog)).toBeDisabled();
      fireEvent.click(submitButton(dialog));
      fireEvent.submit(formOf(dialog));
      await act(async () => {});
      expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
      expect(within(dialog).getByLabelText('New Admin Address')).toBeInTheDocument();
    }
  );

  it('INV-8, INV-18: the admin changes on chain with the form open → the form is disabled and nothing is sent', async () => {
    const admin = movableAdmin(ACCOUNT_ADMIN_INFO);
    const page = renderRoles({ wallet: ADMIN_WALLET, adminInfo: admin.read });
    await waitForRolesContent();
    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);

    admin.moveTo(BYSTANDER, 'account');
    await act(async () => {
      await page.queryClient.refetchQueries({
        queryKey: queryKeys.contractAdminInfo(CONTRACT_ADDRESS),
      });
    });

    await waitFor(() => expect(submitButton(dialog)).toBeDisabled());
    expect(within(dialog).getByText(MSG['not-admin'])).toBeInTheDocument();
    fireEvent.submit(formOf(dialog));
    await act(async () => {});
    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
  });
});

// =============================================================================
// INV-17: nothing is sent without an acknowledgment of the exact address
// =============================================================================

describe('INV-17: no path around the acknowledgment', () => {
  it('INV-17 (SC-004, scenario #2): a valid address with no tick → Enter in the field and a form submit send nothing', async () => {
    const page = renderRoles({ wallet: ADMIN_WALLET });
    await waitForRolesContent();
    const dialog = await openDialog();
    await typeAddress(dialog, NEW_ADMIN);
    await waitFor(() => expect(tickBox(dialog)).not.toBeDisabled());

    expect(tickBox(dialog)).not.toBeChecked();
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.keyDown(addressField(dialog), { key: 'Enter', code: 'Enter' });
    fireEvent.click(submitButton(dialog));
    fireEvent.submit(formOf(dialog));
    await act(async () => {});

    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
    expect(within(dialog).getByLabelText('New Admin Address')).toBeInTheDocument();
    expect(within(dialog).queryByText(/transfer failed/i)).toBeNull();
  });

  it('INV-17 (INV-9): tick, edit one character, submit → nothing; restoring the exact address restores the tick', async () => {
    const page = renderRoles({ wallet: ADMIN_WALLET });
    await waitForRolesContent();
    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);

    // Still a valid address for the adapter, one character different
    const edited = `${NEW_ADMIN.slice(0, -1)}${NEW_ADMIN.endsWith('A') ? 'B' : 'A'}`;
    await typeAddress(dialog, edited);
    await waitFor(() => expect(tickBox(dialog)).not.toBeChecked());
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.click(submitButton(dialog));
    fireEvent.submit(formOf(dialog));
    await act(async () => {});
    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();

    await typeAddress(dialog, NEW_ADMIN);
    await waitFor(() => expect(tickBox(dialog)).toBeChecked());
    expect(submitButton(dialog)).toBeEnabled();
  });

  it('INV-17 (scenario #5): the current admin’s address and an invalid address are refused with a message and send nothing', async () => {
    const page = renderRoles({ wallet: ADMIN_WALLET });
    await waitForRolesContent();
    const dialog = await openDialog();

    await typeAddress(dialog, ADMIN_WALLET.toLowerCase());
    expect(await within(dialog).findByText(ADMIN_SELF_TRANSFER_ERROR)).toHaveAttribute(
      'role',
      'alert'
    );
    expect(tickBox(dialog)).toBeDisabled();
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.submit(formOf(dialog));
    await act(async () => {});

    await typeAddress(dialog, 'not-an-address');
    expect(await within(dialog).findByText('Invalid address')).toBeInTheDocument();
    expect(tickBox(dialog)).toBeDisabled();
    expect(submitButton(dialog)).toBeDisabled();
    fireEvent.submit(formOf(dialog));
    await act(async () => {});

    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
  });
});

// =============================================================================
// INV-22: the dialog is open only when there is a transfer mode to run
// =============================================================================

describe('INV-22: no dialog for contradictory or absent transfer capabilities', () => {
  const CONFLICT = caps({ ...ISSUED_ASSET_CAPABILITIES, hasTwoStepAdmin: true });
  const SINGLE_ADMIN_NO_TRANSFER = caps({ hasSingleAdmin: true });

  it.each([
    ['conflict', CONFLICT],
    ['none', SINGLE_ADMIN_NO_TRANSFER],
  ])(
    'INV-22: mode %s with the admin’s wallet → activating every button opens no transfer dialog and sends nothing',
    async (_, capabilities) => {
      const { mock } = renderRoles({ wallet: ADMIN_WALLET, capabilities });
      await waitForRolesContent();

      for (const button of screen.queryAllByRole('button')) {
        fireEvent.keyDown(button, { key: 'Enter' });
        fireEvent.click(button);
      }
      expect(transferDialog()).toBeNull();
      expect(screen.queryByText(/initiate admin transfer/i)).toBeNull();
      expect(screen.queryByText(IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE)).toBeNull();
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
      expect(mock.grantRole).not.toHaveBeenCalled();
      expect(mock.revokeRole).not.toHaveBeenCalled();
    }
  );

  it('INV-22: ?role=CONTRACT_ADMIN selects the role and opens nothing in one-step mode', async () => {
    const { mock } = renderRoles({ wallet: ADMIN_WALLET, path: '/roles?role=CONTRACT_ADMIN' });
    await waitForRolesContent();
    expect(screen.getByText('Assigned Accounts (1)')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowButton()).toBeEnabled();
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });

  /** Open the one-step form as the admin, tick, then make the adapter report both flags. */
  async function openThenContradict() {
    const state = { capabilities: ISSUED_ASSET_CAPABILITIES };
    const page = renderRoles({
      wallet: ADMIN_WALLET,
      capabilities: async () => state.capabilities,
    });
    await waitForRolesContent();
    const dialog = await openDialog();
    await fillAndTick(dialog, NEW_ADMIN);
    const report = async (next: AccessControlCapabilities) => {
      state.capabilities = next;
      await act(async () => {
        await page.queryClient.refetchQueries({
          queryKey: queryKeys.contractCapabilities(CONTRACT_ADDRESS),
        });
      });
    };
    return { page, report };
  }

  it('INV-22: the one-step dialog open on its form closes when the capabilities become contradictory, and sends nothing', async () => {
    const { page, report } = await openThenContradict();
    await report(CONFLICT);

    await waitFor(() => expect(transferDialog()).toBeNull());
    expect(screen.queryByText(/initiate admin transfer/i)).toBeNull();
    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
    // The row now says why, and cannot reopen it
    const button = rowButton();
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(MSG.unsupported);
    fireEvent.click(button);
    expect(transferDialog()).toBeNull();
  });

  // The dialog's content stays mounted for its closing render (and, in a browser, for the exit
  // animation). The block-time read belongs to the two-step form only, so it counts its renders.
  it('INV-22: the two-step form is never rendered when the capabilities become contradictory', async () => {
    const { report } = await openThenContradict();
    const before = h.blockTimeReads;
    await report(CONFLICT);
    await waitFor(() => expect(transferDialog()).toBeNull());
    expect(h.blockTimeReads).toBe(before);
  });

  it('INV-22: the dialog does not reopen by itself when the capabilities become one-step again, and a new visit starts empty', async () => {
    const { page, report } = await openThenContradict();
    const before = h.blockTimeReads;
    await report(CONFLICT);
    await waitFor(() => expect(transferDialog()).toBeNull());

    await report(ISSUED_ASSET_CAPABILITIES);
    await waitFor(() => expect(rowButton()).toBeEnabled());
    expect(transferDialog()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();

    // Only the user's click opens it again, with nothing left from the visit that was cut off
    const dialog = await openDialog();
    expect(addressField(dialog).value).toBe('');
    expect(tickBox(dialog)).not.toBeChecked();
    expect(within(dialog).getByText(IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE)).toBeInTheDocument();
    expect(h.blockTimeReads).toBe(before);
    expect(page.mock.transferAdminRole).not.toHaveBeenCalled();
  });
});

// =============================================================================
// INV-13 (SC-008): the flow depends on the adapter's answers only
// =============================================================================

describe('INV-13: another ecosystem’s adapter gets the same flow', () => {
  interface FlowResult {
    rowBefore: { disabled: boolean; description: string | null };
    warning: string;
    success: string;
    args: unknown[];
    rowAfter: { disabled: boolean; description: string | null };
  }

  function describeRow(): { disabled: boolean; description: string | null } {
    const button = rowButton();
    const id = button.getAttribute('aria-describedby');
    return {
      disabled: button.hasAttribute('disabled'),
      description: id ? (document.getElementById(id)?.textContent ?? null) : null,
    };
  }

  async function runFullPath(network: NetworkConfig): Promise<FlowResult> {
    const admin = movableAdmin({ admin: HEX_ADMIN, state: 'active', adminAddressKind: 'account' });
    const page = renderRoles({
      wallet: HEX_ADMIN,
      network,
      capabilities: VAULT_KEEPER_CAPABILITIES,
      adminInfo: admin.read,
    });
    page.mock.transferAdminRole.mockImplementation(async (_contract: string, next: string) => {
      admin.moveTo(next, 'account');
      return { id: '0xtx' };
    });
    await waitForRolesContent();
    expect(screen.getAllByText(VAULT_KEEPER_NAME).length).toBeGreaterThan(0);
    const rowBefore = describeRow();

    const dialog = await openDialog();
    const warning = within(dialog).getByText(immediateAdminTransferWarning(VAULT_KEEPER_NAME));
    expect(within(dialog).queryByLabelText(/expiration/i)).toBeNull();
    await fillAndTick(dialog, HEX_NEW_ADMIN);
    fireEvent.click(submitButton(dialog));
    await within(dialog).findByText(ADMIN_TRANSFER_SUCCESS_TITLE);
    const success = within(dialog).getByText(`The ${VAULT_KEEPER_NAME} is now`);
    expect(within(dialog).getByText(HEX_NEW_ADMIN)).toBeInTheDocument();

    const result: FlowResult = {
      rowBefore,
      warning: warning.textContent ?? '',
      success: success.textContent ?? '',
      args: page.mock.transferAdminRole.mock.calls[0].slice(0, 4),
      rowAfter: { disabled: false, description: null },
    };
    expect(page.mock.transferAdminRole).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(transferDialog()).toBeNull());
    expect(screen.getAllByText(HEX_NEW_ADMIN).length).toBeGreaterThan(0);
    result.rowAfter = describeRow();
    return result;
  }

  it('INV-13 (SC-008): a non-Stellar network with its own admin name and address shape runs the full path', async () => {
    const result = await runFullPath(EVM_NETWORK);

    expect(result.rowBefore).toEqual({ disabled: false, description: null });
    expect(result.warning).toContain(VAULT_KEEPER_NAME);
    expect(result.warning).toContain('cannot be cancelled or reversed');
    expect(result.args).toEqual([CONTRACT_ADDRESS, HEX_NEW_ADMIN, undefined, EOA]);
    expect(result.rowAfter).toEqual({ disabled: true, description: MSG['not-admin'] });
  });

  it('INV-13: equal adapter answers under a Stellar-tagged and an EVM-tagged network give the same row, copy and call', async () => {
    const evm = await runFullPath(EVM_NETWORK);
    document.body.innerHTML = '';
    _resetPollStatesForTesting();
    const stellar = await runFullPath(STELLAR_NETWORK);
    expect(stellar).toEqual(evm);
  });
});

// =============================================================================
// INV-15: adapter text is rendered as text
// =============================================================================

describe('INV-15: everything from outside is text', () => {
  it('INV-15: a markup-looking admin name shows as characters inside the warning', async () => {
    const name = '<img src=x onerror=alert(1)>';
    renderRoles({
      wallet: ADMIN_WALLET,
      capabilities: caps({
        hasSingleAdmin: true,
        hasOneStepAdminTransfer: true,
        labels: { adminName: name },
      }),
    });
    await waitForRolesContent();
    const dialog = await openDialog();

    expect(within(dialog).getByText(immediateAdminTransferWarning(name))).toBeInTheDocument();
    expect(dialog.querySelector('img')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
  });
});
