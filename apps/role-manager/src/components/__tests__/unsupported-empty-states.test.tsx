/**
 * SF-2 (sac-admin-views): the "not supported" empty states on Roles, Authorized Accounts and
 * Role Changes.
 * INV-8 (generic copy, titles kept, nothing false and no ecosystem named), INV-31 (Role Changes
 * keeps its "History Not Available" state).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AccountsEmptyState } from '../AuthorizedAccounts/AccountsEmptyState';
import { ChangesEmptyState } from '../RoleChanges/ChangesEmptyState';
import { RolesEmptyState } from '../Roles/RolesEmptyState';

/** Words a generic "not supported" sentence must not contain (INV-8, INV-17). */
const FORBIDDEN =
  /openzeppelin|accesscontrol|ownable|stellar|evm|ethereum|asset|\bsac\b|xlm|native|issuer/i;

const GENERIC = 'has no access control model that Role Manager can manage.';

describe('INV-8: unsupported empty states use generic copy', () => {
  const ROLES_TITLE = 'No role-based access control';
  const OTHER_TITLE = 'Access Control Not Supported';

  it.each([
    ['Roles', () => render(<RolesEmptyState contractName="My Token" />), 'My Token', ROLES_TITLE],
    ['Roles, no name', () => render(<RolesEmptyState />), 'This contract', ROLES_TITLE],
    [
      'Authorized Accounts',
      () => render(<AccountsEmptyState contractName="My Token" />),
      'My Token',
      OTHER_TITLE,
    ],
    [
      'Role Changes',
      () => render(<ChangesEmptyState contractName="My Token" />),
      'My Token',
      OTHER_TITLE,
    ],
    ['Role Changes, no name', () => render(<ChangesEmptyState />), 'This contract', OTHER_TITLE],
  ])('%s: title kept, generic sentence', (_, renderIt, name, title) => {
    const { container } = renderIt();
    const text = container.textContent ?? '';
    expect(text).toContain(`${name} ${GENERIC}`);
    expect(text).not.toMatch(/does not (implement|support)/i);
    expect(text).toContain(title);
    expect(text).not.toMatch(FORBIDDEN);
  });
});

describe('INV-31: Role Changes without history', () => {
  it('shows "History Not Available" and no table', () => {
    render(<ChangesEmptyState historyNotSupported contractName="My Token" />);
    expect(screen.getByText(/history not available/i)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
