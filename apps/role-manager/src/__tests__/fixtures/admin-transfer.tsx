/**
 * Fixtures for the SF-3 (sac-admin-transfer) tests.
 *
 * Builds on the SF-2 fixtures: the hooks, dialog and pages run for real over react-query, and
 * only the adapter's service, the selected contract, the wallet and the address field's
 * renderer are replaced. Each test file still declares its own `vi.mock` calls.
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
/* eslint-disable react-refresh/only-export-components -- test fixtures, never hot-reloaded */
import { vi, type Mock } from 'vitest';
import { useController, type Control, type FieldValues, type Path } from 'react-hook-form';

import type {
  AccessControlService,
  AdminInfo,
  ExpirationMetadata,
  NetworkConfig,
} from '@openzeppelin/ui-types';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';

import {
  createMockService,
  createRuntime,
  STELLAR_TESTNET,
  type MockService,
  type MockServiceSetup,
} from './admin-views';

// =============================================================================
// Addresses
// =============================================================================

/** The current admin, an account a wallet can hold (56 characters). */
export const ADMIN_WALLET = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
/** The address the admin is transferred to (56 characters). */
export const NEW_ADMIN = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
/** A wallet that is neither. */
export const BYSTANDER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
/** Another ecosystem's shapes (42 characters, mixed case). */
export const HEX_ADMIN = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
export const HEX_NEW_ADMIN = '0x1111111111111111111111111111111111111111';

export const ACCOUNT_ADMIN_INFO: AdminInfo = {
  admin: ADMIN_WALLET,
  state: 'active',
  adminAddressKind: 'account',
};

/** The adapter's real wallet-rejection text (adapter-stellar, eoa path). */
export const USER_REJECTION_MESSAGE = 'Transaction was rejected by user';

/**
 * What the mocked adapter's `addressing.isValidAddress` accepts. The app never parses an
 * address itself; this stands in for the adapter.
 */
export function isAdapterValidAddress(value: string): boolean {
  return /^[GC][A-Z2-7]{55}$/.test(value) || /^0x[0-9a-fA-F]{40}$/.test(value);
}

// =============================================================================
// Service and runtime
// =============================================================================

export interface TransferServiceSetup extends MockServiceSetup {
  /** A value, a function, or omitted to leave getExpirationMetadata off the service. */
  expiration?: ExpirationMetadata | (() => Promise<ExpirationMetadata>);
}

export interface TransferService extends MockService {
  /** Present on the service only when `expiration` was given. */
  getExpirationMetadata: Mock;
}

export const NO_EXPIRATION: ExpirationMetadata = { mode: 'none' };

/** The SF-2 mock service, plus an optional `getExpirationMetadata`. */
export function createTransferService(setup: TransferServiceSetup = {}): TransferService {
  const mock = createMockService({ adminInfo: ACCOUNT_ADMIN_INFO, ...setup });
  const { expiration } = setup;
  const getExpirationMetadata = vi.fn(
    typeof expiration === 'function' ? expiration : async () => expiration as ExpirationMetadata
  );
  const service: AccessControlService =
    expiration === undefined ? mock.service : { ...mock.service, getExpirationMetadata };
  return { ...mock, service, getExpirationMetadata };
}

/** A runtime whose adapter validates addresses and may link transactions to an explorer. */
export function createTransferRuntime(
  service: AccessControlService,
  networkConfig: NetworkConfig = STELLAR_TESTNET,
  options: { txUrl?: (id: string) => string | null } = {}
): RoleManagerRuntime {
  const runtime = createRuntime(service, networkConfig);
  return {
    ...runtime,
    addressing: { isValidAddress: isAdapterValidAddress },
    explorer: {
      getExplorerUrl: () => null,
      getExplorerTxUrl: options.txUrl ?? (() => null),
    },
  } as Partial<RoleManagerRuntime> as RoleManagerRuntime;
}

// =============================================================================
// Address field stand-in
// =============================================================================

interface AddressFieldStubProps<T extends FieldValues> {
  id: string;
  name: Path<T>;
  label: string;
  control: Control<T>;
  addressing?: { isValidAddress: (value: string) => boolean };
  validation?: { required?: boolean };
}

/**
 * Stand-in for `AddressFieldWithResolvedPreview`, whose real renderer pulls in the form
 * renderer and its CSS. Keeps the contract the dialog relies on: a labelled text input bound
 * to the form, required, valid only when the adapter's `addressing` says so, with the error
 * reported through `formState.errors`.
 */
export function AddressFieldStub<T extends FieldValues>({
  id,
  name,
  label,
  control,
  addressing,
  validation,
}: AddressFieldStubProps<T>) {
  const { field, fieldState } = useController({
    name,
    control,
    rules: {
      required: validation?.required ? 'Address is required' : false,
      validate: (value: string) =>
        !addressing || addressing.isValidAddress(value) || 'Invalid address',
    },
  });
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="text" {...field} />
      {fieldState.error && <p data-testid="address-error">{fieldState.error.message}</p>}
    </div>
  );
}

// =============================================================================
// Async helpers
// =============================================================================

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

/** A promise settled by the test, for "the wallet is open" and "the read is in flight". */
export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
