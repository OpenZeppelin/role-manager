/**
 * SF-2 (sac-admin-views): AccountsTable `showRoleActions`.
 * INV-3 (no "Edit Roles" column for a contract with no roles to grant), INV-13 (the column stays
 * by default), INV-20 (no write control reachable).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ADMIN_ROLE_ID } from '../../../constants/roles';
import type { PaginationControls } from '../../../hooks/useAuthorizedAccountsPageData';
import type { AuthorizedAccountView } from '../../../types/authorized-accounts';
import { AccountsTable } from '../AccountsTable';

vi.mock('../../../hooks/useSelectedContract', () => ({
  useSelectedContract: () => ({ selectedNetwork: { id: 'stellar-testnet' } }),
}));
vi.mock('../../Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

const ADMIN = 'CCELIKMY7RQ3BQERWSOQHLIVYC5E3UHLTLDYIO2NVS5XGFEXYER5UWSB';

const adminRow: AuthorizedAccountView = {
  id: ADMIN.toLowerCase(),
  address: ADMIN,
  status: 'active',
  dateAdded: null,
  roles: [{ id: ADMIN_ROLE_ID, name: 'Asset Admin' }],
};

const pagination: PaginationControls = {
  currentPage: 1,
  totalPages: 1,
  totalItems: 1,
  pageSize: 10,
  hasNextPage: false,
  hasPreviousPage: false,
  nextPage: () => undefined,
  previousPage: () => undefined,
  goToPage: () => undefined,
};

function renderTable(showRoleActions?: boolean) {
  const onAction = vi.fn();
  render(
    <AccountsTable
      accounts={[adminRow]}
      selectedIds={new Set()}
      connectedAddress={ADMIN}
      onSelectionChange={() => undefined}
      onAction={onAction}
      pagination={pagination}
      toolbar={null}
      {...(showRoleActions === undefined ? {} : { showRoleActions })}
    />
  );
  return { onAction };
}

function columnHeaderCount(): number {
  const table = screen.getByRole('table', { name: 'Authorized accounts' });
  return within(table).getAllByRole('columnheader').length;
}

describe('INV-3, INV-20: showRoleActions', () => {
  it('false: no "Edit Roles" button and one fewer column, even for the admin’s own wallet', () => {
    renderTable(true);
    const withActions = columnHeaderCount();
    document.body.innerHTML = '';

    const { onAction } = renderTable(false);
    expect(screen.queryByRole('button', { name: /edit roles/i })).toBeNull();
    expect(screen.queryByText('Edit Roles')).toBeNull();
    expect(columnHeaderCount()).toBe(withActions - 1);
    expect(screen.getByText(ADMIN)).toBeInTheDocument();
    expect(screen.getByText('Asset Admin')).toBeInTheDocument();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('INV-13: omitted, the column is there and "Edit Roles" fires its action', () => {
    const { onAction } = renderTable();
    const button = screen.getByRole('button', { name: /edit roles/i });
    fireEvent.click(button);
    expect(onAction).toHaveBeenCalledWith(adminRow.id, 'edit-roles');
  });
});
