/**
 * SF-1 sac-recognition: the Add Contract flow after capabilities resolve.
 *
 * The form, the runtime, the schema loader, the access-control service and storage are mocked;
 * the dialog, the gate (`isContractSupported`) and every result state are real. Every test
 * names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities, NetworkConfig } from '@openzeppelin/ui-types';

import {
  caps,
  EVM_SEPOLIA,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NATIVE_ASSET_NOTE,
  NOTHING_DETECTED_CAPABILITIES,
  OTHER_ECOSYSTEM_CAPABILITIES,
  STELLAR_TESTNET,
} from '../../../__tests__/fixtures/capabilities';
import { AddContractDialog } from '../AddContractDialog';

const mocks = vi.hoisted(() => {
  const getCapabilities = vi.fn();
  const registerContract = vi.fn();
  const service = { getCapabilities, registerContract };
  const runtime = { explorer: { getExplorerUrl: () => null } };
  const load = vi.fn();
  const schemaLoader = { load, reset: vi.fn(), error: null, isLoading: false };
  const addOrUpdateWithSchema = vi.fn();
  const saveAlias = vi.fn();
  /** Network the stubbed form submits with; set per test. */
  const formState: { network: unknown } = { network: null };
  return {
    getCapabilities,
    registerContract,
    service,
    runtime,
    load,
    schemaLoader,
    addOrUpdateWithSchema,
    saveAlias,
    formState,
  };
});

vi.mock('@/hooks', async () => {
  const { isContractSupported } = await vi.importActual<
    typeof import('@/hooks/useContractCapabilities')
  >('@/hooks/useContractCapabilities');
  return {
    isContractSupported,
    useNetworkAdapter: (network: unknown) => ({
      runtime: network ? mocks.runtime : null,
      isLoading: false,
    }),
    useContractSchemaLoader: () => mocks.schemaLoader,
    useAccessControlService: (runtime: unknown) => ({
      service: runtime ? mocks.service : null,
      isReady: Boolean(runtime),
    }),
  };
});

vi.mock('@/hooks/useSelectedContract', () => ({
  useSelectedContract: () => ({ selectedNetwork: null }),
}));

vi.mock('@/core/storage/RecentContractsStorage', () => ({
  recentContractsStorage: { addOrUpdateWithSchema: mocks.addOrUpdateWithSchema },
}));

vi.mock('@/core/storage/aliasStorage', () => ({
  useAliasStorage: () => ({ save: mocks.saveAlias }),
}));

vi.mock('../../Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

// The form has its own tests; here it only submits a fixed contract on the chosen network.
vi.mock('../AddContractForm', () => ({
  AddContractForm: ({
    onSubmit,
  }: {
    onSubmit: (
      data: { name: string; address: string; networkId: string },
      network: unknown
    ) => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        const network = mocks.formState.network as { id: string };
        onSubmit({ name: 'My Contract', address: ADDRESS, networkId: network.id }, network);
      }}
    >
      Submit stub form
    </button>
  ),
}));

const ADDRESS = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const SCHEMA_RESULT = {
  schema: { name: 'Token', ecosystem: 'stellar', functions: [], events: [] },
  source: 'fetched',
};

function setup(
  capabilities: AccessControlCapabilities | Error,
  network: NetworkConfig = STELLAR_TESTNET
) {
  mocks.formState.network = network;
  if (capabilities instanceof Error) {
    mocks.getCapabilities.mockRejectedValue(capabilities);
  } else {
    mocks.getCapabilities.mockResolvedValue(capabilities);
  }
  const onContractAdded = vi.fn();
  const utils = render(
    <TooltipProvider>
      <AddContractDialog open onOpenChange={vi.fn()} onContractAdded={onContractAdded} />
    </TooltipProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Submit stub form' }));
  return { ...utils, onContractAdded };
}

const title = (name: string) => screen.findByRole('heading', { name });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockResolvedValue(SCHEMA_RESULT);
  mocks.addOrUpdateWithSchema.mockResolvedValue('record-1');
  mocks.saveAlias.mockResolvedValue(undefined);
});

describe('AddContractDialog — supported shapes (INV-17, INV-18)', () => {
  it('issued asset ends at "Contract Added", shows the adapter badges, saves once unchanged', async () => {
    setup(ISSUED_ASSET_CAPABILITIES);
    expect(await title('Contract Added')).toBeInTheDocument();
    expect(screen.getByText('Stellar Asset Contract')).toBeInTheDocument();
    expect(screen.getByText('One-Step Admin Transfer')).toBeInTheDocument();
    expect(screen.queryByText('Ownable')).not.toBeInTheDocument();
    expect(screen.queryByText('AccessControl')).not.toBeInTheDocument();
    expect(screen.queryByText('Contract Not Supported')).not.toBeInTheDocument();

    expect(mocks.addOrUpdateWithSchema).toHaveBeenCalledOnce();
    const [input] = mocks.addOrUpdateWithSchema.mock.calls[0];
    expect(input.capabilities).toEqual(ISSUED_ASSET_CAPABILITIES);
    expect(input.capabilities.labels).toEqual(ISSUED_ASSET_CAPABILITIES.labels);
  });

  it('named-no-admin (INV-7) ends at "Contract Added" with the type badge and the note, saved', async () => {
    setup(NAMED_NO_ADMIN_CAPABILITIES);
    expect(await title('Contract Added')).toBeInTheDocument();
    expect(screen.getByText('Stellar Asset Contract')).toBeInTheDocument();
    expect(screen.getByText(NATIVE_ASSET_NOTE)).toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).toHaveBeenCalledOnce();
    expect(mocks.addOrUpdateWithSchema.mock.calls[0][0].capabilities).toEqual(
      NAMED_NO_ADMIN_CAPABILITIES
    );
  });

  it('existing Ownable contract still ends at "Contract Added" (INV-11)', async () => {
    setup(caps({ hasOwnable: true }));
    expect(await title('Contract Added')).toBeInTheDocument();
    expect(screen.getByText('Ownable')).toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).toHaveBeenCalledOnce();
  });
});

