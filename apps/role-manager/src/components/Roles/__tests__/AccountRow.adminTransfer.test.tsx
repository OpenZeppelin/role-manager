/**
 * SF-3 (sac-admin-transfer): the Transfer Admin control on an admin role's member row.
 * INV-3 (the row shows the action exactly as the action rule says), INV-16 (legacy is today's
 * rule), INV-22 (only the enabled button calls the handler).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../../constants/admin-transfer';
import type { AdminTransferAction, AdminTransferBlockReason } from '../../../utils/admin-transfer';
import { AccountRow } from '../AccountRow';

vi.mock('@/hooks/useSelectedContract', () => ({
  useSelectedContract: () => ({ selectedNetwork: null }),
}));
vi.mock('@/components/Shared/ResolvedAddressDisplay', () => ({
  ResolvedAddressDisplay: ({ address }: { address: string }) => <span>{address}</span>,
}));

const ADMIN = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const REASONS: AdminTransferBlockReason[] = [
  'checking',
  'unsupported',
  'admin-is-contract',
  'no-wallet',
  'not-admin',
];

function renderRow(options: {
  action?: AdminTransferAction;
  isCurrentUser: boolean;
  withHandler: boolean;
  isAdminRole?: boolean;
}) {
  const onTransferAdmin = vi.fn();
  const { unmount } = render(
    <AccountRow
      address={ADMIN}
      isCurrentUser={options.isCurrentUser}
      isOwnerRole={false}
      isAdminRole={options.isAdminRole ?? true}
      onTransferAdmin={options.withHandler ? onTransferAdmin : undefined}
      adminTransferAction={options.action}
    />
  );
  return { onTransferAdmin, unmount };
}

function transferButtons(): HTMLElement[] {
  return screen.queryAllByRole('button', { name: /transfer/i });
}

const VIEWERS = [true, false];
const HANDLERS = [true, false];

describe('INV-3: the row shows the action exactly as the action rule says', () => {
  for (const isCurrentUser of VIEWERS) {
    for (const withHandler of HANDLERS) {
      const where = `isCurrentUser=${isCurrentUser}, handler=${withHandler ? 'present' : 'absent'}`;

      it(`hidden: no Transfer control (${where})`, () => {
        renderRow({ action: { kind: 'hidden' }, isCurrentUser, withHandler });
        expect(transferButtons()).toEqual([]);
      });

      it.each(REASONS)(
        `disabled / %s: one disabled button with its reason (${where})`,
        (reason) => {
          const message = ADMIN_TRANSFER_BLOCK_MESSAGES[reason];
          const { onTransferAdmin } = renderRow({
            action: { kind: 'disabled', reason, message },
            isCurrentUser,
            withHandler,
          });
          const buttons = transferButtons();
          expect(buttons).toHaveLength(1);
          expect(buttons[0]).toHaveAccessibleName('Transfer Admin');
          expect(buttons[0]).toBeDisabled();
          expect(buttons[0]).toHaveAccessibleDescription(message);
          expect(screen.getByText(message)).toBeVisible();
          fireEvent.click(buttons[0]);
          fireEvent.keyDown(buttons[0], { key: 'Enter' });
          expect(onTransferAdmin).not.toHaveBeenCalled();
        }
      );

      it(`legacy and omitted: today's rule (${where})`, () => {
        const expected = isCurrentUser && withHandler ? 1 : 0;
        for (const action of [{ kind: 'legacy' } as const, undefined]) {
          const { onTransferAdmin, unmount } = renderRow({ action, isCurrentUser, withHandler });
          const buttons = transferButtons();
          expect(buttons).toHaveLength(expected);
          if (expected === 1) {
            expect(buttons[0]).toHaveAccessibleName('Transfer Admin Role');
            expect(buttons[0]).not.toBeDisabled();
            expect(buttons[0]).not.toHaveAttribute('aria-describedby');
            fireEvent.click(buttons[0]);
            expect(onTransferAdmin).toHaveBeenCalledTimes(1);
          }
          unmount();
        }
      });
    }
  }

  it.each(VIEWERS)(
    'enabled: one enabled "Transfer Admin" button for every viewer (isCurrentUser=%s), no reason text',
    (isCurrentUser) => {
      const { onTransferAdmin } = renderRow({
        action: { kind: 'enabled' },
        isCurrentUser,
        withHandler: true,
      });
      const buttons = transferButtons();
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAccessibleName('Transfer Admin');
      expect(buttons[0]).not.toBeDisabled();
      expect(buttons[0]).not.toHaveAttribute('aria-describedby');
      for (const message of Object.values(ADMIN_TRANSFER_BLOCK_MESSAGES)) {
        expect(screen.queryByText(message)).toBeNull();
      }
      fireEvent.click(buttons[0]);
      expect(onTransferAdmin).toHaveBeenCalledTimes(1);
    }
  );

  it('enabled without a handler renders nothing that could look usable', () => {
    renderRow({ action: { kind: 'enabled' }, isCurrentUser: true, withHandler: false });
    expect(transferButtons()).toEqual([]);
  });

  it('the action is ignored on a row that is not the admin role’s', () => {
    renderRow({
      action: { kind: 'enabled' },
      isCurrentUser: true,
      withHandler: true,
      isAdminRole: false,
    });
    expect(transferButtons()).toEqual([]);
  });

  it('no Assign or Revoke appears on an admin row in any state', () => {
    const actions: AdminTransferAction[] = [
      { kind: 'hidden' },
      { kind: 'legacy' },
      { kind: 'enabled' },
      { kind: 'disabled', reason: 'not-admin', message: 'x' },
    ];
    for (const action of actions) {
      const { unmount } = render(
        <AccountRow
          address={ADMIN}
          isCurrentUser
          isOwnerRole={false}
          isAdminRole
          onRevoke={() => undefined}
          onTransferAdmin={() => undefined}
          adminTransferAction={action}
        />
      );
      expect(screen.queryByRole('button', { name: /revoke|assign|renounce/i })).toBeNull();
      unmount();
    }
  });
});
