/**
 * SF-2 (sac-admin-views), review punch-list: on the Roles page of a contract whose only access
 * model is a single admin, nothing speaks of an owner, the Security Notice names the admin with
 * the adapter's text, and the adapter-named role offers no Edit. Every other contract keeps
 * today's Edit button (INV-13), and its notice shows the Owner privileges paragraph only when
 * the contract has `hasOwnable` (decision 2026-12-03, SF-2 OQ-5). Keyed off capabilities and
 * labels only (INV-16).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/06-review-fixes.md)
 */
import 'fake-indexeddb/auto';

import { render, screen, waitFor, within } from '@testing-library/react';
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
  EVM_SEPOLIA,
  ISSUED_ADMIN_INFO,
  ISSUED_ASSET_CAPABILITIES,
  OWNABLE_ONLY_CAPABILITIES,
  selectedContractState,
  TWO_ENUMERATED_ROLES,
  TWO_STEP_ADMIN_CAPABILITIES,
  VAULT_KEEPER_CAPABILITIES,
  VAULT_KEEPER_DESCRIPTION,
  VAULT_KEEPER_NAME,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import { ADMIN_ROLE_NAME, SINGLE_ADMIN_ROLE_DESCRIPTION } from '../../constants/roles';
import { Roles } from '../Roles';

// =============================================================================
// Mocks (edges only), as in single-admin-pages.test.tsx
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

const OWNER = 'GOWNER0000000000000000000000000000000000000000000000000';

function renderRoles(
  setup: MockServiceSetup,
  network = undefined as typeof EVM_SEPOLIA | undefined
) {
  const mock = createMockService(setup);
  const runtime = createRuntime(mock.service, network);
  const saved = typeof setup.capabilities === 'object' ? setup.capabilities : undefined;
  h.selected = selectedContractState(runtime, network, saved);
  const Inner = createWrapper(createQueryClient());
  return render(<Roles />, {
    wrapper: ({ children }) => (
      <Inner>
        <TooltipProvider>{children}</TooltipProvider>
      </Inner>
    ),
  });
}

