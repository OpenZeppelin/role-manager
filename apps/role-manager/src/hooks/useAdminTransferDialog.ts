/**
 * useAdminTransferDialog hook
 * Feature: 016-two-step-admin-assignment
 * Updated by: 017-evm-access-control (Phase 6 — US5, T037)
 *
 * Hook that manages the state and logic for the Transfer Admin dialog.
 * Implements:
 * - Form validation (address, self-transfer, expiration)
 * - Transaction execution via useTransferAdminRole
 * - Dialog step transitions
 * - Adapter-driven expiration handling (required / none / contract-managed)
 *
 * Follows the useOwnershipTransferDialog pattern from spec 015.
 *
 * Updated by SF-3 (one-step admin transfer): with `transferMode: 'one-step'` the transfer is
 * immediate and cannot be undone, so this hook sends only from the form, only for the exact
 * address the user acknowledged, only while the page's action is enabled, and reports success
 * only once the contract's admin is the submitted address. Two-step mode is unchanged.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useDerivedAccountStatus } from '@openzeppelin/ui-react';
import type {
  ExecutionConfig,
  ExpirationMetadata,
  OperationResult,
  TxStatus,
} from '@openzeppelin/ui-types';
import { logger } from '@openzeppelin/ui-utils';

import type { DialogTransactionStep } from '../types/role-dialogs';
import {
  evaluateAdminReadBack,
  validateOneStepSubmission,
  type AdminTransferAction,
} from '../utils/admin-transfer';
import { requiresExpirationInput } from '../utils/expiration';
import { POST_MUTATION_POLL_WINDOW_MS } from './mutationPolling';
import { queryKeys } from './queryKeys';
import { useTransferAdminRole, type TransferAdminRoleArgs } from './useAccessControlMutations';
import { useCurrentBlock } from './useCurrentBlock';
import { useExpirationMetadata } from './useExpirationMetadata';
import { getAnalyticsNetworkContext, useRoleManagerAnalytics } from './useRoleManagerAnalytics';
import { useSelectedContract } from './useSelectedContract';
import { isUserRejectionError } from './useTransactionExecution';

// =============================================================================
// Types
// =============================================================================

/**
 * Form data for transfer admin dialog
 */
export interface TransferAdminFormData {
  /** The new admin's address */
  newAdminAddress: string;
  /** The expiration value as string (form input) — ledger number, block number, etc. */
  expirationBlock: string;
  /**
   * One-step mode only: the address the user acknowledged, '' when not acknowledged.
   * The acknowledgment counts only while this equals newAdminAddress.
   */
  acknowledgedAddress: string;
}

/** Set only when step is 'error'. 'unconfirmed' has no retry. */
export type AdminTransferErrorKind = 'failed' | 'unconfirmed';

/**
 * Options for useAdminTransferDialog hook
 */
export interface UseAdminTransferDialogOptions {
  /** Current admin address (for self-transfer validation) */
  currentAdmin: string;
  /** Callback when dialog should close */
  onClose: () => void;
  /** Callback on successful transfer (can be async for data refresh) */
  onSuccess?: () => void | Promise<void>;
  /** Default 'two-step'. */
  transferMode?: 'two-step' | 'one-step';
  /** One-step mode: the page's action state. Submission is refused unless its kind is 'enabled'. */
  transferAction?: AdminTransferAction;
}

/**
 * Return type for useAdminTransferDialog hook
 */
export interface UseAdminTransferDialogReturn {
  /** Current dialog step */
  step: DialogTransactionStep;
  /** Error message if step is 'error' */
  errorMessage: string | null;
  /** Current transaction status */
  txStatus: TxStatus;
  /** Whether wallet is connected */
  isWalletConnected: boolean;
  /** Whether expiration input is required (adapter says mode: 'required') */
  requiresExpiration: boolean;
  /** Current block for validation */
  currentBlock: number | null;
  /** Whether the error is a network disconnection error */
  isNetworkError: boolean;
  /** Adapter-driven expiration metadata for UI rendering decisions */
  expirationMetadata: ExpirationMetadata | undefined;
  /** Submit the transfer */
  submit: (data: TransferAdminFormData) => Promise<void>;
  /** Retry after error */
  retry: () => Promise<void>;
  /** Reset to initial state */
  reset: () => void;
  /** Set when step is 'error'; null otherwise. Two-step mode only ever reports 'failed'. */
  errorKind: AdminTransferErrorKind | null;
  /** One-step mode: the address sent in the last submission; null before one. */
  submittedAdmin: string | null;
  /** One-step mode: transaction id of the last submission; null until the mutation resolves. */
  transactionId: string | null;
  /** Return to the form from the cancelled or failed step without sending anything. */
  backToForm: () => void;
}

