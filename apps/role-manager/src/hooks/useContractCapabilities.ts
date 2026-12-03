/**
 * useContractCapabilities hook
 * Feature: 006-access-control-service
 *
 * Provides feature detection for access control contracts.
 * Determines what interfaces a contract supports (AccessControl, Ownable, etc.)
 * Uses react-query for caching and automatic refetching.
 */

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import type { RoleManagerRuntime } from '@/core/runtimeAdapter';

import { getAdapterContractType } from '../constants';
import { queryKeys } from './queryKeys';
import { useAccessControlService } from './useAccessControlService';

/**
 * Return type for useContractCapabilities hook
 */
export interface UseContractCapabilitiesReturn {
  /** Detected capabilities, or null if not yet loaded or unsupported */
  capabilities: AccessControlCapabilities | null;
  /** Whether the query is currently loading */
  isLoading: boolean;
  /** Whether no cached data exists yet (true even when query is disabled or just enabled) */
  isPending: boolean;
  /** Error if capability detection failed */
  error: Error | null;
  /** Function to manually refetch capabilities */
  refetch: () => Promise<void>;
  /** Whether the contract is supported. Same answer as `isContractSupported(capabilities)`. */
  isSupported: boolean;
}

// Use centralized query keys

/**
 * Hook that detects access control capabilities for a given contract.
 *
 * Uses the AccessControlService from the runtime to determine what
 * interfaces the contract implements (AccessControl, Ownable, etc.).
 *
 * @param runtime - The ecosystem runtime instance, or null if not loaded
 * @param contractAddress - The contract address to check
 * @param isContractRegistered - Whether the contract is registered with the AccessControlService (default: true for backwards compatibility)
 * @returns Object containing capabilities, loading state, error, and helper functions
 *
 * @example
 * ```tsx
 * const { runtime } = useNetworkAdapter(selectedNetwork);
 * const { capabilities, isLoading, isSupported } = useContractCapabilities(runtime, address, isContractRegistered);
 *
 * if (isLoading) return <Spinner />;
 * if (!isSupported) return <UnsupportedContractMessage />;
 *
 * return (
 *   <div>
 *     {capabilities.hasAccessControl && <RolesTab />}
 *     {capabilities.hasOwnable && <OwnershipTab />}
 *   </div>
 * );
 * ```
 */
export function useContractCapabilities(
  runtime: RoleManagerRuntime | null,
  contractAddress: string,
  isContractRegistered: boolean = true
): UseContractCapabilitiesReturn {
  // Get the access control service from the runtime
  const { service, isReady } = useAccessControlService(runtime);

  // Query for capabilities using react-query
  const {
    data: capabilities,
    isLoading,
    isPending,
    error,
    refetch: queryRefetch,
  } = useQuery({
    queryKey: queryKeys.contractCapabilities(contractAddress),
    queryFn: async (): Promise<AccessControlCapabilities> => {
      if (!service) {
        throw new Error('Access control service not available');
      }
      return service.getCapabilities(contractAddress);
    },
    // Only run query when we have a service, valid address, and contract is registered
    enabled: isReady && !!contractAddress && isContractRegistered,
    // Stale time of 5 minutes - capabilities don't change often
    staleTime: 5 * 60 * 1000,
    // Keep in cache for 30 minutes
    gcTime: 30 * 60 * 1000,
    // Don't retry on failure - let user manually retry
    retry: false,
  });

  // One definition of "supported" for the dialog and the pages (INV-13)
  const isSupported = useMemo(() => isContractSupported(capabilities), [capabilities]);

  // Wrap refetch to return void
  const refetch = async (): Promise<void> => {
    await queryRefetch();
  };

  return {
    capabilities: capabilities ?? null,
    isLoading,
    isPending,
    error: error as Error | null,
    refetch,
    isSupported,
  };
}

/**
 * Whether Role Manager accepts the contract.
 *
 * True when the adapter reports an access model the app understands (AccessControl, Ownable or
 * a single admin), or names the contract kind through `labels.contractType`. The label clause
 * admits a contract kind the adapter recognises that has nothing to manage; ui-types requires
 * adapters to set that label only for contract kinds they support.
 *
 * Reads the capabilities only, never the ecosystem, network or address (INV-14). The type
 * badge row uses the same four tests, so a supported contract always has a type badge (INV-10).
 *
 * @param capabilities - The capabilities to check
 * @returns true if the contract is supported; always a boolean (INV-9)
 */
export function isContractSupported(
  capabilities: AccessControlCapabilities | null | undefined
): boolean {
  if (!capabilities) return false;
  return (
    Boolean(capabilities.hasAccessControl) ||
    Boolean(capabilities.hasOwnable) ||
    capabilities.hasSingleAdmin === true ||
    getAdapterContractType(capabilities) !== null
  );
}
