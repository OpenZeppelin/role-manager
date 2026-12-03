/**
 * Fixtures and a mocked access-control service for the SF-2 (sac-admin-views) tests.
 *
 * The hooks and pages run for real over react-query; only the adapter's service, the selected
 * contract, the wallet and local storage are replaced. Each test file still declares its own
 * `vi.mock` calls (vitest hoists them per file); this module holds what those mocks return.
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi, type Mock } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

import type {
  AccessControlCapabilities,
  AccessControlService,
  AdminInfo,
  EnrichedRoleAssignment,
  NetworkConfig,
  OwnershipInfo,
  RoleAssignment,
} from '@openzeppelin/ui-types';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';
import type { ContractRecord } from '@/types/contracts';
import type { UseSelectedContractReturn } from '@/types/dashboard';

import { caps, EVM_SEPOLIA, ISSUED_ASSET_CAPABILITIES, STELLAR_TESTNET } from './capabilities';

export {
  caps,
  EVM_SEPOLIA,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NATIVE_ASSET_NOTE,
  STELLAR_TESTNET,
} from './capabilities';

// =============================================================================
// Addresses and capability shapes
// =============================================================================

export const CONTRACT_ADDRESS = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

/** The testnet USDC asset's admin is a contract address (spec, "Admin held by a contract"). */
export const CONTRACT_ADMIN = 'CCELIKMY7RQ3BQERWSOQHLIVYC5E3UHLTLDYIO2NVS5XGFEXYER5UWSB';

/** Mixed case on purpose: no view may re-case, checksum or trim it (INV-19). */
export const MIXED_CASE_ADMIN = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';

export const OTHER_ADMIN = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

export const VAULT_KEEPER_NAME = 'Vault Keeper';
export const VAULT_KEEPER_DESCRIPTION = 'Holds the vault keys and can rotate them.';

/** Another ecosystem's single-admin contract with its own admin text (scenario #7, INV-16). */
export const VAULT_KEEPER_CAPABILITIES = caps({
  hasSingleAdmin: true,
  hasOneStepAdminTransfer: true,
  labels: {
    contractType: 'Example Vault',
    adminName: VAULT_KEEPER_NAME,
    adminDescription: VAULT_KEEPER_DESCRIPTION,
  },
});

/** Every contract supported before this initiative is one of these (ui-types 3.6.0 shapes). */
export const OWNABLE_ONLY_CAPABILITIES = caps({ hasOwnable: true });
export const ACCESS_CONTROL_CAPABILITIES = caps({
  hasAccessControl: true,
  hasEnumerableRoles: true,
});
export const TWO_STEP_ADMIN_CAPABILITIES = caps({
  hasAccessControl: true,
  hasTwoStepAdmin: true,
  hasEnumerableRoles: true,
});

export const ISSUED_ADMIN_INFO: AdminInfo = {
  admin: CONTRACT_ADMIN,
  state: 'active',
  adminAddressKind: 'contract',
};

export const NO_ADMIN_INFO: AdminInfo = { admin: null };

export const MINTER = 'GCMINTERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
export const BURNER = 'GCBURNERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export const TWO_ENUMERATED_ROLES: RoleAssignment[] = [
  { role: { id: 'MINTER_ROLE', label: 'Minter' }, members: [MINTER] },
  { role: { id: 'BURNER_ROLE', label: 'Burner' }, members: [BURNER] },
];

export function enrich(roles: RoleAssignment[]): EnrichedRoleAssignment[] {
  return roles.map((r) => ({ role: r.role, members: r.members.map((address) => ({ address })) }));
}

// =============================================================================
// Mocked service and runtime
// =============================================================================

export interface MockServiceSetup {
  capabilities?: AccessControlCapabilities | (() => Promise<AccessControlCapabilities>);
  roles?: RoleAssignment[];
  ownership?: OwnershipInfo;
  /** A value, a function, or 'missing' to leave getAdminInfo off the service. */
  adminInfo?: AdminInfo | null | (() => Promise<AdminInfo>) | 'missing';
}

export interface MockService {
  service: AccessControlService;
  getCapabilities: Mock;
  getCurrentRoles: Mock;
  getCurrentRolesEnriched: Mock;
  getOwnership: Mock;
  getAdminInfo: Mock;
  grantRole: Mock;
  revokeRole: Mock;
  transferAdminRole: Mock;
  transferOwnership: Mock;
}

