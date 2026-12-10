/**
 * TransferAdminDialog Component
 * Feature: 016-two-step-admin-assignment
 * Updated by: 017-evm-access-control (Phase 6 — US5, T038)
 *
 * Dialog for initiating admin role transfers.
 * Accessible from the Roles page via the "Transfer Admin" button.
 *
 * Implements:
 * - T024: Dialog with address input, expiration input (adapter-driven)
 * - Adapter-driven expiration handling (required / none / contract-managed)
 * - Current block display for expiration validation (only when mode: 'required')
 * - Transaction state rendering using DialogTransactionStates
 * - Close-during-transaction confirmation prompt
 * - Wallet disconnection handling
 *
 * Key behaviors:
 * - Address validation via adapter.isValidAddress()
 * - Self-transfer prevention
 * - Expiration validation (must be greater than current value, only when required)
 * - Accept schedule info for EVM AccessControlDefaultAdminRules (contract-managed)
 * - Transaction state feedback (pending, success, error, cancelled)
 * - Auto-close after 1.5s success display
 *
 * Follows the TransferOwnershipDialog pattern from spec 015.
 *
 * One-step admin transfer: with `transferMode="one-step"` the dialog says the
 * transfer is immediate and cannot be undone, asks for no expiration, requires an
 * acknowledgment of the exact address, and reports success only once the contract shows the
 * new admin. The success screen shows the transaction id when there is one. Two-step mode renders and behaves as before.
 */

import { AlertCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@openzeppelin/ui-components';
import { cn } from '@openzeppelin/ui-utils';

import { getEcosystemMetadata } from '@/core/ecosystems/ecosystemManager';

import {
  ADMIN_ROLE_NAME,
  ADMIN_SELF_TRANSFER_ERROR,
  ADMIN_TRANSFER_CANCELLED_MESSAGE,
  ADMIN_TRANSFER_CONFIRMING_DESCRIPTION,
  ADMIN_TRANSFER_CONFIRMING_TITLE,
  ADMIN_TRANSFER_PENDING_DESCRIPTION,
  ADMIN_TRANSFER_PENDING_TITLE,
  ADMIN_TRANSFER_SUCCESS_TITLE,
  ADMIN_TRANSFER_TRANSACTION_LABEL,
  ADMIN_TRANSFER_UNCONFIRMED_MESSAGE,
  ADMIN_TRANSFER_UNCONFIRMED_TITLE,
  adminTransferSuccessDescription,
  IMMEDIATE_ADMIN_TRANSFER_ACTION_LABEL,
  IMMEDIATE_ADMIN_TRANSFER_DESCRIPTION,
  IMMEDIATE_ADMIN_TRANSFER_TITLE,
  IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE,
  IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL,
  IMMEDIATE_TRANSFER_ADDRESS_LABEL,
  immediateAdminTransferWarning,
} from '../../constants';
import { useBlockTime } from '../../context/useBlockTime';
import { useAdminTransferDialog } from '../../hooks/useAdminTransferDialog';
import type { TransferAdminFormData } from '../../hooks/useAdminTransferDialog';
import { useDebounce } from '../../hooks/useDebounce';
import { useSelectedContract } from '../../hooks/useSelectedContract';
import { isSameAddress, type AdminTransferAction } from '../../utils/admin-transfer';
import { calculateBlockExpiration, formatTimeEstimateDisplay } from '../../utils/block-time';
import {
  getContractManagedDescription,
  getCurrentValueLabel,
  getExpirationLabel,
  getExpirationPlaceholder,
  isContractManagedExpiration,
} from '../../utils/expiration';
import { createGetTransactionUrl } from '../../utils/explorer-urls';
import {
  AddressFieldWithResolvedPreview,
  ConfirmCloseDialog,
  DialogCancelledState,
  DialogErrorState,
  DialogPendingState,
  DialogSuccessState,
  ImmediateTransferAcknowledgment,
  WalletDisconnectedAlert,
} from '../Shared';

/** Shown in the empty address field when the ecosystem supplies no example address. */
const ADDRESS_PLACEHOLDER_FALLBACK = 'Enter address';

const EMPTY_FORM: TransferAdminFormData = {
  newAdminAddress: '',
  expirationBlock: '',
  acknowledgedAddress: '',
};

// =============================================================================
// Types
// =============================================================================

/**
 * Props for TransferAdminDialog component
 */
export interface TransferAdminDialogProps {
  /** Whether dialog is open */
  open: boolean;
  /** Callback when open state changes */
  onOpenChange: (open: boolean) => void;
  /** Current admin address (for self-transfer validation) */
  currentAdmin: string;
  /**
   * Whether there is an existing pending transfer
   * When true, shows a warning that the new transfer will replace the existing one
   */
  hasPendingAdminTransfer?: boolean;
  /** Callback when transaction succeeds (for parent to refresh data) */
  onSuccess?: () => void;
  /** Default 'two-step'. */
  transferMode?: 'two-step' | 'one-step';
  /** One-step mode: the page's action state. Nothing is sent unless it is 'enabled'. */
  transferAction?: AdminTransferAction;
  /** One-step mode: the admin role's display name for the warning and success sentences. */
  adminName?: string;
}

// =============================================================================
// Component
// =============================================================================

/**
 * TransferAdminDialog - Dialog for initiating admin role transfers
 *
 * @example
 * ```tsx
 * <TransferAdminDialog
 *   open={transferAdminDialogOpen}
 *   onOpenChange={setTransferAdminDialogOpen}
 *   currentAdmin={adminInfo?.admin ?? ''}
 *   hasPendingAdminTransfer={adminState === 'pending'}
 *   onSuccess={() => refetchAdminInfo()}
 * />
 * ```
 */
export function TransferAdminDialog({
  open,
  onOpenChange,
  currentAdmin,
  hasPendingAdminTransfer = false,
  onSuccess,
  transferMode = 'two-step',
  transferAction,
  adminName = ADMIN_ROLE_NAME,
}: TransferAdminDialogProps) {
  const isOneStep = transferMode === 'one-step';

  // Track confirmation dialog state
  const [showConfirmClose, setShowConfirmClose] = useState(false);

  // Dialog state and logic
  const {
    step,
    errorMessage,
    txStatus,
    isWalletConnected,
    requiresExpiration,
    currentBlock,
    isNetworkError,
    expirationMetadata,
    submit,
    retry,
    reset,
    errorKind,
    submittedAdmin,
    transactionId,
    backToForm,
  } = useAdminTransferDialog({
    currentAdmin,
    onClose: () => onOpenChange(false),
    onSuccess,
    transferMode,
    transferAction,
  });

  // Get adapter for address validation
  const { runtime, isRuntimeLoading } = useSelectedContract();

  // React Hook Form setup
  const form = useForm<TransferAdminFormData>({
    defaultValues: EMPTY_FORM,
    mode: 'onChange',
  });

  const formReset = form.reset;
  const formSetValue = form.setValue;

  // Reset state when dialog opens
  const wasOpenRef = useRef(open);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      reset();
      formReset(EMPTY_FORM);
    }
    wasOpenRef.current = open;
  }, [open, reset, formReset]);

  // Handle dialog close with confirmation during transaction
  const handleClose = useCallback(
    (isOpen: boolean) => {
      if (isOpen) return;

      if (step === 'pending' || step === 'confirming') {
        setShowConfirmClose(true);
        return;
      }
      reset();
      formReset();
      onOpenChange(false);
    },
    [step, reset, formReset, onOpenChange]
  );

  // Confirm close during transaction
  const handleConfirmClose = useCallback(() => {
    setShowConfirmClose(false);
    reset();
    formReset();
    onOpenChange(false);
  }, [reset, formReset, onOpenChange]);

  // Cancel confirmation and return to transaction
  const handleCancelConfirmClose = useCallback(() => {
    setShowConfirmClose(false);
  }, []);

  // Handle cancel button
  const handleCancel = useCallback(() => {
    handleClose(false);
  }, [handleClose]);

  // Handle back from cancelled state
  const handleBackFromCancelled = useCallback(() => {
    // Use retry() instead of reset() to preserve form inputs for retry
    retry();
  }, [retry]);

  // One-step Back and Try Again return to the form with the address kept and the
  // tick cleared, so the next transaction needs a new acknowledgment and a new click
  const handleBackToOneStepForm = useCallback(() => {
    formSetValue('acknowledgedAddress', '');
    backToForm();
  }, [formSetValue, backToForm]);

  // Handle form submission
  const handleSubmit = useCallback(
    async (data: TransferAdminFormData) => {
      await submit(data);
    },
    [submit]
  );

  // Dialog title and description — adapt to expiration mode
  const dialogTitle = isOneStep ? IMMEDIATE_ADMIN_TRANSFER_TITLE : 'Initiate Admin Transfer';
  const dialogDescription = isOneStep
    ? IMMEDIATE_ADMIN_TRANSFER_DESCRIPTION
    : requiresExpiration
      ? 'Initiate a two-step admin role transfer. The new admin must accept before the expiration.'
      : 'Initiate an admin role transfer. The new admin must accept the transfer to complete it.';

  // =============================================================================
  // One-Step Content
  // One screen per step, chosen by step and errorKind only. After a submission no screen
  // depends on transferAction, and every address shown is the one that was sent.
  // =============================================================================

  const transactionUrl = transactionId ? createGetTransactionUrl(runtime)(transactionId) : null;

  const renderOneStepContent = () => {
    switch (step) {
      case 'pending':
        return (
          <DialogPendingState
            title={ADMIN_TRANSFER_PENDING_TITLE}
            description={ADMIN_TRANSFER_PENDING_DESCRIPTION}
            txStatus={txStatus}
          />
        );

      case 'confirming':
        return (
          <div>
            <DialogPendingState
              title={ADMIN_TRANSFER_CONFIRMING_TITLE}
              description={ADMIN_TRANSFER_CONFIRMING_DESCRIPTION}
            />
            <FullAddress address={submittedAdmin} />
          </div>
        );

      case 'success':
        return (
          <div className="flex flex-col gap-4">
            <DialogSuccessState
              title={ADMIN_TRANSFER_SUCCESS_TITLE}
              description={adminTransferSuccessDescription(adminName)}
              className="pb-0"
            />
            <FullAddress address={submittedAdmin} />
            <TransactionIdBlock transactionId={transactionId} transactionUrl={transactionUrl} />
            {/* Stays until the user closes it; no timer */}
            <div className="flex justify-end">
              <Button onClick={() => handleClose(false)}>Done</Button>
            </div>
          </div>
        );

      case 'error':
        if (errorKind === 'unconfirmed') {
          return (
            <UnconfirmedTransferState
              transactionId={transactionId}
              transactionUrl={transactionUrl}
              onClose={() => handleClose(false)}
            />
          );
        }
        return (
          <DialogErrorState
            title={isNetworkError ? 'Network Error' : 'Transfer Failed'}
            message={
              isNetworkError
                ? 'Unable to connect to the network. Please check your connection and try again.'
                : errorMessage || 'An error occurred while processing the transaction.'
            }
            canRetry={true}
            onRetry={handleBackToOneStepForm}
            onCancel={handleCancel}
          />
        );

      case 'cancelled':
        return (
          <DialogCancelledState
            message={ADMIN_TRANSFER_CANCELLED_MESSAGE}
            onBack={handleBackToOneStepForm}
            onClose={() => handleClose(false)}
          />
        );

      case 'form':
      default:
        return (
          <ImmediateTransferFormContent
            key={runtime ? 'with-runtime' : 'no-runtime'}
            form={form}
            runtime={runtime}
            isRuntimeLoading={isRuntimeLoading}
            isWalletConnected={isWalletConnected}
            currentAdmin={currentAdmin}
            transferAction={transferAction}
            adminName={adminName}
            onCancel={handleCancel}
            onSubmit={handleSubmit}
          />
        );
    }
  };

  // =============================================================================
  // Render Content Based on Step
  // =============================================================================

  const renderContent = () => {
    switch (step) {
      case 'pending':
      case 'confirming':
        return (
          <DialogPendingState
            title="Transferring Admin Role..."
            description="Please confirm the transaction in your wallet"
            txStatus={txStatus}
          />
        );

      case 'success':
        return (
          <DialogSuccessState
            title="Admin Transfer Initiated!"
            description={
              requiresExpiration
                ? 'The new admin must accept the transfer before expiration.'
                : 'The new admin must accept the transfer to complete it.'
            }
          />
        );

      case 'error':
        return (
          <DialogErrorState
            title={isNetworkError ? 'Network Error' : 'Transfer Failed'}
            message={
              isNetworkError
                ? 'Unable to connect to the network. Please check your connection and try again.'
                : errorMessage || 'An error occurred while processing the transaction.'
            }
            canRetry={true}
            onRetry={retry}
            onCancel={handleCancel}
          />
        );

      case 'cancelled':
        return (
          <DialogCancelledState
            message="The transaction was cancelled. You can try again or close the dialog."
            onBack={handleBackFromCancelled}
            onClose={() => handleClose(false)}
          />
        );

      case 'form':
      default:
        return (
          <TransferAdminFormContent
            key={runtime ? 'with-runtime' : 'no-runtime'}
            form={form}
            runtime={runtime}
            isRuntimeLoading={isRuntimeLoading}
            isWalletConnected={isWalletConnected}
            requiresExpiration={requiresExpiration}
            currentBlock={currentBlock}
            expirationMetadata={expirationMetadata}
            hasPendingAdminTransfer={hasPendingAdminTransfer}
            onCancel={handleCancel}
            onSubmit={handleSubmit}
          />
        );
    }
  };

  // Prevent Escape key from closing dialog during pending/confirming states
  const handleEscapeKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (step === 'pending' || step === 'confirming') {
        event.preventDefault();
      }
    },
    [step]
  );

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent className="sm:max-w-[480px]" onEscapeKeyDown={handleEscapeKeyDown}>
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>{dialogDescription}</DialogDescription>
          </DialogHeader>

          {isOneStep ? renderOneStepContent() : renderContent()}
        </DialogContent>
      </Dialog>

      {/* Confirmation dialog when closing during transaction */}
      <ConfirmCloseDialog
        open={showConfirmClose}
        onCancel={handleCancelConfirmClose}
        onConfirm={handleConfirmClose}
      />
    </>
  );
}

