/**
 * SF-2 (sac-admin-views): the snapshot export for single-admin and no-admin contracts.
 * INV-30 (the file carries the admin, or the export fails), INV-13 (a standard contract's file
 * is byte-for-byte what it was before SF-2), INV-25 (no admin read for other contracts).
 * Scenario #6. The downloaded bytes are read from the Blob handed to URL.createObjectURL.
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdminInfo } from '@openzeppelin/ui-types';

import {
  ACCESS_CONTROL_CAPABILITIES,
  CONTRACT_ADDRESS,
  CONTRACT_ADMIN,
  createMockService,
  createQueryClient,
  createRuntime,
  createWrapper,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NO_ADMIN_INFO,
  TWO_ENUMERATED_ROLES,
  type MockServiceSetup,
} from '../../__tests__/fixtures/admin-views';
import { ADMIN_UNREADABLE_MESSAGE } from '../../constants/roles';
import { useExportSnapshot, type AccessSnapshot } from '../useAccessControlMutations';

const NOW = new Date('2026-12-03T12:00:00.000Z');
const OWNER = 'GOWNER0000000000000000000000000000000000000000000000000';

let downloads: Blob[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  downloads = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
    if (blob instanceof Blob) downloads.push(blob);
    return 'blob:snapshot';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function exportWith(setup: MockServiceSetup) {
  const mock = createMockService(setup);
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const { result } = renderHook(
    () =>
      useExportSnapshot(createRuntime(mock.service), CONTRACT_ADDRESS, {
        networkId: 'stellar-testnet',
        networkName: 'Stellar Testnet',
        label: 'Test Asset',
        onSuccess,
        onError,
      }),
    { wrapper: createWrapper(createQueryClient()) }
  );
  await act(async () => {
    await result.current.exportSnapshot();
  });
  return { mock, onSuccess, onError, result };
}

async function downloadedFile(): Promise<{ text: string; json: AccessSnapshot }> {
  expect(downloads).toHaveLength(1);
  const text = await downloads[0].text();
  return { text, json: JSON.parse(text) };
}

describe('INV-30: a single-admin contract’s file carries the admin (scenario #6)', () => {
  it('admin, state and kind as the adapter returned them, and hasSingleAdmin: true', async () => {
    const { mock, onSuccess } = await exportWith({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: { admin: CONTRACT_ADMIN, state: 'active', adminAddressKind: 'contract' },
    });
    const { json } = await downloadedFile();

    expect(json.admin).toEqual({
      admin: CONTRACT_ADMIN,
      state: 'active',
      adminAddressKind: 'contract',
    });
    expect(json.capabilities.hasSingleAdmin).toBe(true);
    expect(json.roles).toEqual([]);
    expect(mock.getAdminInfo).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0]).toEqual(json);
  });

  it('no kind key when the adapter omits it', async () => {
    await exportWith({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo: { admin: CONTRACT_ADMIN },
    });
    const { json } = await downloadedFile();
    expect(json.admin).toEqual({ admin: CONTRACT_ADMIN });
    expect(Object.keys(json.admin ?? {})).toEqual(['admin']);
  });

  it('a single admin that reads { admin: null } is written as admin: null', async () => {
    await exportWith({ capabilities: ISSUED_ASSET_CAPABILITIES, adminInfo: NO_ADMIN_INFO });
    const { json } = await downloadedFile();
    expect(json.admin).toEqual({ admin: null });
  });

  it('adapter labels are written to the file as given (INV-18, revised by the review)', async () => {
    await exportWith({ capabilities: ISSUED_ASSET_CAPABILITIES });
    const { json } = await downloadedFile();
    expect(json.capabilities.labels).toEqual(ISSUED_ASSET_CAPABILITIES.labels);
  });
});

describe('INV-30: an unreadable admin fails the export; nothing is downloaded', () => {
  it.each<[string, MockServiceSetup['adminInfo'], string | RegExp]>([
    [
      'getAdminInfo rejects',
      async (): Promise<AdminInfo> => {
        throw new Error('RPC request failed');
      },
      'RPC request failed',
    ],
    ['the service has no getAdminInfo', 'missing', ADMIN_UNREADABLE_MESSAGE],
    ['getAdminInfo resolves to nothing', null, ADMIN_UNREADABLE_MESSAGE],
  ])('%s', async (_, adminInfo, message) => {
    const { onSuccess, onError, result } = await exportWith({
      capabilities: ISSUED_ASSET_CAPABILITIES,
      adminInfo,
    });
    expect(downloads).toHaveLength(0);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe(message);
    expect(result.current.isExporting).toBe(false);
  });
});

describe('INV-13, INV-30: other contracts’ files are unchanged', () => {
  it('a standard contract: no admin read, and exactly the pre-SF-2 bytes', async () => {
    const { mock } = await exportWith({
      capabilities: ACCESS_CONTROL_CAPABILITIES,
      roles: TWO_ENUMERATED_ROLES,
      ownership: { owner: OWNER },
    });
    const { text } = await downloadedFile();

    // Written from the export code before SF-2 (commit d2657b0): same keys, order and values
    const beforeSf2 = JSON.stringify(
      {
        version: '1.0',
        exportedAt: NOW.toISOString(),
        contract: {
          address: CONTRACT_ADDRESS,
          label: 'Test Asset',
          networkId: 'stellar-testnet',
          networkName: 'Stellar Testnet',
        },
        capabilities: { hasAccessControl: true, hasOwnable: false, hasEnumerableRoles: true },
        roles: [
          {
            roleId: 'MINTER_ROLE',
            roleName: 'Minter',
            members: [TWO_ENUMERATED_ROLES[0].members[0]],
          },
          {
            roleId: 'BURNER_ROLE',
            roleName: 'Burner',
            members: [TWO_ENUMERATED_ROLES[1].members[0]],
          },
        ],
        ownership: { owner: OWNER },
      },
      null,
      2
    );
    expect(text).toBe(beforeSf2);
    expect(text).not.toContain('hasSingleAdmin');
    expect(text).not.toContain('"admin"');
    expect(mock.getAdminInfo).not.toHaveBeenCalled();
  });

  it('a named no-admin contract exports empty roles and admin: null (revised by the review)', async () => {
    const { mock, onSuccess } = await exportWith({ capabilities: NAMED_NO_ADMIN_CAPABILITIES });
    const { json } = await downloadedFile();
    expect(json.roles).toEqual([]);
    expect(json.admin).toEqual({ admin: null });
    expect(json.capabilities.hasSingleAdmin).toBe(false);
    expect(mock.getAdminInfo).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('the export’s own capabilities read decides, not hook state', async () => {
    let calls = 0;
    const { mock } = await exportWith({
      capabilities: async () => {
        calls += 1;
        return ISSUED_ASSET_CAPABILITIES;
      },
    });
    expect(calls).toBe(1);
    expect(mock.getAdminInfo).toHaveBeenCalledTimes(1);
  });
});
