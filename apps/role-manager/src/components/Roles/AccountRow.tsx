/**
 * AccountRow Component
 * Feature: 008-roles-page-layout, 009-roles-page-data
 *
 * Displays account with AddressDisplay from UI Builder for consistent styling.
 *
 * Updated in spec 009 (T031, T032, T033):
 * - Real member data props
 * - "You" badge detection (case-insensitive address comparison)
 * - Assignment date display/hide logic (hide when unavailable)
 */

import { Ban, Trash2 } from 'lucide-react';

import { Badge, Button } from '@openzeppelin/ui-components';
import { cn } from '@openzeppelin/ui-utils';

import { useSelectedContract } from '../../hooks/useSelectedContract';
import type { AdminTransferAction } from '../../utils/admin-transfer';
import { formatDateTime } from '../../utils/date';
import { ResolvedAddressDisplay } from '../Shared/ResolvedAddressDisplay';
import { TransferRoleButton } from '../Shared/TransferRoleButton';

/**
 * Props for AccountRow component - updated for real member data (T031)
 */
export interface AccountRowProps {
  /** Account address */
  address: string;
  /** Assignment date (optional - hide when unavailable per FR-013) */
  assignedAt?: Date;
  /** Whether this is the connected user (for "You" badge per FR-012) */
  isCurrentUser: boolean;
  /** Whether to show Owner-specific actions */
  isOwnerRole: boolean;
  /** Feature 016: Whether this is an Admin role (for Transfer Admin button) */
  isAdminRole?: boolean;
  /** Explorer URL for the address (optional) */
  explorerUrl?: string;
  /** Revoke action handler (non-owner roles) */
  onRevoke?: () => void;
  /** Transfer ownership handler (owner role only) */
  onTransferOwnership?: () => void;
  /** Feature 016 (T026): Transfer admin handler (admin role only) */
  onTransferAdmin?: () => void;
  /**
   * SF-3: the page's Transfer Admin action state. Omitted or 'legacy': the button renders only
   * for the connected current admin. 'hidden': no button. 'enabled' / 'disabled': the button
   * renders for every viewer in that state.
   */
  adminTransferAction?: AdminTransferAction;
  /** Feature 017 (T052): Whether contract supports renouncing ownership */
  hasRenounceOwnership?: boolean;
  /** Feature 017 (T052): Renounce ownership handler (owner role only) */
  onRenounceOwnership?: () => void;
  /** Feature 017 (T053): Whether contract supports renouncing roles */
  hasRenounceRole?: boolean;
  /** Feature 017 (T053): Renounce role handler (only shown when isCurrentUser + hasRenounceRole) */
  onRenounceRole?: () => void;
  /** Additional CSS classes */
  className?: string;
}

/**
 * AccountRow - Single account in the assigned accounts list
 *
 * Implements:
 * - T032: "You" badge detection using case-insensitive address comparison
 * - T033: Assignment date display/hide logic (hide when unavailable)
 */
export function AccountRow({
  address,
  assignedAt,
  isCurrentUser,
  isOwnerRole,
  isAdminRole = false,
  explorerUrl,
  onRevoke,
  onTransferOwnership,
  onTransferAdmin,
  adminTransferAction,
  hasRenounceOwnership = false,
  onRenounceOwnership,
  hasRenounceRole = false,
  onRenounceRole,
  className,
}: AccountRowProps) {
  const { selectedNetwork } = useSelectedContract();

  return (
    <div className={cn('p-3 flex items-center justify-between hover:bg-muted/50', className)}>
      <div className="flex items-center gap-2">
        <ResolvedAddressDisplay
          address={address}
          networkId={selectedNetwork?.id}
          truncate={true}
          startChars={10}
          endChars={8}
          showCopyButton={true}
          explorerUrl={explorerUrl}
        />
        {/* T032: "You" badge - shown when isCurrentUser is true */}
        {isCurrentUser && (
          <Badge label="You" variant="outline" tone="info" aria-label="This is your account" />
        )}
      </div>
      <div className="flex items-center gap-2">
        {isOwnerRole ? (
          <>
            {/* Feature 017 (T052): Renounce Ownership button - inline next to Transfer */}
            {isCurrentUser && hasRenounceOwnership && onRenounceOwnership && (
              <Button
                size="sm"
                variant="outline"
                onClick={onRenounceOwnership}
                className="h-7 px-2 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
              >
                <Ban className="h-3 w-3 mr-1" />
                Renounce
              </Button>
            )}
            {/* FR-006: Transfer Ownership button only visible when connected wallet is current owner */}
            {isCurrentUser && onTransferOwnership && (
              <TransferRoleButton roleType="ownership" onClick={onTransferOwnership} />
            )}
          </>
        ) : isAdminRole ? (
          <AdminTransferControl
            action={adminTransferAction}
            isCurrentUser={isCurrentUser}
            onTransferAdmin={onTransferAdmin}
          />
        ) : (
          <>
            {/* Enumerable roles: Show assignment date and Revoke button */}
            {/* T033: Only show assignment date when available (UTC for blockchain timestamps) */}
            {assignedAt && (
              <span className="text-xs text-muted-foreground whitespace-nowrap">
                {formatDateTime(assignedAt instanceof Date ? assignedAt.toISOString() : assignedAt)}
              </span>
            )}
            {/* Feature 017 (T053): Renounce Role button - only for connected wallet when capability present */}
            {isCurrentUser && hasRenounceRole && onRenounceRole && (
              <Button
                size="sm"
                variant="outline"
                onClick={onRenounceRole}
                className="h-7 px-2 text-xs text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
              >
                <Ban className="h-3 w-3 mr-1" />
                Renounce
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={onRevoke}
              className="h-7 px-2 text-xs"
              disabled={!onRevoke}
            >
              <Trash2 className="h-3 w-3 mr-1" />
              Revoke
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** A disabled button never fires; it still needs a handler to render. */
function noop(): void {}

/**
 * The Transfer Admin control of an admin role's member row, exactly as the action rule says
 * (SF-3 INV-3). At most one control is rendered.
 */
function AdminTransferControl({
  action = { kind: 'legacy' },
  isCurrentUser,
  onTransferAdmin,
}: {
  action?: AdminTransferAction;
  isCurrentUser: boolean;
  onTransferAdmin?: () => void;
}) {
  switch (action.kind) {
    case 'hidden':
      return null;
    case 'legacy':
      // Feature 016 (T026): Transfer Admin button only visible when connected wallet is current admin
      return isCurrentUser && onTransferAdmin ? (
        <TransferRoleButton roleType="admin" onClick={onTransferAdmin} />
      ) : null;
    case 'enabled':
      return onTransferAdmin ? (
        <TransferRoleButton roleType="admin" roleLabel="Admin" onClick={onTransferAdmin} />
      ) : null;
    case 'disabled':
      // Rendered with or without a handler, so the reason is always visible
      return (
        <TransferRoleButton
          roleType="admin"
          roleLabel="Admin"
          onClick={noop}
          disabled
          disabledReason={action.message}
        />
      );
  }
}
