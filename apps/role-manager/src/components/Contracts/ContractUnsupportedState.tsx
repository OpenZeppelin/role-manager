/**
 * ContractUnsupportedState Component
 *
 * Displays when the adapter reports no access control model Role Manager can manage.
 * Shows detected capabilities for debugging and allows user to try a different contract.
 */

import { ShieldX } from 'lucide-react';

import { Button } from '@openzeppelin/ui-components';
import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import { AccessControlCapabilitiesSummary } from './AccessControlCapabilitiesSummary';

interface ContractUnsupportedStateProps {
  /**
   * Detected capabilities (even if unsupported)
   */
  capabilities?: AccessControlCapabilities | null;

  /**
   * Callback when cancel button is clicked
   */
  onCancel: () => void;

  /**
   * Callback when "Try Different Contract" button is clicked
   */
  onTryAgain: () => void;
}

/**
 * Displays a warning state when the contract fails the support gate (`isContractSupported`)
 */
export function ContractUnsupportedState({
  capabilities,
  onCancel,
  onTryAgain,
}: ContractUnsupportedStateProps): React.ReactElement {
  return (
    <div className="flex flex-col gap-4 py-4">
      {/* Warning banner */}
      <div className="flex items-start gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4">
        <ShieldX className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="flex-1">
          <p className="font-medium text-amber-700 dark:text-amber-300">Contract not supported</p>
          <p className="mt-1 text-sm text-amber-600/80 dark:text-amber-400/80">
            Role Manager did not find an access control model it can manage on this contract.
          </p>
        </div>
      </div>

      {/* Show detected capabilities for debugging */}
      {capabilities && (
        <AccessControlCapabilitiesSummary
          capabilities={capabilities}
          headerText="Detected Capabilities"
        />
      )}

      {/* Help text */}
      <p className="text-sm text-muted-foreground">
        Role Manager supports contracts whose network adapter reports AccessControl, Ownable or a
        single admin, or a contract type the adapter recognises.
      </p>

      {/* Action buttons */}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={onTryAgain}>Try Different Contract</Button>
      </div>
    </div>
  );
}