/** A one-step submission, bound to the contract it was sent to (INV-25). */
interface OneStepSubmission {
  readonly contractKey: string;
  readonly contractAddress: string;
  readonly submittedAdmin: string;
  readonly previousAdmin: string;
  /** Set once the mutation resolves. */
  transactionId: string | null;
}

const LOG_SOURCE = 'useAdminTransferDialog';

// =============================================================================
// Validation Helpers
// =============================================================================

/**
 * Validate self-transfer (cannot transfer to yourself)
 */
function validateSelfTransfer(newAdmin: string, currentAdmin: string): string | null {
  if (newAdmin.toLowerCase() === currentAdmin.toLowerCase()) {
    return 'Cannot transfer to yourself';
  }
  return null;
}

/**
 * Validate expiration value (must be strictly greater than current)
 * Note: currentBlock is guaranteed non-null when this is called (caller validates first)
 */
function validateExpiration(expirationBlock: number, currentBlock: number): string | null {
  if (expirationBlock <= currentBlock) {
    return `Expiration must be greater than current block (${currentBlock})`;
  }
  return null;
}

// =============================================================================
// Hook Implementation
// =============================================================================

/**
 * Hook that manages state and logic for the Transfer Admin dialog.
 *
 * Features:
 * - Validates address (self-transfer prevention)
 * - Validates expiration (must be in the future, only when mode is 'required')
 * - Handles transaction execution with proper state transitions
 * - Auto-closes dialog 1.5s after successful transaction
 * - Polls current block only when expiration input is required
 * - Adapter-driven expiration: 'required' | 'none' | 'contract-managed'
 *
 * @param options - Configuration including currentAdmin and callbacks
 * @returns Dialog state, actions, and derived values
 */