async function waitForRolesContent(): Promise<void> {
  await waitFor(() => expect(screen.getByText(/Assigned Accounts \(/)).toBeInTheDocument());
}

function securityNotice(): HTMLElement {
  const notice = screen.getByText('Security Notice').closest('[role="alert"]');
  expect(notice).not.toBeNull();
  return notice as HTMLElement;
}

beforeEach(() => {
  h.wallet = { address: undefined, isConnected: false };
});

afterEach(() => {
  vi.clearAllMocks();
});

// =============================================================================
// Single-admin contracts
// =============================================================================

/** Same capabilities and admin, two ecosystems: the page may not differ (INV-16). */
const NETWORKS = [
  ['default network', undefined],
  ['another ecosystem’s network', EVM_SEPOLIA],
] as const;

const SINGLE_ADMIN_SHAPES: Array<[string, AccessControlCapabilities, string, string]> = [
  [
    'issued asset (adapter labels)',
    ISSUED_ASSET_CAPABILITIES,
    'Asset Admin',
    'Can mint, claw back, authorize balances and change the admin.',
  ],
  [
    'another adapter’s labels',
    VAULT_KEEPER_CAPABILITIES,
    VAULT_KEEPER_NAME,
    VAULT_KEEPER_DESCRIPTION,
  ],
  [
    'flags without labels (app fallbacks)',
    caps({ hasSingleAdmin: true, hasOneStepAdminTransfer: true }),
    ADMIN_ROLE_NAME,
    SINGLE_ADMIN_ROLE_DESCRIPTION,
  ],
  [
    'single admin without a transfer capability',
    caps({ hasSingleAdmin: true, labels: { adminName: VAULT_KEEPER_NAME } }),
    VAULT_KEEPER_NAME,
    SINGLE_ADMIN_ROLE_DESCRIPTION,
  ],
];

describe.each(NETWORKS)('Roles page of a single-admin contract (%s)', (_, network) => {
  describe.each(SINGLE_ADMIN_SHAPES)('%s', (_shape, capabilities, name, description) => {
    it.each([
      ['no wallet', undefined],
      ['the admin’s own wallet', CONTRACT_ADMIN],
    ])('says nothing about an owner (%s)', async (_w, wallet) => {
      h.wallet = { address: wallet, isConnected: wallet !== undefined };
      const { container } = renderRoles({ capabilities, adminInfo: ISSUED_ADMIN_INFO }, network);
      await waitForRolesContent();

      expect(container.textContent).not.toMatch(/owner/i);
      for (const element of container.querySelectorAll('[aria-label], [title]')) {
        expect(element.getAttribute('aria-label') ?? '').not.toMatch(/owner/i);
        expect(element.getAttribute('title') ?? '').not.toMatch(/owner/i);
      }
    });

    it('the Security Notice names the admin with the resolved name and description', async () => {
      renderRoles({ capabilities, adminInfo: ISSUED_ADMIN_INFO }, network);
      await waitForRolesContent();

      const notice = securityNotice();
      expect(within(notice).getByText(`${name} privileges:`)).toBeInTheDocument();
      expect(notice.textContent).toContain(description);
      expect(notice.textContent).not.toMatch(/role assignments|revocations/i);
    });

    it('the admin role offers no Edit', async () => {
      h.wallet = { address: CONTRACT_ADMIN, isConnected: true };
      renderRoles({ capabilities, adminInfo: ISSUED_ADMIN_INFO }, network);
      await waitForRolesContent();

      expect(screen.queryByRole('button', { name: /^edit/i })).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});

it('adapter text in the Security Notice is rendered as text (INV-18)', async () => {
  const markup = '<img src=x onerror=alert(1)>';
  const { container } = renderRoles({
    capabilities: caps({
      hasSingleAdmin: true,
      labels: { adminName: markup, adminDescription: `${markup} description` },
    }),
    adminInfo: ISSUED_ADMIN_INFO,
  });
  await waitForRolesContent();

  expect(within(securityNotice()).getByText(`${markup} privileges:`)).toBeInTheDocument();
  expect(container.querySelector('img')).toBeNull();
});

// =============================================================================
// Every other contract: today's Edit button (INV-13); the Owner privileges paragraph only for a
// contract with an owner (decision 2026-12-03, SF-2 OQ-5)
// =============================================================================

const ROLE_ASSIGNMENTS_SENTENCE =
  'All role assignments and revocations require an on-chain transaction and must be confirmed ' +
  'in your connected wallet. These actions cannot be undone without another transaction.';
const OWNER_PRIVILEGES_SENTENCE =
  'The Owner role has full control over this contract, including the ability to transfer ' +
  'ownership and manage all other roles. Transfer ownership with caution.';

describe('Roles page of a standard contract', () => {
  const OWNABLE_SHAPES: Array<[string, MockServiceSetup]> = [
    ['Ownable', { capabilities: OWNABLE_ONLY_CAPABILITIES, ownership: { owner: OWNER } }],
    [
      'AccessControl and Ownable',
      {
        capabilities: caps({ ...ACCESS_CONTROL_CAPABILITIES, hasOwnable: true }),
        roles: TWO_ENUMERATED_ROLES,
        ownership: { owner: OWNER },
      },
    ],
  ];

  const NOT_OWNABLE_SHAPES: Array<[string, MockServiceSetup]> = [
    ['AccessControl', { capabilities: ACCESS_CONTROL_CAPABILITIES, roles: TWO_ENUMERATED_ROLES }],
    [
      'two-step admin',
      { capabilities: TWO_STEP_ADMIN_CAPABILITIES, roles: [], adminInfo: ISSUED_ADMIN_INFO },
    ],
    [
      'AccessControl with a single admin and adapter labels alongside',
      {
        capabilities: caps({
          ...ACCESS_CONTROL_CAPABILITIES,
          hasSingleAdmin: true,
          labels: { adminName: VAULT_KEEPER_NAME, adminDescription: VAULT_KEEPER_DESCRIPTION },
        }),
        roles: TWO_ENUMERATED_ROLES,
        adminInfo: ISSUED_ADMIN_INFO,
      },
    ],
  ];

  it.each(OWNABLE_SHAPES)(
    '%s: today’s notice, Owner privileges included, and the Edit button',
    async (_, setup) => {
      renderRoles(setup);
      await waitForRolesContent();

      const notice = securityNotice();
      expect(within(notice).getByText('Owner privileges:')).toBeInTheDocument();
      expect(notice.textContent).toBe(
        `Security Notice${ROLE_ASSIGNMENTS_SENTENCE}Owner privileges: ${OWNER_PRIVILEGES_SENTENCE}`
      );
      expect(screen.getByRole('button', { name: 'Edit role' })).toBeInTheDocument();
    }
  );

  it.each(NOT_OWNABLE_SHAPES)(
    '%s: the role-assignments notice without Owner privileges, and the Edit button',
    async (_, setup) => {
      renderRoles(setup);
      await waitForRolesContent();

      const notice = securityNotice();
      expect(notice.textContent).toBe(`Security Notice${ROLE_ASSIGNMENTS_SENTENCE}`);
      expect(notice.textContent).not.toMatch(/owner/i);
      expect(screen.getByRole('button', { name: 'Edit role' })).toBeInTheDocument();
    }
  );
});