// =============================================================================
// TransferAdminFormContent (Internal)
// =============================================================================

interface TransferAdminFormContentProps {
  form: ReturnType<typeof useForm<TransferAdminFormData>>;
  runtime: ReturnType<typeof useSelectedContract>['runtime'];
  isRuntimeLoading: boolean;
  isWalletConnected: boolean;
  /** Whether expiration input is required (adapter says mode: 'required') */
  requiresExpiration: boolean;
  currentBlock: number | null;
  /** Adapter-driven expiration metadata for labels and mode */
  expirationMetadata: ReturnType<typeof useAdminTransferDialog>['expirationMetadata'];
  /** Whether there is an existing pending transfer to replace */
  hasPendingAdminTransfer: boolean;
  onCancel: () => void;
  onSubmit: (data: TransferAdminFormData) => Promise<void>;
}

function TransferAdminFormContent({
  form,
  runtime,
  isRuntimeLoading,
  isWalletConnected,
  requiresExpiration,
  currentBlock,
  expirationMetadata,
  hasPendingAdminTransfer,
  onCancel,
  onSubmit,
}: TransferAdminFormContentProps) {
  const {
    control,
    handleSubmit,
    register,
    watch,
    formState: { isValid, isSubmitting },
  } = form;

  const expirationValue = watch('expirationBlock');
  const resolvedAddress = watch('newAdminAddress');

  const { selectedNetwork } = useSelectedContract();

  // Debounce the expiration value for time estimation (300ms)
  const debouncedExpiration = useDebounce(expirationValue, 300);

  // Get block time estimation
  const { formatBlocksToTime, isCalibrating } = useBlockTime();

  // Calculate blocks until expiration and time estimate (only when expiration is required)
  const expirationEstimate = useMemo(() => {
    if (!requiresExpiration || !debouncedExpiration || currentBlock === null) {
      return null;
    }
    const expNum = parseInt(debouncedExpiration, 10);
    if (isNaN(expNum)) {
      return null;
    }
    return calculateBlockExpiration(expNum, currentBlock, formatBlocksToTime);
  }, [requiresExpiration, debouncedExpiration, currentBlock, formatBlocksToTime]);

  // Validate expiration is greater than current value (only when required)
  const expirationError = useMemo(() => {
    if (!requiresExpiration || !expirationValue || currentBlock === null) {
      return null;
    }
    const expNum = parseInt(expirationValue, 10);
    if (isNaN(expNum) || expNum <= currentBlock) {
      return `Must be greater than current value (${currentBlock.toLocaleString()})`;
    }
    return null;
  }, [requiresExpiration, expirationValue, currentBlock]);

  // Disable submit if adapter is not loaded, wallet not connected, or form invalid
  const canSubmit =
    isValid &&
    !isSubmitting &&
    !isRuntimeLoading &&
    runtime !== null &&
    isWalletConnected &&
    !expirationError;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-4">
      {/* Wallet Disconnection Alert */}
      {!isWalletConnected && <WalletDisconnectedAlert />}

      {/* Replace Pending Transfer Warning */}
      {hasPendingAdminTransfer && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm text-amber-800">
            <strong>Note:</strong> This will replace the existing pending transfer. The previous
            pending admin will no longer be able to accept.
          </p>
        </div>
      )}

      {/* New Admin Address Field */}
      <AddressFieldWithResolvedPreview
        id="transfer-admin-address"
        name="newAdminAddress"
        label="New Admin Address"
        placeholder={
          runtime
            ? (getEcosystemMetadata(runtime.networkConfig.ecosystem)?.addressExample ??
              ADDRESS_PLACEHOLDER_FALLBACK)
            : ADDRESS_PLACEHOLDER_FALLBACK
        }
        helperText="The address that will become the new admin of this contract."
        control={control}
        addressing={runtime?.addressing ?? undefined}
        validation={{ required: true }}
        previewAddress={resolvedAddress}
        previewNetwork={selectedNetwork ?? undefined}
      />

      {/* Expiration Field — shown only when adapter requires user input (mode: 'required') */}
      {requiresExpiration && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="transfer-admin-expiration">
              {getExpirationLabel(expirationMetadata)}
            </Label>
            {currentBlock !== null && (
              <span className="text-xs text-muted-foreground">
                {getCurrentValueLabel(expirationMetadata)}: {currentBlock.toLocaleString()}
              </span>
            )}
          </div>
          <Input
            id="transfer-admin-expiration"
            type="number"
            placeholder={getExpirationPlaceholder(expirationMetadata)}
            {...register('expirationBlock', { required: requiresExpiration })}
            className={cn(
              expirationError &&
                'border-destructive focus:border-destructive focus:ring-destructive/30'
            )}
            data-slot="input"
          />
          {/* Helper text or time estimate */}
          {expirationEstimate && !expirationError ? (
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <span>{expirationEstimate.blocksRemaining.toLocaleString()} blocks</span>
              {expirationEstimate.timeEstimate ? (
                <span className="text-blue-600 font-medium">
                  ≈ {formatTimeEstimateDisplay(expirationEstimate.timeEstimate)}
                </span>
              ) : isCalibrating ? (
                <span className="text-muted-foreground/60">estimating...</span>
              ) : null}
            </div>
          ) : !expirationError ? (
            <div className="text-sm text-muted-foreground">
              The transfer must be accepted before this {expirationMetadata?.unit ?? 'block'}.
            </div>
          ) : null}
          {expirationError && (
            <div className="text-sm text-destructive" role="alert">
              {expirationError}
            </div>
          )}
        </div>
      )}

      {/* Contract-managed expiration info (mode: 'contract-managed') — read-only display */}
      {isContractManagedExpiration(expirationMetadata) && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
          <p className="text-sm text-blue-800">
            {getContractManagedDescription(expirationMetadata)}
          </p>
        </div>
      )}

      {/* Action Buttons */}
      <DialogFooter className="gap-2 sm:gap-0 pt-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          aria-label="Cancel and close dialog"
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit} aria-label="Transfer admin role to new address">
          {isRuntimeLoading ? 'Loading...' : 'Transfer Admin'}
        </Button>
      </DialogFooter>
    </form>
  );
}