export function useAdminTransferDialog(
  options: UseAdminTransferDialogOptions
): UseAdminTransferDialogReturn {
  const { currentAdmin, onClose, onSuccess, transferMode = 'two-step', transferAction } = options;
  const isOneStep = transferMode === 'one-step';

  // =============================================================================
  // Context & External Data
  // =============================================================================

  const { selectedContract, runtime } = useSelectedContract();
  const contractAddress = selectedContract?.address ?? '';
  // Identifies the selected contract on its network, to bind a submission to it (INV-25)
  const contractKey = selectedContract?.id ?? contractAddress;
  const queryClient = useQueryClient();

  const { address: connectedAddress } = useDerivedAccountStatus();

  const { trackAdminTransferInitiated } = useRoleManagerAnalytics();

  // Mutation hook for admin transfer
  const transferAdminRole = useTransferAdminRole(runtime, contractAddress);

  // Adapter-driven expiration metadata (T037)
  const { metadata: expirationMetadata } = useExpirationMetadata(runtime, contractAddress, 'admin');

  // Derive whether expiration input is required from adapter metadata.
  // SF-3 INV-1: a one-step transfer has no expiration, whatever the metadata says
  const needsExpirationInput = !isOneStep && requiresExpirationInput(expirationMetadata);

  // Current block polling — only when expiration input is needed for validation
  const { currentBlock } = useCurrentBlock(runtime, {
    enabled: needsExpirationInput,
    pollInterval: 5000,
  });

  // =============================================================================
  // Store Form Data for Retry
  // =============================================================================

  const lastFormDataRef = useRef<TransferAdminFormData | null>(null);

  // =============================================================================
  // Internal State for Validation Errors
  // =============================================================================

  const [step, setStep] = useState<DialogTransactionStep>('form');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // =============================================================================
  // One-Step State (SF-3)
  // =============================================================================

  const [oneStepErrorKind, setOneStepErrorKind] = useState<AdminTransferErrorKind | null>(null);
  const [submittedAdmin, setSubmittedAdmin] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);

  // The step as of the last one-step transition, readable in the same tick it was set. State
  // alone would let two submits in one tick both see 'form' (INV-19).
  const oneStepStepRef = useRef<DialogTransactionStep>('form');
  // The submission in flight. Its identity is the token every late result is checked against,
  // so a result that belongs to an earlier submission or an earlier open is ignored (INV-24).
  const submissionRef = useRef<OneStepSubmission | null>(null);
  const deadlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The latest action, admin and callback, so a submit captured by an earlier render still
  // judges by what the page shows now (INV-18)
  const latestRef = useRef({ transferAction, currentAdmin, onSuccess });
  useEffect(() => {
    latestRef.current = { transferAction, currentAdmin, onSuccess };
  });

  const clearDeadlineTimer = useCallback(() => {
    if (deadlineTimerRef.current !== null) {
      clearTimeout(deadlineTimerRef.current);
      deadlineTimerRef.current = null;
    }
  }, []);

  const goToOneStepStep = useCallback(
    (
      next: DialogTransactionStep,
      kind: AdminTransferErrorKind | null = null,
      message: string | null = null
    ) => {
      oneStepStepRef.current = next;
      setStep(next);
      setOneStepErrorKind(kind);
      setErrorMessage(message);
    },
    []
  );

  /**
   * Ends the read-back wait when the contract's admin decides it. The only place a one-step
   * transfer becomes 'success' (INV-21, INV-26).
   */
  const settleReadBack = useCallback(
    (submission: OneStepSubmission, admin: string | null | undefined, deadlineReached: boolean) => {
      if (submissionRef.current !== submission || oneStepStepRef.current !== 'confirming') return;

      const verdict = evaluateAdminReadBack({
        submittedAdmin: submission.submittedAdmin,
        previousAdmin: submission.previousAdmin,
        currentAdmin: admin,
        deadlineReached,
      });
      if (verdict === 'waiting') return;

      clearDeadlineTimer();

      if (verdict === 'unconfirmed') {
        goToOneStepStep('error', 'unconfirmed');
        logger.warn(
          LOG_SOURCE,
          `Admin transfer not confirmed for contract ${submission.contractAddress} (transaction ${submission.transactionId ?? 'unknown'})`
        );
        return;
      }

      goToOneStepStep('success');
      // The transfer is confirmed. A failing refresh callback must not change that screen.
      Promise.resolve()
        .then(() => latestRef.current.onSuccess?.())
        .catch((error: unknown) => {
          logger.warn(
            LOG_SOURCE,
            'onSuccess callback failed after a confirmed admin transfer',
            error
          );
        });
    },
    [clearDeadlineTimer, goToOneStepStep]
  );

  // =============================================================================
  // Custom onSuccess wrapper to call user's onSuccess
  // =============================================================================

  const handleSuccess = useCallback(
    async (_result: OperationResult) => {
      setStep('success');
      trackAdminTransferInitiated(getAnalyticsNetworkContext(runtime));
      // Await onSuccess to ensure data is refetched before auto-close
      // Silently catch errors - transaction already succeeded, don't block dialog close
      try {
        await onSuccess?.();
      } catch {
        // Error in callback shouldn't block dialog close since transaction succeeded
      }

      // Auto-close after delay
      setTimeout(() => {
        onClose();
      }, 1500);
    },
    [onSuccess, onClose, trackAdminTransferInitiated, runtime]
  );

  // =============================================================================
  // Transaction Execution Helper
  // =============================================================================

  const executeTransaction = useCallback(
    async (args: TransferAdminRoleArgs) => {
      setStep('pending');
      setErrorMessage(null);

      try {
        const result = await transferAdminRole.mutateAsync(args);
        handleSuccess(result);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));

        if (isUserRejectionError(err)) {
          setStep('cancelled');
        } else {
          setStep('error');
          setErrorMessage(err.message);
        }
      }
    },
    [transferAdminRole, handleSuccess]
  );

  // =============================================================================
  // One-Step Submit and Read-Back (SF-3)
  // =============================================================================

  const submitOneStep = useCallback(
    async (data: TransferAdminFormData) => {
      // INV-19 (A7): one transaction per visit to the form; a double click sends nothing more
      if (oneStepStepRef.current !== 'form') return;

      // INV-17, INV-18: the second lock, independent of the form's disabled button. Judged by
      // the latest action and admin, and by the exact address that was acknowledged.
      const { transferAction: latestAction, currentAdmin: latestAdmin } = latestRef.current;
      const refusal = validateOneStepSubmission({
        action: latestAction ?? { kind: 'hidden' },
        currentAdmin: latestAdmin,
        newAdminAddress: data.newAdminAddress,
        acknowledgedAddress: data.acknowledgedAddress,
      });
      if (refusal !== null) return;

      const submission: OneStepSubmission = {
        contractKey,
        contractAddress,
        submittedAdmin: data.newAdminAddress,
        previousAdmin: latestAdmin,
        transactionId: null,
      };
      submissionRef.current = submission;
      setSubmittedAdmin(submission.submittedAdmin);
      setTransactionId(null);
      goToOneStepStep('pending');

      let result: OperationResult;
      try {
        // INV-19: no expiration, wallet execution only
        result = await transferAdminRole.mutateAsync({
          newAdmin: submission.submittedAdmin,
          executionConfig: { method: 'eoa', allowAny: true } as ExecutionConfig,
        });
      } catch (error) {
        if (submissionRef.current !== submission) return;
        const err = error instanceof Error ? error : new Error(String(error));

        if (isUserRejectionError(err)) {
          goToOneStepStep('cancelled');
          return;
        }

        goToOneStepStep('error', 'failed', err.message);
        // INV-28: show whatever the chain holds; the dialog does not reinterpret the error
        queryClient
          .refetchQueries({ queryKey: queryKeys.contractAdminInfo(submission.contractAddress) })
          .catch((refetchError: unknown) => {
            logger.warn(LOG_SOURCE, 'Admin refetch after a failed transfer failed', refetchError);
          });
        return;
      }

      // Closed, reset or unmounted while the wallet was open: this result belongs to no one
      if (submissionRef.current !== submission) return;

      submission.transactionId = typeof result?.id === 'string' ? result.id : null;
      setTransactionId(submission.transactionId);
      trackAdminTransferInitiated(getAnalyticsNetworkContext(runtime));
      // The mutation resolving is not success (INV-26). The read-back effect below looks at
      // the admin at once and on every change; this timer bounds the wait (INV-27).
      goToOneStepStep('confirming');

      clearDeadlineTimer();
      deadlineTimerRef.current = setTimeout(() => {
        deadlineTimerRef.current = null;
        const adminInfoKey = queryKeys.contractAdminInfo(submission.contractAddress);
        queryClient
          .refetchQueries({ queryKey: adminInfoKey })
          .catch((refetchError: unknown) => {
            logger.warn(LOG_SOURCE, 'Admin refetch at the read-back deadline failed', refetchError);
          })
          .finally(() => {
            // Read the submission's own contract from the cache, not whichever contract the
            // page shows now. A failed read keeps the last known admin.
            const cached = queryClient.getQueryData<{ admin?: string | null } | null>(adminInfoKey);
            settleReadBack(submission, cached?.admin, true);
          });
      }, POST_MUTATION_POLL_WINDOW_MS);
    },
    [
      contractKey,
      contractAddress,
      transferAdminRole,
      queryClient,
      runtime,
      trackAdminTransferInitiated,
      goToOneStepStep,
      clearDeadlineTimer,
      settleReadBack,
    ]
  );

  // =============================================================================
  // Submit Handler with Validation
  // =============================================================================

  const submit = useCallback(
    async (data: TransferAdminFormData) => {
      if (isOneStep) {
        await submitOneStep(data);
        return;
      }

      // Store for retry
      lastFormDataRef.current = data;

      // Validate self-transfer
      const selfTransferError = validateSelfTransfer(data.newAdminAddress, currentAdmin);
      if (selfTransferError) {
        setStep('error');
        setErrorMessage(selfTransferError);
        return;
      }

      // Parse expiration (0 when not required — e.g., EVM contract-managed)
      const expirationBlock = needsExpirationInput ? parseInt(data.expirationBlock, 10) || 0 : 0;

      // Validate expiration only when the adapter requires user input
      if (needsExpirationInput) {
        // Check if expiration is provided (form-level validation)
        if (!data.expirationBlock || !data.expirationBlock.trim()) {
          setStep('error');
          setErrorMessage('Expiration is required for this transfer');
          return;
        }

        // Ensure current block is available for validation
        if (currentBlock === null) {
          setStep('error');
          setErrorMessage(
            'Unable to validate expiration: current block not available. Please try again.'
          );
          return;
        }

        // Validate expiration is in the future (business logic validation)
        const expirationError = validateExpiration(expirationBlock, currentBlock);
        if (expirationError) {
          setStep('error');
          setErrorMessage(expirationError);
          return;
        }
      }

      // Execute the transaction
      await executeTransaction({
        newAdmin: data.newAdminAddress,
        expirationBlock,
        executionConfig: { method: 'eoa', allowAny: true } as ExecutionConfig,
      });
    },
    [isOneStep, submitOneStep, currentAdmin, needsExpirationInput, currentBlock, executeTransaction]
  );

  // =============================================================================
  // Retry with Stored Form Data
  // FR-028a: Retry uses same form parameters (stored in lastFormDataRef)
  // FR-028b: Re-validate expiration against current block before submission
  // =============================================================================

  // SF-3 INV-20: in one-step mode nothing re-submits without the form. Only the cancelled and
  // failed steps lead back; the unconfirmed step is left by closing the dialog.
  const backToForm = useCallback(() => {
    if (step !== 'cancelled' && !(step === 'error' && oneStepErrorKind !== 'unconfirmed')) return;
    oneStepStepRef.current = 'form';
    setStep('form');
    setErrorMessage(null);
    setOneStepErrorKind(null);
  }, [step, oneStepErrorKind]);

  const retry = useCallback(async () => {
    if (isOneStep) {
      backToForm();
      return;
    }

    const formData = lastFormDataRef.current;
    if (!formData) return;

    // Parse expiration
    const expirationBlock = needsExpirationInput ? parseInt(formData.expirationBlock, 10) || 0 : 0;

    // FR-028b: Re-validate expiration against current block before retry
    // Only when expiration input is required
    if (needsExpirationInput) {
      if (currentBlock === null) {
        setStep('error');
        setErrorMessage(
          'Unable to validate expiration: current block not available. Please try again.'
        );
        return;
      }

      const expirationError = validateExpiration(expirationBlock, currentBlock);
      if (expirationError) {
        setStep('error');
        setErrorMessage(expirationError);
        return;
      }
    }

    // Re-execute the transaction
    await executeTransaction({
      newAdmin: formData.newAdminAddress,
      expirationBlock,
      executionConfig: { method: 'eoa', allowAny: true } as ExecutionConfig,
    });
  }, [isOneStep, backToForm, needsExpirationInput, currentBlock, executeTransaction]);

  // =============================================================================
  // Reset Function
  // =============================================================================

  const reset = useCallback(() => {
    setStep('form');
    setErrorMessage(null);
    lastFormDataRef.current = null;
    // SF-3: forget the one-step submission, so no late result or timer touches a later visit
    submissionRef.current = null;
    clearDeadlineTimer();
    oneStepStepRef.current = 'form';
    setOneStepErrorKind(null);
    setSubmittedAdmin(null);
    setTransactionId(null);
    transferAdminRole.reset();
  }, [transferAdminRole, clearDeadlineTimer]);

  // =============================================================================
  // One-Step Read-Back Effects (SF-3)
  // =============================================================================

  // INV-25: a submission belongs to the contract it was sent to. If another contract is
  // selected before the dialog is done, reset and close; never compare the other contract's admin.
  // Declared before the read-back effect so it runs first in the same commit.
  useEffect(() => {
    const submission = submissionRef.current;
    if (submission !== null && submission.contractKey !== contractKey) {
      reset();
      onClose();
    }
  }, [contractKey, reset, onClose]);

  // INV-27: look at the admin on entering 'confirming' and on every change of it
  useEffect(() => {
    if (step !== 'confirming') return;
    const submission = submissionRef.current;
    if (submission === null || submission.contractKey !== contractKey) return;
    settleReadBack(submission, currentAdmin, false);
  }, [step, currentAdmin, contractKey, settleReadBack]);

  // INV-24: nothing left behind on unmount
  useEffect(
    () => () => {
      submissionRef.current = null;
      clearDeadlineTimer();
    },
    [clearDeadlineTimer]
  );

  // =============================================================================
  // Transaction Status
  // =============================================================================

  const txStatus = transferAdminRole.status;

  // =============================================================================
  // Derived State
  // =============================================================================

  const isWalletConnected = !!connectedAddress;

  // Network error detection
  const isNetworkError = transferAdminRole.isNetworkError;

  // =============================================================================
  // Return
  // =============================================================================

  return {
    // State
    step,
    errorMessage,
    txStatus,
    isWalletConnected,
    requiresExpiration: needsExpirationInput,
    currentBlock: needsExpirationInput ? currentBlock : null,
    isNetworkError,
    expirationMetadata,

    // SF-3: non-null exactly when step is 'error'; two-step only ever reports 'failed'
    errorKind: step === 'error' ? (oneStepErrorKind ?? 'failed') : null,
    submittedAdmin,
    transactionId,

    // Actions
    submit,
    retry,
    reset,
    backToForm,
  };
}