describe('AddContractDialog — rejected shapes (INV-17, INV-18)', () => {
  it('nothing detected ends at "Contract Not Supported" and saves nothing', async () => {
    setup(NOTHING_DETECTED_CAPABILITIES);
    expect(await title('Contract Not Supported')).toBeInTheDocument();
    expect(screen.queryByText('Contract added successfully!')).not.toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).not.toHaveBeenCalled();
  });

  it('scenario #6: every flag false and no contractType ends unsupported, even with features', async () => {
    setup(
      caps({ hasOneStepAdminTransfer: true, labels: { features: ['One-Step Admin Transfer'] } })
    );
    expect(await title('Contract Not Supported')).toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).not.toHaveBeenCalled();
  });

  it('"Try Different Contract" returns to the form with the detected capabilities cleared', async () => {
    setup(NOTHING_DETECTED_CAPABILITIES);
    await title('Contract Not Supported');
    fireEvent.click(screen.getByRole('button', { name: 'Try Different Contract' }));
    expect(await title('Add Contract')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit stub form' })).toBeInTheDocument();
    expect(screen.queryByText('Detected Capabilities')).not.toBeInTheDocument();
  });
});

describe('AddContractDialog — ecosystem agnostic (INV-14, scenario #5, SC-008)', () => {
  it('another ecosystem’s single-admin contract is accepted and shows its own label', async () => {
    setup(OTHER_ECOSYSTEM_CAPABILITIES, EVM_SEPOLIA);
    expect(await title('Contract Added')).toBeInTheDocument();
    expect(screen.getByText('Example Vault')).toBeInTheDocument();
    expect(screen.getByText('Instant Handover')).toBeInTheDocument();
    expect(screen.queryByText('Stellar Asset Contract')).not.toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema.mock.calls[0][0].ecosystem).toBe('evm');
  });

  it('the same capabilities give the same summary on a Stellar and an EVM network', async () => {
    const summaryText = async (network: NetworkConfig): Promise<string> => {
      const { unmount } = setup(ISSUED_ASSET_CAPABILITIES, network);
      await title('Contract Added');
      const text = screen.getByText('Access Control Features').parentElement?.textContent ?? '';
      unmount();
      return text;
    };
    const stellar = await summaryText(STELLAR_TESTNET);
    const evm = await summaryText(EVM_SEPOLIA);
    expect(stellar).toContain('Stellar Asset Contract');
    expect(evm).toBe(stellar);
  });
});

describe('AddContractDialog — a failed read is never "not supported" (INV-22)', () => {
  it('getCapabilities rejects → error step with retry, nothing saved', async () => {
    setup(new Error('RPC unavailable'));
    expect(await title('Failed to Load Contract')).toBeInTheDocument();
    expect(screen.getByText('RPC unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeInTheDocument();
    expect(screen.queryByText('Contract Not Supported')).not.toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).not.toHaveBeenCalled();
  });

  it('schema load returns null → error step, capabilities never read, nothing saved', async () => {
    mocks.load.mockResolvedValue(null);
    setup(ISSUED_ASSET_CAPABILITIES);
    expect(await title('Failed to Load Contract')).toBeInTheDocument();
    expect(mocks.getCapabilities).not.toHaveBeenCalled();
    expect(screen.queryByText('Contract Not Supported')).not.toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).not.toHaveBeenCalled();
  });

  it('schema load throws → error step, nothing saved', async () => {
    mocks.load.mockRejectedValue(new Error('Spec host unreachable'));
    setup(ISSUED_ASSET_CAPABILITIES);
    expect(await title('Failed to Load Contract')).toBeInTheDocument();
    expect(screen.getByText('Spec host unreachable')).toBeInTheDocument();
    expect(mocks.addOrUpdateWithSchema).not.toHaveBeenCalled();
  });

  it('retry after a failed read reaches "Contract Added" once the read succeeds', async () => {
    setup(new Error('RPC unavailable'));
    await title('Failed to Load Contract');
    mocks.getCapabilities.mockResolvedValue(NAMED_NO_ADMIN_CAPABILITIES);
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await title('Contract Added')).toBeInTheDocument();
    await waitFor(() => expect(mocks.addOrUpdateWithSchema).toHaveBeenCalledOnce());
  });
});