// =============================================================================
// One-Step Pieces (Internal)
// =============================================================================

/** An address the user must be able to verify: in full, wrapped, never shortened. */
function FullAddress({ address }: { address: string | null }) {
  if (!address) return null;
  return <p className="px-2 text-center font-mono text-sm break-all">{address}</p>;
}

/**
 * The submitted transaction's id, linked when the runtime has an explorer URL for it. Renders
 * nothing without an id, so no screen shows "null" or an empty block.
 */
function TransactionIdBlock({
  transactionId,
  transactionUrl,
}: {
  transactionId: string | null;
  transactionUrl: string | null;
}) {
  if (!transactionId) return null;
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{ADMIN_TRANSFER_TRANSACTION_LABEL}</p>
      {transactionUrl ? (
        <a
          href={transactionUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 block font-mono text-sm break-all text-blue-600 underline"
        >
          {transactionId}
        </a>
      ) : (
        <p className="mt-1 font-mono text-sm break-all">{transactionId}</p>
      )}
    </div>
  );
}

/**
 * The transaction was submitted but the contract's admin was not seen to change. Says neither
 * that the transfer failed nor that it succeeded, and offers no retry.
 */
function UnconfirmedTransferState({
  transactionId,
  transactionUrl,
  onClose,
}: {
  transactionId: string | null;
  transactionUrl: string | null;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 py-4">
      <Alert>
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>{ADMIN_TRANSFER_UNCONFIRMED_TITLE}</AlertTitle>
        <AlertDescription>{ADMIN_TRANSFER_UNCONFIRMED_MESSAGE}</AlertDescription>
      </Alert>

      <TransactionIdBlock transactionId={transactionId} transactionUrl={transactionUrl} />

      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose} aria-label="Close dialog">
          Close
        </Button>
      </div>
    </div>
  );
}

