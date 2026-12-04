/**
 * SecurityNotice Component
 * Feature: 008-roles-page-layout
 *
 * Displays a security warning banner at the page bottom.
 * Amber styling per FR-024/FR-025.
 *
 * With `singleAdmin` (a contract whose only access model is a single admin) the notice names
 * the admin with the adapter's text and says nothing about an owner or about role assignments.
 * Without it the notice speaks of role assignments, and of Owner privileges only when the
 * contract has an owner (`hasOwnable`).
 */

import { AlertTriangle } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@openzeppelin/ui-components';
import { cn } from '@openzeppelin/ui-utils';

interface SecurityNoticeProps {
  /** Additional CSS classes */
  className?: string;
  /**
   * Name and description of the admin, for a contract whose only access model is a single
   * admin. Rendered as text. Omit for every other contract.
   */
  singleAdmin?: { name: string; description: string };
  /**
   * Whether the contract has an owner (`capabilities.hasOwnable`). The Owner privileges
   * paragraph shows only then, so a contract without an owner is not told it has one.
   */
  hasOwnable?: boolean;
}

/**
 * Security notice warning banner
 *
 * Displays important security information about role assignments
 * and, when `hasOwnable` is true, Owner role privileges with amber warning
 * styling, or about the single admin when `singleAdmin` is given.
 *
 * @example
 * <SecurityNotice />
 * <SecurityNotice className="mt-6" hasOwnable />
 * <SecurityNotice singleAdmin={{ name, description }} />
 */
export function SecurityNotice({
  className,
  singleAdmin,
  hasOwnable = false,
}: SecurityNoticeProps) {
  return (
    <Alert
      className={cn(
        'border-amber-200 bg-amber-50 text-amber-800',
        '[&>svg]:text-amber-600',
        className
      )}
    >
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle className="text-amber-900">Security Notice</AlertTitle>
      <AlertDescription className="text-amber-800">
        {singleAdmin ? (
          <>
            <p className="mb-2">
              Every change to this contract&apos;s access control requires an on-chain transaction
              and must be confirmed in your connected wallet.
            </p>
            <p>
              <strong>{singleAdmin.name} privileges:</strong> {singleAdmin.description}
            </p>
          </>
        ) : (
          <>
            <p className={hasOwnable ? 'mb-2' : undefined}>
              All role assignments and revocations require an on-chain transaction and must be
              confirmed in your connected wallet. These actions cannot be undone without another
              transaction.
            </p>
            {hasOwnable && (
              <p>
                <strong>Owner privileges:</strong> The Owner role has full control over this
                contract, including the ability to transfer ownership and manage all other roles.
                Transfer ownership with caution.
              </p>
            )}
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}
