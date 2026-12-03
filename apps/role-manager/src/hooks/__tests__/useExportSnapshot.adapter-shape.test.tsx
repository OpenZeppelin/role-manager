/**
 * SF-2 (sac-admin-views), review punch-list: the downloaded snapshot carries what the adapter
 * reported. The admin block is the adapter's AdminInfo (ui-types `AccessSnapshot.admin`), with
 * its `state`; the single-admin capability fields and labels are written as given; and a
 * contract the adapter names with nothing to manage is written as `admin: { admin: null }`
 * instead of leaving the admin out. Keyed off capabilities only (INV-16).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/06-review-fixes.md)
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AccessControlCapabilities,
  AccessSnapshot as AdapterAccessSnapshot,
  AdminInfo,
  NetworkConfig,
} from '@openzeppelin/ui-types';

import {
  ACCESS_CONTROL_CAPABILITIES,
  caps,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  EVM_SEPOLIA,
  ISSUED_ADMIN_INFO,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NO_ADMIN_INFO,
  OTHER_ADMIN,
  OWNABLE_ONLY_CAPABILITIES,
  STELLAR_TESTNET,
  TWO_ENUMERATED_ROLES,
  TWO_STEP_ADMIN_CAPABILITIES,
  VAULT_KEEPER_CAPABILITIES,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import { useExportSnapshot, type AccessSnapshot } from '../useAccessControlMutations';

let downloads: Blob[] = [];

beforeEach(() => {
  downloads = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
    if (blob instanceof Blob) downloads.push(blob);
    return 'blob:snapshot';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function exportFile(
  setup: MockServiceSetup,
  network: NetworkConfig = STELLAR_TESTNET
): Promise<{ json: AccessSnapshot; text: string; mock: ReturnType<typeof createMockService> }> {
  const mock = createMockService(setup);
  const { result } = renderHook(
    () =>
      useExportSnapshot(createRuntime(mock.service, network), CONTRACT_ADDRESS, {
        networkId: network.id,
        networkName: network.name,
      }),
    { wrapper: createWrapper(createQueryClient()) }
  );
  await act(async () => {
    await result.current.exportSnapshot();
  });
  expect(result.current.error).toBeNull();
  expect(downloads).toHaveLength(1);
  const text = await downloads[0].text();
  return { json: JSON.parse(text), text, mock };
}

describe('the admin block is the adapter’s AdminInfo', () => {
  it('issued asset: admin, state and kind exactly as getAdminInfo returned them', async () => {
    const { json } = await exportFile({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: ISSUED_ADMIN_INFO,
    });
    expect(json.admin).toEqual({
      admin: CONTRACT_ADMIN,
      state: 'active',
      adminAddressKind: 'contract',
    });
  });

  it.each<[string, AdminInfo]>([
    ['state only', { admin: OTHER_ADMIN, state: 'active' }],
    ['kind only', { admin: OTHER_ADMIN, adminAddressKind: 'account' }],
    ['neither', { admin: OTHER_ADMIN }],
    ['no admin, no state', NO_ADMIN_INFO],
    ['no admin, renounced', { admin: null, state: 'renounced' }],
  ])('optional fields are written exactly when the adapter sent them: %s', async (_, adminInfo) => {
    const { json } = await exportFile({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo });
    expect(json.admin).toEqual(adminInfo);
    expect(Object.keys(json.admin ?? {}).sort()).toEqual(Object.keys(adminInfo).sort());
  });

  it('the file’s admin fits the ui-types AccessSnapshot.admin shape', async () => {
    const { json } = await exportFile({ capabilities: ISSUED_ASSET_CAPABILITIES });
    // Compile-time: the app's admin block is assignable to the agreed upstream field
    const upstream: AdapterAccessSnapshot['admin'] = json.admin;
    expect(upstream).toBeDefined();
  });
});

describe('a named contract with nothing to manage carries admin: null', () => {
  it.each([
    ['default network', STELLAR_TESTNET],
    ['another ecosystem’s network', EVM_SEPOLIA],
  ])(
    'native-asset shape (%s): the admin block is present and null, with no admin read',
    async (_, network) => {
      const { json, mock } = await exportFile(
        { capabilities: NAMED_NO_ADMIN_CAPABILITIES },
        network
      );
      expect(json).toHaveProperty('admin');
      expect(json.admin).toEqual({ admin: null });
      expect(json.roles).toEqual([]);
      expect(json.capabilities.hasSingleAdmin).toBe(false);
      expect(json.capabilities.hasOneStepAdminTransfer).toBe(false);
      expect(json.capabilities.labels).toEqual({ contractType: 'Stellar Asset Contract' });
      expect(mock.getAdminInfo).not.toHaveBeenCalled();
    }
  );

  it('hasSingleAdmin: false beside another access model writes no admin block', async () => {
    const { json, mock } = await exportFile({
      capabilities: caps({ ...ACCESS_CONTROL_CAPABILITIES, hasSingleAdmin: false }),
      roles: TWO_ENUMERATED_ROLES,
    });
    expect(json).not.toHaveProperty('admin');
    expect(json.capabilities.hasSingleAdmin).toBe(false);
    expect(mock.getAdminInfo).not.toHaveBeenCalled();
  });
});

describe('the capability fields are written as the adapter reported them', () => {
  it.each<[string, AccessControlCapabilities]>([
    ['issued asset', ISSUED_ASSET_CAPABILITIES],
    ['another adapter’s single-admin contract', VAULT_KEEPER_CAPABILITIES],
    ['named, no admin', NAMED_NO_ADMIN_CAPABILITIES],
    ['flags without labels', caps({ hasSingleAdmin: true, hasOneStepAdminTransfer: true })],
    ['single admin, transfer flag not stated', caps({ hasSingleAdmin: true })],
    [
      'single admin, no one-step transfer',
      caps({ hasSingleAdmin: true, hasOneStepAdminTransfer: false }),
    ],
  ])('%s', async (_, capabilities) => {
    const { json } = await exportFile({ capabilities });
    for (const key of ['hasSingleAdmin', 'hasOneStepAdminTransfer', 'labels'] as const) {
      if (capabilities[key] === undefined) {
        expect(json.capabilities).not.toHaveProperty(key);
      } else {
        expect(json.capabilities[key]).toEqual(capabilities[key]);
      }
    }
  });

  it('labels are JSON string values, markup included (INV-18)', async () => {
    const markup = '<img src=x onerror=alert(1)>';
    const { json } = await exportFile({
      capabilities: caps({ hasSingleAdmin: true, labels: { adminName: markup } }),
    });
    expect(json.capabilities.labels?.adminName).toBe(markup);
  });
});

describe('contracts whose adapter states none of the new fields are unchanged (INV-13)', () => {
  it.each<[string, AccessControlCapabilities]>([
    ['Ownable', OWNABLE_ONLY_CAPABILITIES],
    ['AccessControl', ACCESS_CONTROL_CAPABILITIES],
    ['two-step admin', TWO_STEP_ADMIN_CAPABILITIES],
  ])('%s: no admin block, no new capability key, no admin read', async (_, capabilities) => {
    const { json, mock } = await exportFile({ capabilities, roles: TWO_ENUMERATED_ROLES });
    expect(Object.keys(json)).toEqual([
      'version',
      'exportedAt',
      'contract',
      'capabilities',
      'roles',
      'ownership',
    ]);
    expect(Object.keys(json.capabilities)).toEqual([
      'hasAccessControl',
      'hasOwnable',
      'hasEnumerableRoles',
    ]);
    expect(mock.getAdminInfo).not.toHaveBeenCalled();
  });
});
