/**
 * SF-2 (sac-admin-views): the Roles, Authorized Accounts, Dashboard and Role Changes pages for
 * single-admin and no-admin contracts, rendered with their real hooks over a mocked
 * access-control service.
 * INV-1, 3, 4, 5, 6, 7, 18, 20, 21, 27, 28, 31; scenarios #1 to #5, #8, #9.
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 *
 * INV-20 and INV-21 are tested as SF-3 revised them: Transfer Admin is the one write control a
 * single-admin contract may show, and only when the adapter reports a one-step transfer.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md, Existing Invariants,
 * Modified)
 */
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import {
  ACCESS_CONTROL_CAPABILITIES,
  caps,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  ISSUED_ADMIN_INFO,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NATIVE_ASSET_NOTE,
  never,
  OTHER_ADMIN,
  selectedContractState,
  TWO_ENUMERATED_ROLES,
  TWO_STEP_ADMIN_CAPABILITIES,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../constants/admin-transfer';
import { NO_ADMIN_DESCRIPTION, NO_ADMIN_TITLE } from '../../constants/roles';
import { AuthorizedAccounts } from '../AuthorizedAccounts';
import { Dashboard } from '../Dashboard';
import { RoleChanges } from '../RoleChanges';
import { Roles } from '../Roles';

// =============================================================================
// Mocks (edges only)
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
// Form fields inside the (closed) transaction dialogs pull in the form renderer and its CSS
vi.mock('@/components/Shared/AddressFieldWithResolvedPreview', () => ({
  AddressFieldWithResolvedPreview: () => null,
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

type Page = 'roles' | 'accounts' | 'dashboard' | 'changes';

const PAGES = {
  roles: Roles,
  accounts: AuthorizedAccounts,
  dashboard: Dashboard,
  changes: RoleChanges,
};

/** The app root's providers that the pages rely on (App.tsx): query client, router, tooltips. */
function pageWrapper(initialPath = '/') {
  const Inner = createWrapper(createQueryClient(), initialPath);
  return function PageWrapper({ children }: { children: React.ReactNode }) {
    return (
      <Inner>
        <TooltipProvider>{children}</TooltipProvider>
      </Inner>
    );
  };
}

function renderPage(page: Page, setup: MockServiceSetup) {
  const mock = createMockService(setup);
  const runtime = createRuntime(mock.service);
  const saved = typeof setup.capabilities === 'object' ? setup.capabilities : undefined;
  h.selected = selectedContractState(runtime, undefined, saved);
  const Component = PAGES[page];
  const view = render(<Component />, { wrapper: pageWrapper() });
  return { ...view, mock };
}

async function waitForRolesContent(): Promise<void> {
  await waitFor(() => expect(screen.getByText(/Assigned Accounts \(/)).toBeInTheDocument());
}

const WRITE_BUTTONS =
  /^(\+ ?)?(assign|revoke|renounce|edit roles|transfer|accept|cancel transfer)/i;

function writeButtons(): HTMLElement[] {
  return screen
    .queryAllByRole('button')
    .filter((b) =>
      WRITE_BUTTONS.test((b.getAttribute('aria-label') ?? b.textContent ?? '').trim())
    );
}

beforeEach(() => {
  h.wallet = { address: undefined, isConnected: false };
});

afterEach(() => {
  vi.clearAllMocks();
});

// =============================================================================
// Roles page
// =============================================================================

describe('Roles page', () => {
  it('scenario #1 (INV-1): one role, the adapter’s name, the admin as its only member, no Assign or Revoke', async () => {
    renderPage('roles', { capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: ISSUED_ADMIN_INFO });
    await waitForRolesContent();

    expect(screen.getByText('Assigned Accounts (1)')).toBeInTheDocument();
    expect(screen.getAllByText('Asset Admin').length).toBeGreaterThan(0);
    expect(screen.getAllByText(CONTRACT_ADMIN).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /assign/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /revoke/i })).toBeNull();
    expect(screen.queryByText(NO_ADMIN_TITLE)).toBeNull();
  });

  /** A single admin the adapter reports no transfer for (SF-3 revision of INV-20). */
  const SINGLE_ADMIN_NO_TRANSFER = caps({ hasSingleAdmin: true });

  it.each([
    [
      'single admin without a one-step transfer, exact case',
      SINGLE_ADMIN_NO_TRANSFER,
      CONTRACT_ADMIN,
    ],
    [
      'single admin without a one-step transfer, other case',
      SINGLE_ADMIN_NO_TRANSFER,
      CONTRACT_ADMIN.toLowerCase(),
    ],
    ['named no-admin', NAMED_NO_ADMIN_CAPABILITIES, CONTRACT_ADMIN],
  ])(
    'INV-20 (revised by SF-3): %s, with the admin’s own wallet no write control exists, and pressing every button sends nothing',
    async (_, capabilities, wallet) => {
      h.wallet = { address: wallet, isConnected: true };
      const { mock } = renderPage('roles', { capabilities, adminInfo: ISSUED_ADMIN_INFO });
      if (capabilities === NAMED_NO_ADMIN_CAPABILITIES) {
        await waitFor(() => expect(screen.getByText(NO_ADMIN_TITLE)).toBeInTheDocument());
      } else {
        await waitForRolesContent();
        expect(screen.getByLabelText('This is your account')).toBeInTheDocument();
      }

      expect(writeButtons()).toEqual([]);
      for (const button of screen.queryAllByRole('button')) {
        fireEvent.keyDown(button, { key: 'Enter' });
        fireEvent.click(button);
      }
      expect(screen.queryByRole('dialog', { name: /transfer/i })).toBeNull();
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
      expect(mock.grantRole).not.toHaveBeenCalled();
      expect(mock.revokeRole).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['exact case', CONTRACT_ADMIN],
    ['other case', CONTRACT_ADMIN.toLowerCase()],
  ])(
    'INV-20 (revised by SF-3): one-step transfer, the admin’s own wallet (%s): Transfer Admin is the only write control, and pressing every button without ticking sends nothing',
    async (_, wallet) => {
      h.wallet = { address: wallet, isConnected: true };
      const { mock } = renderPage('roles', {
        capabilities: ISSUED_ASSET_CAPABILITIES,
        adminInfo: ISSUED_ADMIN_INFO,
      });
      await waitForRolesContent();

      expect(screen.getByLabelText('This is your account')).toBeInTheDocument();
      expect(writeButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Transfer Admin']);

      // Tab through the page pressing Enter on everything; the dialog this opens is included
      for (let pass = 0; pass < 2; pass++) {
        for (const button of screen.queryAllByRole('button')) {
          fireEvent.keyDown(button, { key: 'Enter' });
          fireEvent.click(button);
        }
      }
      expect(mock.transferAdminRole).not.toHaveBeenCalled();
      expect(mock.grantRole).not.toHaveBeenCalled();
      expect(mock.revokeRole).not.toHaveBeenCalled();
    }
  );

  it('INV-20: ?role=CONTRACT_ADMIN selects the role and opens nothing', async () => {
    const mock = createMockService({ capabilities: ISSUED_ASSET_CAPABILITIES });
    const runtime = createRuntime(mock.service);
    h.selected = selectedContractState(runtime);
    h.wallet = { address: CONTRACT_ADMIN, isConnected: true };
    render(<Roles />, { wrapper: pageWrapper('/roles?role=CONTRACT_ADMIN') });
    await waitForRolesContent();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writeButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Transfer Admin']);
    expect(mock.transferAdminRole).not.toHaveBeenCalled();
  });

  /** What the admin role's member row offers (SF-3 INV-3). */
  type Offered =
    | { control: 'none' }
    | { control: 'two-step' }
    | { control: 'one-step-enabled' }
    | { control: 'one-step-disabled'; reason: string };

  const TWO_STEP_AND_SINGLE = caps({ ...TWO_STEP_ADMIN_CAPABILITIES, hasSingleAdmin: true });
  const TWO_STEP_AND_ONE_STEP = caps({
    ...TWO_STEP_ADMIN_CAPABILITIES,
    hasOneStepAdminTransfer: true,
  });
  const UNSUPPORTED = ADMIN_TRANSFER_BLOCK_MESSAGES.unsupported;

  const transferMatrix: Array<[string, AccessControlCapabilities, boolean, Offered]> = [
    ['two-step, admin wallet', TWO_STEP_ADMIN_CAPABILITIES, true, { control: 'two-step' }],
    ['two-step, other wallet', TWO_STEP_ADMIN_CAPABILITIES, false, { control: 'none' }],
    [
      'single admin with one-step transfer, admin wallet',
      ISSUED_ASSET_CAPABILITIES,
      true,
      { control: 'one-step-enabled' },
    ],
    [
      'single admin with one-step transfer, other wallet',
      ISSUED_ASSET_CAPABILITIES,
      false,
      { control: 'one-step-disabled', reason: ADMIN_TRANSFER_BLOCK_MESSAGES['admin-is-contract'] },
    ],
    [
      'single admin, no transfer, admin wallet',
      SINGLE_ADMIN_NO_TRANSFER,
      true,
      { control: 'none' },
    ],
    [
      'single admin, no transfer, other wallet',
      SINGLE_ADMIN_NO_TRANSFER,
      false,
      { control: 'none' },
    ],
    [
      'two-step and one-step flags, admin wallet',
      TWO_STEP_AND_ONE_STEP,
      true,
      { control: 'one-step-disabled', reason: UNSUPPORTED },
    ],
    [
      'two-step and one-step flags, other wallet',
      TWO_STEP_AND_ONE_STEP,
      false,
      { control: 'one-step-disabled', reason: UNSUPPORTED },
    ],
    [
      'two-step and single-admin flags, admin wallet',
      TWO_STEP_AND_SINGLE,
      true,
      { control: 'two-step' },
    ],
    [
      'two-step and single-admin flags, other wallet',
      TWO_STEP_AND_SINGLE,
      false,
      { control: 'none' },
    ],
  ];

  it.each(transferMatrix)(
    'INV-21 (revised by SF-3): %s → %o',
    async (_, capabilities, walletIsAdmin, offered) => {
      h.wallet = { address: walletIsAdmin ? CONTRACT_ADMIN : OTHER_ADMIN, isConnected: true };
      renderPage('roles', { capabilities, roles: [], adminInfo: ISSUED_ADMIN_INFO });
      await waitForRolesContent();
      // The admin role is first and selected on load
      const twoStep = screen.queryByRole('button', { name: 'Transfer Admin Role' });
      const oneStep = screen.queryByRole('button', { name: 'Transfer Admin' });

      expect(twoStep !== null).toBe(offered.control === 'two-step');
      expect(oneStep !== null).toBe(offered.control.startsWith('one-step'));
      if (offered.control === 'two-step') {
        expect(twoStep).toBeEnabled();
        expect(twoStep).not.toHaveAccessibleDescription();
      }
      if (offered.control === 'one-step-enabled') {
        expect(oneStep).toBeEnabled();
        expect(oneStep).not.toHaveAccessibleDescription();
      }
      if (offered.control === 'one-step-disabled') {
        expect(oneStep).toBeDisabled();
        expect(oneStep).toHaveAccessibleDescription(offered.reason);
      }
    }
  );

  it('scenario #3 (INV-4, INV-5): the named no-admin state with the adapter’s note, and nothing else', async () => {
    renderPage('roles', { capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    await waitFor(() => expect(screen.getByText(NO_ADMIN_TITLE)).toBeInTheDocument());

    expect(screen.getByText(NO_ADMIN_DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByText(NATIVE_ASSET_NOTE)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Roles' })).toBeInTheDocument();
    expect(screen.queryByText(/Assigned Accounts/)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
    expect(writeButtons()).toEqual([]);
  });

  it('scenario #5 (INV-27, INV-28): a failed admin read is the error state with Retry, not no-admin', async () => {
    renderPage('roles', {
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: async () => {
        throw new Error('RPC request failed');
      },
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /retry|try again/i })).toBeInTheDocument()
    );
    expect(screen.queryByText(NO_ADMIN_TITLE)).toBeNull();
    expect(screen.queryByText(/Assigned Accounts/)).toBeNull();
  });

  it('INV-29: while the admin read is pending the page is loading, never the no-admin state', async () => {
    const { mock } = renderPage('roles', {
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: () => never(),
    });
    await waitFor(() => expect(mock.getAdminInfo).toHaveBeenCalled());
    expect(screen.queryByText(NO_ADMIN_TITLE)).toBeNull();
    expect(screen.queryByText(/Assigned Accounts/)).toBeNull();
  });

  it('INV-7: an adapter-sent pending state shows no pending transfer and no Accept', async () => {
    h.wallet = { address: OTHER_ADMIN, isConnected: true };
    renderPage('roles', {
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: {
        admin: CONTRACT_ADMIN,
        state: 'pending',
        pendingTransfer: { pendingAdmin: OTHER_ADMIN, expirationBlock: 999_999 },
      },
    });
    await waitForRolesContent();
    expect(screen.queryByText(/pending/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /accept/i })).toBeNull();
  });

  it('INV-18: a markup-looking adapter name and description render as text', async () => {
    const name = '<img src=x onerror=alert(1)>';
    const description = '<b>bold</b> admin';
    const { container } = renderPage('roles', {
      capabilities: caps({
        hasSingleAdmin: true,
        labels: { adminName: name, adminDescription: description },
      }),
    });
    await waitForRolesContent();
    expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    expect(screen.getAllByText(description).length).toBeGreaterThan(0);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });
});

// =============================================================================
// Authorized Accounts page
// =============================================================================

describe('Authorized Accounts page', () => {
  it('scenario #2 (INV-3): one row with the admin and the adapter’s role name, no Edit Roles', async () => {
    h.wallet = { address: CONTRACT_ADMIN, isConnected: true };
    renderPage('accounts', { capabilities: ISSUED_ASSET_CAPABILITIES });
    const table = await screen.findByRole('table', { name: 'Authorized accounts' });

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText(CONTRACT_ADMIN)).toBeInTheDocument();
    expect(within(rows[0]).getByText('Asset Admin')).toBeInTheDocument();
    expect(screen.queryByText('Edit Roles')).toBeNull();
    expect(writeButtons()).toEqual([]);
    expect(screen.queryByText(NO_ADMIN_TITLE)).toBeNull();
  });

  it('scenario #3 (INV-4, INV-5): the no-admin state with the note, no table and no filters', async () => {
    renderPage('accounts', { capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    await waitFor(() => expect(screen.getByText(NO_ADMIN_TITLE)).toBeInTheDocument());
    expect(screen.getByText(NATIVE_ASSET_NOTE)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Authorized Accounts' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
  });

  it('scenario #5: a failed admin read is the error state, not no-admin and not an empty table', async () => {
    renderPage('accounts', {
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: async () => {
        throw new Error('RPC request failed');
      },
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /retry|try again/i })).toBeInTheDocument()
    );
    expect(screen.queryByText(NO_ADMIN_TITLE)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

// =============================================================================
// Dashboard page
// =============================================================================

function statsCard(title: string): HTMLElement {
  const heading = screen.getByText(title, { selector: 'h3, p, span, div' });
  let el: HTMLElement | null = heading;
  while (
    el &&
    !el.textContent?.match(
      /Configured in system|With active permissions|Retry|Failed|Not supported|Unable|error/i
    )
  ) {
    el = el.parentElement;
  }
  return el ?? heading;
}

describe('Dashboard page', () => {
  it('scenario #2 (INV-6): the Roles and Authorized Accounts cards each show 1', async () => {
    renderPage('dashboard', { capabilities: ISSUED_ASSET_CAPABILITIES });
    await waitFor(() => expect(screen.getByText('Configured in system')).toBeInTheDocument());
    expect(within(statsCard('Roles')).getByText('1')).toBeInTheDocument();
    expect(within(statsCard('Authorized Accounts')).getByText('1')).toBeInTheDocument();
    expect(screen.queryByText('Not supported')).toBeNull();
    // INV-7: nothing pending for a one-step admin
    expect(screen.getByText('No pending role changes')).toBeInTheDocument();
  });

  it('named no-admin: both cards show 0, not "Not supported"', async () => {
    renderPage('dashboard', { capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    await waitFor(() => expect(screen.getByText('Configured in system')).toBeInTheDocument());
    expect(within(statsCard('Roles')).getByText('0')).toBeInTheDocument();
    expect(within(statsCard('Authorized Accounts')).getByText('0')).toBeInTheDocument();
    expect(screen.queryByText('Not supported')).toBeNull();
  });

  it.each([
    ['a single-admin contract', ISSUED_ASSET_CAPABILITIES, []],
    ['an AccessControl contract', ACCESS_CONTROL_CAPABILITIES, TWO_ENUMERATED_ROLES],
  ] as const)(
    'scenario #9 (INV-27): %s whose capabilities read fails shows errors with Retry on both cards',
    async (_, saved, roles) => {
      const mock = createMockService({
        capabilities: async () => {
          throw new Error('RPC request failed');
        },
        roles: [...roles],
      });
      const runtime = createRuntime(mock.service);
      h.selected = selectedContractState(runtime, undefined, saved);
      render(<Dashboard />, { wrapper: pageWrapper() });

      await waitFor(
        () => expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(2),
        { timeout: 15_000 }
      );
      expect(screen.getAllByText(/RPC request failed/)).toHaveLength(2);
      expect(screen.queryByText('Not supported')).toBeNull();
      expect(screen.queryByText('Configured in system')).toBeNull();
      expect(screen.queryByText('With active permissions')).toBeNull();
    },
    20_000
  );
});

// =============================================================================
// Role Changes page
// =============================================================================

describe('Role Changes page (INV-31, scenario #4)', () => {
  it.each([
    ['issued asset', ISSUED_ASSET_CAPABILITIES],
    ['named no-admin', NAMED_NO_ADMIN_CAPABILITIES],
  ])('%s: "History Not Available" and no table', async (_, capabilities) => {
    renderPage('changes', { capabilities });
    await waitFor(() =>
      expect(screen.getAllByText(/history not available/i).length).toBeGreaterThan(0)
    );
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/no role changes/i)).toBeNull();
  });
});
