/**
 * useDashboardData hook
 * Feature: 007-dashboard-real-data
 *
 * Aggregates data from useContractRolesEnriched and useContractOwnership
 * for Dashboard display. Computes derived values like unique account
 * counts and combines loading/error states.
 *
 * Performance optimization: Uses useContractRolesEnriched which, after fetching,
 * also populates the basic roles cache via setQueryData. This enables cross-page
 * cache sharing - when user navigates to Roles page, data is already cached.
 */

import { useCallback, useMemo, useState } from 'react';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';

import { ADMIN_UNREADABLE_MESSAGE } from '../constants';
import type { UseDashboardDataReturn } from '../types/dashboard';
import {
  buildAdminRole,
  getAccessModel,
  getSingleAdminAccount,
  hasNoEnumeratedRolesByDesign,
} from '../utils/admin-role';
import { getUniqueAccountsCount } from '../utils/deduplication';
import { generateSnapshotFilename } from '../utils/snapshot';
import type { SnapshotAlias } from './useAccessControlMutations';
import { useExportSnapshot } from './useAccessControlMutations';
import { useContractCapabilities } from './useContractCapabilities';
import { useContractAdminInfo, useContractOwnership } from './useContractData';
import { useContractRolesEnriched } from './useContractRolesEnriched';
import { getAnalyticsNetworkContext, useRoleManagerAnalytics } from './useRoleManagerAnalytics';

/** Snapshots are always downloaded as JSON (see useExportSnapshot). */
const SNAPSHOT_EXPORT_FORMAT = 'json';

/**
 * Options for useDashboardData hook
 */
export interface UseDashboardDataOptions {
  /** Network identifier for export metadata */
  networkId: string;
  /** Human-readable network name for export metadata */
  networkName: string;
  /** Alias-resolved display label for export metadata */
  label?: string | null;
  /** Aliases to embed in the exported snapshot for round-trip import/export */
  aliases?: SnapshotAlias[];
  /** Whether the contract has been registered with the service (required for Stellar) */
  isContractRegistered?: boolean;
}

/**
 * Hook that aggregates all data needed for the Dashboard page.
 *
 * Combines roles and ownership data from the underlying hooks,
 * computes statistics like unique account counts, and provides
 * unified loading/error states.
 *
 * @param adapter - The contract adapter instance, or null if not loaded
 * @param contractAddress - The contract address to fetch data for
 * @param options - Configuration options including network info and contract label
 * @returns Object containing all Dashboard data and actions
 *
 * @example
 * ```tsx
 * const {
 *   rolesCount,
 *   uniqueAccountsCount,
 *   isLoading,
 *   hasError,
 *   refetch,
 *   exportSnapshot,
 *   isExporting,
 * } = useDashboardData(adapter, contractAddress, {
 *   networkId: 'stellar-testnet',
 *   networkName: 'Stellar Testnet',
 *   label: 'My Token Contract', // resolved from alias system
 *   isContractRegistered: true,
 * });
 *
 * if (isLoading) return <Spinner />;
 * if (hasError) return <ErrorState onRetry={refetch} />;
 *
 * return (
 *   <>
 *     <StatsCard title="Roles" count={rolesCount} />
 *     <Button onClick={exportSnapshot} disabled={isExporting}>
 *       {isExporting ? 'Exporting...' : 'Download Snapshot'}
 *     </Button>
 *   </>
 * );
 * ```
 */
