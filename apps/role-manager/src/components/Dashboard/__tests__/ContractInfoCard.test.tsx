/**
 * SF-1 sac-recognition: the dashboard Contract Information card.
 *
 * Every test names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities, NetworkConfig } from '@openzeppelin/ui-types';

import {
  caps,
  EVM_SEPOLIA,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NOTHING_DETECTED_CAPABILITIES,
  OTHER_ECOSYSTEM_CAPABILITIES,
  STELLAR_TESTNET,
} from '../../../__tests__/fixtures/capabilities';
import { CAPABILITY_BADGE_CLASS_NAME } from '../../../constants';
import { ContractInfoCard } from '../ContractInfoCard';

// Reverse name resolution needs app providers; the address row is not under test here.
vi.mock('../../Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

const ADDRESS = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

function renderCard(
  capabilities: AccessControlCapabilities | null | undefined,
  network: NetworkConfig | null = STELLAR_TESTNET
) {
  return render(
    <TooltipProvider>
      <ContractInfoCard capabilities={capabilities} address={ADDRESS} network={network} />
    </TooltipProvider>
  );
}

/** The badge container that sits next to a row caption. */
function row(caption: string): HTMLElement {
  const label = screen.getByText(caption);
  const container = label.parentElement?.lastElementChild;
  if (!(container instanceof HTMLElement)) throw new Error(`no badge container for ${caption}`);
  return container;
}

