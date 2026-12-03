/**
 * SF-1 sac-recognition: the "Contract Not Supported" body.
 *
 * Every test names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';

import { NOTHING_DETECTED_CAPABILITIES } from '../../../__tests__/fixtures/capabilities';
import { ContractUnsupportedState } from '../ContractUnsupportedState';

function renderState(capabilities = NOTHING_DETECTED_CAPABILITIES) {
  const onCancel = vi.fn();
  const onTryAgain = vi.fn();
  const utils = render(
    <TooltipProvider>
      <ContractUnsupportedState
        capabilities={capabilities}
        onCancel={onCancel}
        onTryAgain={onTryAgain}
      />
    </TooltipProvider>
  );
  return { ...utils, onCancel, onTryAgain };
}

describe('ContractUnsupportedState', () => {
  it('INV-8: generic copy, no claim that only AccessControl or Ownable are supported', () => {
    const { container } = renderState();
    expect(screen.getByText('Contract not supported')).toBeInTheDocument();
    const text = container.textContent ?? '';
    // The pre-SF-1 sentences, which are no longer true.
    expect(text).not.toMatch(/does not implement standard OpenZeppelin Access Control or Ownable/i);
    expect(text).not.toMatch(/requires contracts to implement at least one of these interfaces/i);
    expect(text).not.toMatch(/stellar|evm|ethereum|soroban|testnet|mainnet/i);
    expect(text).toMatch(/single admin/i);
  });

  it('INV-8: shows the detected-capabilities summary and both actions', () => {
    const { onCancel, onTryAgain } = renderState();
    expect(screen.getByText('Detected Capabilities')).toBeInTheDocument();
    expect(screen.getByText('No access control features detected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Try Different Contract' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onTryAgain).toHaveBeenCalledOnce();
  });

  it('INV-7: the adapter notes are shown in the unsupported state', () => {
    renderState();
    expect(
      screen.getByText('Contract does not implement standard access control interfaces')
    ).toBeInTheDocument();
  });

  it('INV-8: with no capabilities the summary is omitted, actions remain', () => {
    render(
      <ContractUnsupportedState capabilities={null} onCancel={vi.fn()} onTryAgain={vi.fn()} />
    );
    expect(screen.queryByText('Detected Capabilities')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try Different Contract' })).toBeInTheDocument();
  });
});