export function useDashboardData(
  runtime: RoleManagerRuntime | null,
  contractAddress: string,
  options: UseDashboardDataOptions
): UseDashboardDataReturn {
  const { networkId, networkName, label, aliases, isContractRegistered = true } = options;
  // Track refreshing state separately from initial load
  const [isRefreshing, setIsRefreshing] = useState(false);

  const { trackSnapshotExported } = useRoleManagerAnalytics();
  const handleSnapshotExported = useCallback(() => {
    trackSnapshotExported(SNAPSHOT_EXPORT_FORMAT, getAnalyticsNetworkContext(runtime));
  }, [trackSnapshotExported, runtime]);

  // Detect capabilities to gate ownership query (prevents errors on AccessControl-only contracts)
  const {
    capabilities,
    isPending: capabilitiesPending,
    error: capabilitiesError,
    refetch: capabilitiesRefetch,
  } = useContractCapabilities(runtime, contractAddress, isContractRegistered);
  const hasOwnableCapability = capabilities?.hasOwnable ?? false;
  // SF-2: the single admin counts as one role and one account (INV-6)
  const hasSingleAdmin = capabilities?.hasSingleAdmin === true;
  const accessModel = getAccessModel(capabilities);

  // Fetch enriched roles data for cross-page cache sharing.
  // After fetching, useContractRolesEnriched populates the basic roles cache via setQueryData,
  // so when navigating to Roles page it doesn't need to make another RPC call.
  const {
    roles: enrichedRoles,
    isPending: rolesPending,
    isSettling: rolesSettling,
    hasError: rolesHasError,
    errorMessage: rolesErrorMessage,
    canRetry: rolesCanRetry,
    refetch: rolesRefetch,
  } = useContractRolesEnriched(runtime, contractAddress, isContractRegistered, {
    // SF-2: single-admin and no-admin contracts have no enumerated roles by design, so an empty
    // list is final; skip the settle poll that would keep the cards loading ~10 s. Standard
    // contracts, and any contract whose capabilities are not loaded yet, settle as before.
    settleWhenEmpty: !hasNoEnumeratedRolesByDesign(accessModel),
  });

  // Convert enriched roles to basic format for counting
  // (enriched roles have { role, members: { address, grantedAt }[] })
  const roles = useMemo(
    () =>
      enrichedRoles.map((er) => ({
        role: er.role,
        members: er.members.map((m) => m.address),
      })),
    [enrichedRoles]
  );

  // Fetch ownership data
  // Only fetch when contract has Ownable capability (prevents errors on AccessControl-only contracts)
  const {
    isPending: ownershipPending,
    hasError: ownershipHasError,
    errorMessage: ownershipErrorMessage,
    canRetry: ownershipCanRetry,
    refetch: ownershipRefetch,
  } = useContractOwnership(runtime, contractAddress, isContractRegistered, hasOwnableCapability);

  // SF-2: the single admin, from the one shared admin query (INV-10, INV-19)
  const {
    adminInfo,
    isPending: adminQueryPending,
    hasError: adminHasError,
    errorMessage: adminErrorMessage,
    canRetry: adminCanRetry,
    refetch: adminRefetch,
  } = useContractAdminInfo(runtime, contractAddress, isContractRegistered, hasSingleAdmin);
  const adminPending = hasSingleAdmin && adminQueryPending;
  // INV-28: settled with nothing is an error, not "no admin"
  const adminUnreadable = hasSingleAdmin && !adminQueryPending && !adminHasError && !adminInfo;
  const singleAdminError = hasSingleAdmin && (adminHasError || adminUnreadable);

  // Admin role and account as the Roles and Authorized Accounts pages derive them (INV-6)
  const hasSingleAdminRole = useMemo(
    () => hasSingleAdmin && buildAdminRole({ capabilities, adminInfo }) !== null,
    [hasSingleAdmin, capabilities, adminInfo]
  );
  const singleAdminAddress = useMemo(
    () => getSingleAdminAccount(capabilities, adminInfo)?.address ?? null,
    [capabilities, adminInfo]
  );

  // INV-27 (A4): no count while capabilities failed, or while a single admin is pending,
  // failed or unreadable; the cards show loading or error instead of a false 0
  const countsUnavailable = !!capabilitiesError || adminPending || singleAdminError;

  // Use isPending (not isLoading) from TanStack Query v5 for count guards.
  // isPending is true whenever no cached data exists — this covers all gaps:
  //   - query disabled (enabled: false, e.g. waiting for contract registration)
  //   - query just enabled but fetch not yet scheduled
  //   - query actively fetching for the first time
  // isSettling extends this: the query resolved with empty data but the indexer
  // may still be initializing. Return null (loading skeleton) instead of showing 0.
  const rolesCount = useMemo(() => {
    if (!runtime || !contractAddress) return null;
    if (rolesPending || rolesSettling || countsUnavailable) return null;
    return roles.length + (hasSingleAdminRole ? 1 : 0);
  }, [
    runtime,
    contractAddress,
    rolesPending,
    rolesSettling,
    countsUnavailable,
    roles.length,
    hasSingleAdminRole,
  ]);

  // Compute unique accounts count using Set-based deduplication
  // SF-2 INV-6, INV-12: the single admin is added once, matching role members ignoring case
  const uniqueAccountsCount = useMemo(() => {
    if (!runtime || !contractAddress) return null;
    if (rolesPending || rolesSettling || countsUnavailable) return null;
    const roleMembersCount = getUniqueAccountsCount(roles);
    if (singleAdminAddress === null) return roleMembersCount;
    const adminKey = singleAdminAddress.toLowerCase();
    const adminIsMember = roles.some((role) =>
      role.members.some((member) => member.toLowerCase() === adminKey)
    );
    return roleMembersCount + (adminIsMember ? 0 : 1);
  }, [
    runtime,
    contractAddress,
    rolesPending,
    rolesSettling,
    countsUnavailable,
    roles,
    singleAdminAddress,
  ]);

  // Determine capability flags from detected capabilities (more reliable than inference)
  const hasAccessControl = useMemo(() => {
    return capabilities?.hasAccessControl ?? false;
  }, [capabilities]);

  const hasOwnable = useMemo(() => {
    return hasOwnableCapability;
  }, [hasOwnableCapability]);

  // SF-2 INV-6: single-admin and named no-admin contracts show their count, not "Not supported"
  const isRolesCountSupported =
    hasAccessControl || accessModel === 'single-admin' || accessModel === 'none';

  // Combined loading state using isPending from TanStack Query v5.
  // isPending is true whenever no cached data exists, covering all timing gaps:
  //   - query disabled (waiting for contract registration or adapter)
  //   - query just enabled but fetch not yet scheduled
  //   - query actively fetching for the first time
  // rolesSettling covers the gap where the query resolved with empty data but
  // the indexer is still initializing — keeps the loading skeleton visible.
  // Ownership is only expected to have data when the contract supports Ownable.
  // SF-2 INV-29: a single admin keeps the cards loading until its read settles.
  const isLoading =
    capabilitiesPending ||
    rolesPending ||
    rolesSettling ||
    (hasOwnableCapability && ownershipPending) ||
    adminPending;

  // Combined error state
  // SF-2 INV-27 (A4, confirmed 2026-12-03): a failed capabilities read is an error with retry
  // for every contract. INV-28: so is a failed or unreadable single admin.
  const hasError = rolesHasError || ownershipHasError || singleAdminError || !!capabilitiesError;

  // Combined error message (roles, then ownership, then admin, then capabilities)
  const errorMessage = useMemo(() => {
    if (rolesErrorMessage) return rolesErrorMessage;
    if (ownershipErrorMessage) return ownershipErrorMessage;
    if (singleAdminError) return adminErrorMessage ?? ADMIN_UNREADABLE_MESSAGE;
    if (capabilitiesError) return capabilitiesError.message;
    return null;
  }, [
    rolesErrorMessage,
    ownershipErrorMessage,
    singleAdminError,
    adminErrorMessage,
    capabilitiesError,
  ]);

  // Can retry if any can be retried
  const canRetry =
    rolesCanRetry ||
    ownershipCanRetry ||
    (singleAdminError && (adminUnreadable || adminCanRetry)) ||
    !!capabilitiesError;

  // Combined refetch function - refetches applicable queries in parallel
  // Throws on error to allow caller to handle (e.g., show toast notification)
  const refetch = useCallback(async (): Promise<void> => {
    setIsRefreshing(true);
    try {
      const refetchPromises = [rolesRefetch()];
      // Only refetch ownership if the contract has Ownable capability
      if (hasOwnableCapability) {
        refetchPromises.push(ownershipRefetch());
      }
      // SF-2 INV-24: re-read the single admin with the rest
      if (hasSingleAdmin) {
        refetchPromises.push(adminRefetch());
      }
      // A4: a failed capabilities read is retried too
      if (capabilitiesError) {
        refetchPromises.push(capabilitiesRefetch());
      }
      const results = await Promise.allSettled(refetchPromises);
      // Check if any refetch failed and throw an aggregated error
      const failures = results.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );
      if (failures.length > 0) {
        // Throw the first error message to signal refresh failed
        const errorMessage =
          failures[0].reason instanceof Error
            ? failures[0].reason.message
            : 'Failed to refresh data';
        throw new Error(errorMessage);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [
    rolesRefetch,
    ownershipRefetch,
    hasOwnableCapability,
    adminRefetch,
    hasSingleAdmin,
    capabilitiesRefetch,
    capabilitiesError,
  ]);

  // Generate custom filename for snapshot export using truncated address and timestamp
  const snapshotFilename = useMemo(() => {
    if (!contractAddress) return undefined;
    return generateSnapshotFilename(contractAddress, { withExtension: false });
  }, [contractAddress]);

  // Export functionality using useExportSnapshot hook
  const {
    exportSnapshot: doExportSnapshot,
    isExporting,
    error: exportSnapshotError,
  } = useExportSnapshot(runtime, contractAddress, {
    networkId,
    networkName,
    label,
    aliases,
    filename: snapshotFilename,
    onSuccess: handleSnapshotExported,
  });

  // Wrap exportSnapshot to handle void return type expected by UseDashboardDataReturn
  const exportSnapshot = useCallback((): void => {
    void doExportSnapshot();
  }, [doExportSnapshot]);

  return {
    // Contract info (null handled at Dashboard level via useSelectedContract)
    contractInfo: null,

    // Statistics
    rolesCount,
    uniqueAccountsCount,
    hasAccessControl,
    hasOwnable,
    isRolesCountSupported,
    accessModel,

    // State flags
    isLoading,
    isRefreshing,
    hasError,
    errorMessage,
    canRetry,

    // Actions
    refetch,

    // Export
    exportSnapshot,
    isExporting,
    exportError: exportSnapshotError?.message ?? null,
  };
}