/**
 * An access-control service with the agreed adapter behaviour (spec U3, U6): reads for a
 * contract with no roles return an empty list and do not throw.
 */
export function createMockService(setup: MockServiceSetup = {}): MockService {
  const capabilities = setup.capabilities ?? ISSUED_ASSET_CAPABILITIES;
  const roles = setup.roles ?? [];
  const getCapabilities = vi.fn(
    typeof capabilities === 'function' ? capabilities : async () => capabilities
  );
  const getCurrentRoles = vi.fn(async () => roles);
  const getCurrentRolesEnriched = vi.fn(async () => enrich(roles));
  const getOwnership = vi.fn(async () => setup.ownership ?? { owner: null });
  const adminInfo = setup.adminInfo === undefined ? ISSUED_ADMIN_INFO : setup.adminInfo;
  const getAdminInfo = vi.fn(
    typeof adminInfo === 'function' ? adminInfo : async () => adminInfo as AdminInfo
  );
  const tx = async () => ({ id: 'tx-1' });
  const grantRole = vi.fn(tx);
  const revokeRole = vi.fn(tx);
  const transferAdminRole = vi.fn(tx);
  const transferOwnership = vi.fn(tx);

  const service: AccessControlService = {
    getCapabilities,
    getCurrentRoles,
    getCurrentRolesEnriched,
    getOwnership,
    grantRole,
    revokeRole,
    transferOwnership,
    transferAdminRole,
    exportSnapshot: vi.fn(async () => ({ roles: [], ownership: { owner: null } })),
    getHistory: vi.fn(async () => ({ items: [], pageInfo: { hasNextPage: false } })),
    ...(adminInfo === 'missing' ? {} : { getAdminInfo }),
  };

  return {
    service,
    getCapabilities,
    getCurrentRoles,
    getCurrentRolesEnriched,
    getOwnership,
    getAdminInfo,
    grantRole,
    revokeRole,
    transferAdminRole,
    transferOwnership,
  };
}

/** The runtime surface the read pages touch, with no explorer, relayer or wallet behaviour. */
export function createRuntime(
  service: AccessControlService,
  networkConfig: NetworkConfig = STELLAR_TESTNET
): RoleManagerRuntime {
  const runtime: Partial<RoleManagerRuntime> = {
    networkConfig,
    // The same mock functions, so call counts are read off the MockService
    accessControl: { ...service, networkConfig, dispose: () => undefined },
    explorer: {
      getExplorerUrl: () => null,
      getExplorerTxUrl: () => null,
    } as Partial<RoleManagerRuntime['explorer']> as RoleManagerRuntime['explorer'],
    relayer: {} as RoleManagerRuntime['relayer'],
  };
  return runtime as RoleManagerRuntime;
}

export function contractRecord(
  networkConfig: NetworkConfig = STELLAR_TESTNET,
  capabilities?: AccessControlCapabilities
): ContractRecord {
  return {
    id: `contract-${networkConfig.id}`,
    address: CONTRACT_ADDRESS,
    networkId: networkConfig.id,
    ecosystem: networkConfig.ecosystem,
    capabilities,
    lastAccessed: 0,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

/** What the mocked `useSelectedContract` returns for one selected, registered contract. */
export function selectedContractState(
  runtime: RoleManagerRuntime,
  networkConfig: NetworkConfig = STELLAR_TESTNET,
  savedCapabilities?: AccessControlCapabilities
): UseSelectedContractReturn {
  return {
    selectedContract: contractRecord(networkConfig, savedCapabilities),
    setSelectedContract: () => undefined,
    selectedNetwork: networkConfig,
    setSelectedNetwork: () => undefined,
    runtime,
    isRuntimeLoading: false,
    contracts: [],
    isContractsLoading: false,
    isContractRegistered: true,
    selectContractById: async () => undefined,
  };
}

// =============================================================================
// Rendering
// =============================================================================

export function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

export function createWrapper(queryClient: QueryClient, initialPath = '/') {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(MemoryRouter, { initialEntries: [initialPath] }, children)
    );
  };
}

/** A promise that never settles, for "pending forever" reads. */
export function never<T>(): Promise<T> {
  return new Promise<T>(() => {});
}

export { EVM_SEPOLIA as EVM_NETWORK, STELLAR_TESTNET as STELLAR_NETWORK };
