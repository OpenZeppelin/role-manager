/**
 * SF-3 (sac-admin-transfer): the admin role panel during and around a transfer.
 * INV-3 (the row gets the action only on the admin role), INV-4 (one-step mode never shows a
 * pending transfer; the overlay marks the outgoing admin only), INV-16 (two-step keeps the
 * ghost pending transfer).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@openzeppelin/ui-components';

import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../../constants/admin-transfer';
import type { MutationPreviewData } from '../../../hooks/useContractData';
import type { RoleWithDescription } from '../../../types/roles';
import type { AdminTransferView } from '../../../utils/admin-transfer';
import { RoleDetails, type RoleDetailsProps } from '../RoleDetails';

vi.mock('@/hooks/useSelectedContract', () => ({
  useSelectedContract: () => ({ selectedNetwork: null, runtime: null, selectedContract: null }),
}));
vi.mock('@/components/Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

const OLD_ADMIN = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const NEW_ADMIN = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const ADMIN_ROLE: RoleWithDescription = {
  roleId: 'CONTRACT_ADMIN',
  roleName: 'Asset Admin',
  description: 'Adapter text',
  isCustomDescription: false,
  members: [OLD_ADMIN],
  isOwnerRole: false,
  isAdminRole: true,
  isHashDisplay: false,
};

const ONE_STEP_ENABLED: AdminTransferView = { mode: 'one-step', action: { kind: 'enabled' } };
const TRANSFER_PREVIEW: MutationPreviewData = {
  type: 'transferAdmin',
  args: { newAdmin: NEW_ADMIN },
};

const OVERLAY = { name: 'Waiting for confirmation' };
const GHOST = { name: 'Admin Role transfer being confirmed' };

function renderPanel(overrides: Partial<RoleDetailsProps> = {}) {
  const props: RoleDetailsProps = {
    role: ADMIN_ROLE,
    accounts: [{ address: OLD_ADMIN, isCurrentUser: true }],
    onTransferAdmin: () => undefined,
    ...overrides,
  };
  return render(
    <TooltipProvider>
      <RoleDetails {...props} />
    </TooltipProvider>
  );
}

function memberRow(address: string): HTMLElement {
  const row = screen.getByText(address).closest('div.relative');
  if (!(row instanceof HTMLElement)) throw new Error(`no member row for ${address}`);
  return row;
}

describe('INV-4: one-step mode never shows a pending transfer', () => {
  it('during the preview: no ghost pending transfer; the info overlay is on the outgoing admin row', () => {
    renderPanel({ adminTransfer: ONE_STEP_ENABLED, mutationPreview: TRANSFER_PREVIEW });
    expect(screen.queryByRole('status', GHOST)).toBeNull();
    expect(screen.queryByText(/pending/i)).toBeNull();
    expect(within(memberRow(OLD_ADMIN)).getByRole('status', OVERLAY)).toBeInTheDocument();
    expect(screen.getAllByRole('status', OVERLAY)).toHaveLength(1);
  });

  it('once the row is the new admin there is no overlay, even while the preview lasts', () => {
    renderPanel({
      adminTransfer: {
        mode: 'one-step',
        action: {
          kind: 'disabled',
          reason: 'not-admin',
          message: ADMIN_TRANSFER_BLOCK_MESSAGES['not-admin'],
        },
      },
      accounts: [{ address: NEW_ADMIN, isCurrentUser: false }],
      mutationPreview: TRANSFER_PREVIEW,
    });
    expect(screen.queryByRole('status', OVERLAY)).toBeNull();
    expect(screen.queryByRole('status', GHOST)).toBeNull();
    expect(screen.queryByText(/pending/i)).toBeNull();
  });

  it('the new-admin match ignores case and surrounding spaces', () => {
    renderPanel({
      adminTransfer: ONE_STEP_ENABLED,
      accounts: [{ address: NEW_ADMIN, isCurrentUser: false }],
      mutationPreview: {
        type: 'transferAdmin',
        args: { newAdmin: ` ${NEW_ADMIN.toLowerCase()} ` },
      },
    });
    expect(screen.queryByRole('status', OVERLAY)).toBeNull();
  });

  it('when the preview ends the overlay is gone', () => {
    const view = renderPanel({
      adminTransfer: ONE_STEP_ENABLED,
      mutationPreview: TRANSFER_PREVIEW,
    });
    expect(screen.getAllByRole('status', OVERLAY)).toHaveLength(1);
    view.rerender(
      <TooltipProvider>
        <RoleDetails
          role={ADMIN_ROLE}
          accounts={[{ address: OLD_ADMIN, isCurrentUser: true }]}
          onTransferAdmin={() => undefined}
          adminTransfer={ONE_STEP_ENABLED}
          mutationPreview={null}
        />
      </TooltipProvider>
    );
    expect(screen.queryByRole('status', OVERLAY)).toBeNull();
  });

  it.each(['grantRole', 'revokeRole', 'transferOwnership', 'acceptAdmin'])(
    'a %s preview puts no overlay on the admin row',
    (type) => {
      renderPanel({
        adminTransfer: ONE_STEP_ENABLED,
        mutationPreview: { type, args: { newAdmin: NEW_ADMIN, newOwner: NEW_ADMIN } },
      });
      expect(screen.queryByRole('status', OVERLAY)).toBeNull();
    }
  );

  it('a preview with no usable newAdmin still shows no pending transfer', () => {
    renderPanel({
      adminTransfer: ONE_STEP_ENABLED,
      mutationPreview: { type: 'transferAdmin', args: { newAdmin: 42 } },
    });
    expect(screen.queryByRole('status', GHOST)).toBeNull();
    expect(screen.queryByText(/pending/i)).toBeNull();
  });

  it('mode none: no ghost and no overlay during a transferAdmin preview', () => {
    renderPanel({
      adminTransfer: { mode: 'none', action: { kind: 'hidden' } },
      mutationPreview: TRANSFER_PREVIEW,
    });
    expect(screen.queryByRole('status', GHOST)).toBeNull();
    expect(screen.queryByRole('status', OVERLAY)).toBeNull();
  });
});

describe('INV-16: two-step mode keeps the ghost pending transfer', () => {
  it.each<[string, AdminTransferView | undefined]>([
    ['prop omitted', undefined],
    ['two-step / legacy', { mode: 'two-step', action: { kind: 'legacy' } }],
  ])('%s: the ghost renders during the preview, with no overlay on the member row', (_, view) => {
    renderPanel({ adminTransfer: view, mutationPreview: TRANSFER_PREVIEW });
    const ghost = screen.getByRole('status', GHOST);
    expect(ghost).toHaveTextContent('Pending Admin Role Transfer');
    expect(within(memberRow(OLD_ADMIN)).queryByRole('status', OVERLAY)).toBeNull();
  });

  it('prop omitted: the member row has today’s button for the connected admin', () => {
    renderPanel();
    expect(screen.getByRole('button', { name: 'Transfer Admin Role' })).toBeInTheDocument();
  });
});

describe('INV-3: the action reaches the admin role’s rows only', () => {
  it('disabled with a reason on the admin role', () => {
    const message = ADMIN_TRANSFER_BLOCK_MESSAGES['no-wallet'];
    renderPanel({
      adminTransfer: {
        mode: 'one-step',
        action: { kind: 'disabled', reason: 'no-wallet', message },
      },
      accounts: [{ address: OLD_ADMIN, isCurrentUser: false }],
    });
    const button = screen.getByRole('button', { name: 'Transfer Admin' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(message);
    expect(screen.queryByRole('button', { name: /assign/i })).toBeNull();
  });

  it('conflict without a handler still shows the disabled button and its reason (A2)', () => {
    const message = ADMIN_TRANSFER_BLOCK_MESSAGES.unsupported;
    renderPanel({
      onTransferAdmin: undefined,
      adminTransfer: {
        mode: 'conflict',
        action: { kind: 'disabled', reason: 'unsupported', message },
      },
    });
    expect(screen.getByRole('button', { name: 'Transfer Admin' })).toBeDisabled();
    expect(screen.getByText(message)).toBeVisible();
  });

  it('a role that is not the admin role gets no Transfer Admin control from the view', () => {
    renderPanel({
      role: { ...ADMIN_ROLE, roleId: 'MINTER_ROLE', roleName: 'Minter', isAdminRole: false },
      adminTransfer: ONE_STEP_ENABLED,
    });
    expect(screen.queryByRole('button', { name: /transfer/i })).toBeNull();
  });
});
