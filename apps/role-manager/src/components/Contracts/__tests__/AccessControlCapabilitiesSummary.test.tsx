/**
 * SF-1 sac-recognition: the capability summary shown by Add Contract (success and unsupported).
 *
 * Every test names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import {
  caps,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NATIVE_ASSET_NOTE,
  NOTHING_DETECTED_CAPABILITIES,
  OTHER_ECOSYSTEM_CAPABILITIES,
} from '../../../__tests__/fixtures/capabilities';
import { CAPABILITY_BADGE_CLASS_NAME } from '../../../constants';
import { AccessControlCapabilitiesSummary } from '../AccessControlCapabilitiesSummary';

const APP_OWNED_LABELS = [
  'AccessControl',
  'Ownable',
  'Two-Step Ownership',
  'Two-Step Admin',
  'Enumerable Roles',
  'History',
];
const EMPTY_TEXT = 'No access control features detected';

function renderSummary(capabilities: AccessControlCapabilities, showNotes?: boolean) {
  return render(
    <TooltipProvider>
      <AccessControlCapabilitiesSummary capabilities={capabilities} showNotes={showNotes} />
    </TooltipProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AccessControlCapabilitiesSummary', () => {
  it('INV-1/INV-2/INV-3: issued-asset shape shows the adapter type and feature, nothing else', () => {
    renderSummary(ISSUED_ASSET_CAPABILITIES);
    expect(screen.getByText('Stellar Asset Contract')).toBeInTheDocument();
    expect(screen.getByText('One-Step Admin Transfer')).toBeInTheDocument();
    for (const label of APP_OWNED_LABELS) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
    expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument();
  });

  it('INV-1/INV-14: a different adapter label is shown as given', () => {
    renderSummary(OTHER_ECOSYSTEM_CAPABILITIES);
    expect(screen.getByText('Example Vault')).toBeInTheDocument();
    expect(screen.getByText('Instant Handover')).toBeInTheDocument();
    expect(screen.queryByText('Stellar Asset Contract')).not.toBeInTheDocument();
  });

  it('INV-2: type badges come before feature badges, features keep adapter order', () => {
    const { container } = renderSummary(
      caps({
        hasOwnable: true,
        supportsHistory: true,
        labels: { contractType: 'Example Vault', features: ['Zeta', 'Alpha'] },
      })
    );
    const order = ['Example Vault', 'Ownable', 'History', 'Zeta', 'Alpha'];
    const text = container.textContent ?? '';
    const positions = order.map((label) => text.indexOf(label));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('INV-5: a label in both rows renders twice with no duplicate-key warning', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderSummary(caps({ labels: { contractType: 'Shared', features: ['Shared', 'shared '] } }));
    expect(screen.getAllByText('Shared')).toHaveLength(2);
    const keyWarnings = errorSpy.mock.calls.filter((args) =>
      args.some((a) => typeof a === 'string' && a.includes('same key'))
    );
    expect(keyWarnings).toEqual([]);
  });

  it('INV-6: placeholder iff both rows empty, never beside a badge', () => {
    const { unmount } = renderSummary(NOTHING_DETECTED_CAPABILITIES);
    expect(screen.getByText(EMPTY_TEXT)).toBeInTheDocument();
    unmount();

    renderSummary(caps({ hasOneStepAdminTransfer: true })); // feature-only
    expect(screen.getByText('One-Step Admin Transfer')).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_TEXT)).not.toBeInTheDocument();
  });

  it('INV-7: named-no-admin shape shows the type badge and the adapter note', () => {
    renderSummary(NAMED_NO_ADMIN_CAPABILITIES);
    expect(screen.getByText('Stellar Asset Contract')).toBeInTheDocument();
    expect(screen.getByText(NATIVE_ASSET_NOTE)).toBeInTheDocument();
  });

  it('INV-7: every note renders once, in order; showNotes=false hides them', () => {
    const notes = ['First note.', 'Second note.', 'Third note.'];
    const { container, unmount } = renderSummary(caps({ hasOwnable: true, notes }));
    const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent);
    expect(items).toEqual(notes);
    unmount();

    renderSummary(caps({ hasOwnable: true, notes }), false);
    expect(screen.queryByText('First note.')).not.toBeInTheDocument();
  });

  it('INV-16: markup in adapter labels and notes is shown as literal text', () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const { container } = renderSummary(
      caps({ labels: { contractType: evil, features: [`<b>${evil}</b>`] }, notes: [evil] })
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getAllByText(evil)).toHaveLength(2); // type badge + note
    expect(screen.getByText(`<b>${evil}</b>`)).toBeInTheDocument();
  });

  it('INV-20: a 120-character label and 12 features all render in full and may wrap', () => {
    const long = 'L'.repeat(120);
    const features = Array.from({ length: 12 }, (_, i) => `Feature ${i + 1}`);
    renderSummary(caps({ labels: { contractType: long, features } }));
    const typeBadge = screen.getByText(long);
    expect(typeBadge.textContent).toHaveLength(120);
    for (const f of features) expect(screen.getByText(f)).toBeInTheDocument();
    for (const cls of CAPABILITY_BADGE_CLASS_NAME.split(' ')) {
      expect(typeBadge.closest(`.${cls}`)).not.toBeNull();
    }
  });
});
