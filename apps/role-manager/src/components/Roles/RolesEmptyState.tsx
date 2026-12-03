/**
 * RolesEmptyState Component
 * Feature: 009-roles-page-data
 *
 * Empty state UI for contracts that don't support access control.
 * Reuses the shared PageEmptyState component for consistency.
 *
 * Implements FR-021: Display empty state for unsupported contracts.
 * Copy is generic (SF-2, D11): the adapter decides which access models exist.
 */
import { ShieldOff } from 'lucide-react';

import { cn } from '@openzeppelin/ui-utils';

import { PageEmptyState } from '../Shared/PageEmptyState';

/**
 * Props for RolesEmptyState component
 */
export interface RolesEmptyStateProps {
  /** Contract name/label for context */
  contractName?: string;
  /** Additional CSS classes */
  className?: string;
}

/**
 * Build the description message based on whether contract name is provided
 */
function getDescription(contractName?: string): string {
  return `${contractName || 'This contract'} has no access control model that Role Manager can manage.`;
}

/**
 * RolesEmptyState - Empty state for unsupported contracts
 *
 * Displayed when the adapter reports no access control model the app can manage.
 * Reuses the shared PageEmptyState component for consistent styling.
 */
export function RolesEmptyState({ contractName, className }: RolesEmptyStateProps) {
  return (
    <div className={cn('space-y-6 p-6', className)}>
      <PageEmptyState
        icon={ShieldOff}
        title="No role-based access control"
        description={getDescription(contractName)}
      />
    </div>
  );
}