interface ImmediateTransferFormContentProps {
  form: ReturnType<typeof useForm<TransferAdminFormData>>;
  runtime: ReturnType<typeof useSelectedContract>['runtime'];
  isRuntimeLoading: boolean;
  isWalletConnected: boolean;
  currentAdmin: string;
  /** The page's action state; the form can submit only while it is 'enabled'. */
  transferAction: AdminTransferAction | undefined;
  adminName: string;
  onCancel: () => void;
  onSubmit: (data: TransferAdminFormData) => Promise<void>;
}

/**
 * The one-step form: address, warning, repeated address and required tick. No expiration, no
 * accept wording, no pending-transfer note.
 */
function ImmediateTransferFormContent({
  form,
  runtime,
  isRuntimeLoading,
  isWalletConnected,
  currentAdmin,
  transferAction,
  adminName,
  onCancel,
  onSubmit,
}: ImmediateTransferFormContentProps) {
  const {
    control,
    handleSubmit,
    setValue,
    watch,
    formState: { isValid, isSubmitting, errors },
  } = form;

  const address = watch('newAdminAddress');
  const acknowledgedAddress = watch('acknowledgedAddress');

  const { selectedNetwork } = useSelectedContract();

  const isSelfTransfer = isSameAddress(address, currentAdmin);
  // The address to acknowledge is the field's own value, and only while it is valid and
  // not the current admin. Derived in render, never stored.
  const reviewAddress =
    address && address.trim().length > 0 && !errors.newAdminAddress && !isSelfTransfer
      ? address
      : null;
  // The tick is derived. It is on only while the acknowledged string is exactly the
  // address in the field, so editing the address clears it with no extra code.
  const acknowledged = reviewAddress !== null && acknowledgedAddress === reviewAddress;

  // First lock. The hook's submission guard is the second, independent one.
  const canSubmit =
    isValid &&
    !isSubmitting &&
    !isRuntimeLoading &&
    runtime !== null &&
    isWalletConnected &&
    transferAction?.kind === 'enabled' &&
    acknowledged;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 py-4">
      {/* Wallet Disconnection Alert */}
      {!isWalletConnected && <WalletDisconnectedAlert />}

      {/* The wallet or the admin changed while the form was open */}
      {transferAction?.kind === 'disabled' && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{transferAction.message}</AlertDescription>
        </Alert>
      )}

      {/* New Admin Address Field */}
      <AddressFieldWithResolvedPreview
        id="transfer-admin-address"
        name="newAdminAddress"
        label="New Admin Address"
        placeholder={
          runtime
            ? (getEcosystemMetadata(runtime.networkConfig.ecosystem)?.addressExample ??
              ADDRESS_PLACEHOLDER_FALLBACK)
            : ADDRESS_PLACEHOLDER_FALLBACK
        }
        helperText="The address that will become the new admin of this contract."
        control={control}
        addressing={runtime?.addressing ?? undefined}
        validation={{ required: true }}
        previewAddress={address}
        previewNetwork={selectedNetwork ?? undefined}
      />

      {isSelfTransfer && (
        <div className="text-sm text-destructive" role="alert">
          {ADMIN_SELF_TRANSFER_ERROR}
        </div>
      )}

      <ImmediateTransferAcknowledgment
        title={IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE}
        description={immediateAdminTransferWarning(adminName)}
        addressLabel={IMMEDIATE_TRANSFER_ADDRESS_LABEL}
        address={reviewAddress}
        acknowledgmentLabel={IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL}
        acknowledged={acknowledged}
        onAcknowledgedChange={(on) =>
          setValue('acknowledgedAddress', on && reviewAddress !== null ? reviewAddress : '')
        }
      />

      {/* Action Buttons */}
      <DialogFooter className="gap-2 sm:gap-0 pt-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          aria-label="Cancel and close dialog"
        >
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={!canSubmit}>
          {IMMEDIATE_ADMIN_TRANSFER_ACTION_LABEL}
        </Button>
      </DialogFooter>
    </form>
  );
}
