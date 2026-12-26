import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { STELLAR_TESTNET } from '../../../__tests__/fixtures/capabilities';
import { DashboardEmptyState } from '../DashboardEmptyState';

const selectContractById = vi.fn();

vi.mock('../../../hooks/useSelectedContract', () => ({
  useSelectedContract: () => ({
    selectedNetwork: STELLAR_TESTNET,
    selectContractById,
  }),
}));

vi.mock('../../Contracts/AddContractDialog', () => ({
  AddContractDialog: ({
    open,
    onContractAdded,
    defaultNetwork,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onContractAdded?: (contractId: string) => void;
    defaultNetwork?: unknown;
  }) =>
    open ? (
      <div>
        <span data-testid="default-network">{String((defaultNetwork as { id?: string })?.id)}</span>
        <button type="button" onClick={() => onContractAdded?.('added-contract-1')}>
          Complete Add
        </button>
      </div>
    ) : null,
}));

describe('DashboardEmptyState', () => {
  it('selects the newly added contract and passes defaultNetwork when adding from empty state', () => {
    render(<DashboardEmptyState />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Contract' }));

    expect(screen.getByTestId('default-network')).toHaveTextContent(STELLAR_TESTNET.id);
    fireEvent.click(screen.getByRole('button', { name: 'Complete Add' }));
    expect(selectContractById).toHaveBeenCalledWith('added-contract-1');
  });
});