function rowLabels(caption: string): string[] {
  return Array.from(row(caption).children).map((el) => el.textContent ?? '');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ContractInfoCard', () => {
  it('INV-1/INV-2/INV-3: issued asset shows the adapter type and feature only', () => {
    renderCard(ISSUED_ASSET_CAPABILITIES);
    expect(rowLabels('Contract Type')).toEqual(['Stellar Asset Contract']);
    expect(rowLabels('Contract Features')).toEqual(['One-Step Admin Transfer']);
    for (const label of ['AccessControl', 'Ownable', 'Two-Step Admin', 'Unknown']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it('INV-1/INV-14: a different adapter label is shown as given', () => {
    renderCard(OTHER_ECOSYSTEM_CAPABILITIES, EVM_SEPOLIA);
    expect(rowLabels('Contract Type')).toEqual(['Example Vault']);
    expect(rowLabels('Contract Features')).toEqual(['Instant Handover']);
  });

  it('INV-14: the same capabilities give the same badge rows on any network', () => {
    const { unmount } = renderCard(ISSUED_ASSET_CAPABILITIES, STELLAR_TESTNET);
    const stellar = [rowLabels('Contract Type'), rowLabels('Contract Features')];
    unmount();
    renderCard(ISSUED_ASSET_CAPABILITIES, EVM_SEPOLIA);
    expect([rowLabels('Contract Type'), rowLabels('Contract Features')]).toEqual(stellar);
  });

  it('INV-2/INV-5: rows keep the fixed order (app types after adapter type; adapter features last)', () => {
    renderCard(
      caps({
        hasAccessControl: true,
        hasEnumerableRoles: true,
        labels: { contractType: 'Example Vault', features: ['Zeta', 'Alpha'] },
      })
    );
    expect(rowLabels('Contract Type')).toEqual(['Example Vault', 'AccessControl']);
    expect(rowLabels('Contract Features')).toEqual(['Enumerable Roles', 'Zeta', 'Alpha']);
  });

  it('INV-5: the same label in both rows renders with no duplicate-key warning', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderCard(caps({ labels: { contractType: 'Shared', features: ['Shared'] } }));
    expect(screen.getAllByText('Shared')).toHaveLength(2);
    const keyWarnings = errorSpy.mock.calls.filter((args) =>
      args.some((a) => typeof a === 'string' && a.includes('same key'))
    );
    expect(keyWarnings).toEqual([]);
  });

  describe('INV-6: placeholder and badges are mutually exclusive', () => {
    it('empty rows: "Unknown" and no feature row', () => {
      renderCard(NOTHING_DETECTED_CAPABILITIES);
      expect(rowLabels('Contract Type')).toEqual(['Unknown']);
      expect(screen.queryByText('Contract Features')).not.toBeInTheDocument();
    });

    it('type only: badge, no "Unknown", no feature row', () => {
      renderCard(NAMED_NO_ADMIN_CAPABILITIES);
      expect(rowLabels('Contract Type')).toEqual(['Stellar Asset Contract']);
      expect(screen.queryByText('Unknown')).not.toBeInTheDocument();
      expect(screen.queryByText('Contract Features')).not.toBeInTheDocument();
    });

    it('feature only: "Unknown" type and the feature row', () => {
      renderCard(caps({ hasOneStepAdminTransfer: true }));
      expect(rowLabels('Contract Type')).toEqual(['Unknown']);
      expect(rowLabels('Contract Features')).toEqual(['One-Step Admin Transfer']);
    });

    it('both rows: no placeholder', () => {
      renderCard(caps({ hasOwnable: true, hasTwoStepOwnable: true }));
      expect(rowLabels('Contract Type')).toEqual(['Ownable']);
      expect(rowLabels('Contract Features')).toEqual(['Two-Step Ownership']);
    });

    it.each([null, undefined])('capabilities=%s: "Unknown", no feature row, no error', (value) => {
      renderCard(value);
      expect(rowLabels('Contract Type')).toEqual(['Unknown']);
      expect(screen.queryByText('Contract Features')).not.toBeInTheDocument();
    });
  });

  it('INV-10: flags without labels show the generic fallbacks, never "Unknown"', () => {
    renderCard(caps({ hasSingleAdmin: true, hasOneStepAdminTransfer: true }));
    expect(rowLabels('Contract Type')).toEqual(['Single Admin']);
    expect(rowLabels('Contract Features')).toEqual(['One-Step Admin Transfer']);
  });

  it('INV-11: an existing Ownable two-step contract renders as before', () => {
    renderCard(caps({ hasOwnable: true, hasTwoStepOwnable: true, supportsHistory: true }));
    expect(rowLabels('Contract Type')).toEqual(['Ownable']);
    expect(rowLabels('Contract Features')).toEqual(['Two-Step Ownership', 'History']);
  });

  it('INV-16: markup in an adapter label is shown as literal text', () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const { container } = renderCard(caps({ labels: { contractType: evil, features: [evil] } }));
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getAllByText(evil)).toHaveLength(2);
  });

  it('INV-20: a 120-character label and 12 features render in full in wrapping rows', () => {
    const long = 'L'.repeat(120);
    const features = Array.from({ length: 12 }, (_, i) => `Feature ${i + 1}`);
    renderCard(caps({ labels: { contractType: long, features } }));
    expect(within(row('Contract Type')).getByText(long).textContent).toHaveLength(120);
    expect(rowLabels('Contract Features')).toEqual(features);
    for (const caption of ['Contract Type', 'Contract Features']) {
      expect(row(caption)).toHaveClass('flex-wrap', 'min-w-0');
      expect(screen.getByText(caption)).toHaveClass('shrink-0');
    }
    for (const cls of CAPABILITY_BADGE_CLASS_NAME.split(' ')) {
      expect(screen.getByText(long).closest(`.${cls}`)).not.toBeNull();
    }
  });

  it('INV-21: capabilities read back from storage (JSON round trip) render the same badges', () => {
    const { unmount } = renderCard(ISSUED_ASSET_CAPABILITIES);
    const live = [rowLabels('Contract Type'), rowLabels('Contract Features')];
    unmount();
    const stored: AccessControlCapabilities = JSON.parse(JSON.stringify(ISSUED_ASSET_CAPABILITIES));
    renderCard(stored);
    expect([rowLabels('Contract Type'), rowLabels('Contract Features')]).toEqual(live);
  });
});
