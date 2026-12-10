/**
 * Admin transfer rules (one-step admin transfer)
 *
 * The single home of every rule for transferring a contract's admin: which transfer mode a
 * contract has, whether the Roles page offers the action and why not, whether a one-step
 * submission may be sent, and whether a submitted transfer is confirmed by the contract.
 *
 * Every function is pure and total: it reads its arguments and the app's constants only, never
 * the network, the ecosystem or the address format, never mutates an argument and never throws.
 * A one-step transfer is immediate and cannot be undone, so each rule fails closed.
 */
import type { AccessControlCapabilities, ExpirationMetadata } from '@openzeppelin/ui-types';

import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../constants/admin-transfer';

// =============================================================================
// Types
// =============================================================================

/**
 * How a contract's admin can be transferred. Derived from two capability flags only.
 * - 'none':     no admin transfer is reported.
 * - 'two-step': hasTwoStepAdmin. Initiate, then accept.
 * - 'one-step': hasOneStepAdminTransfer. Immediate, no accept, no expiration.
 * - 'conflict': both flags are set. The adapter contradicts itself; nothing is offered.
 */
export type AdminTransferMode = 'none' | 'two-step' | 'one-step' | 'conflict';

/** Why the action is shown but cannot be used. */
export type AdminTransferBlockReason =
  | 'checking' // the expiration mode is still loading
  | 'check-failed' // the expiration mode could not be read
  | 'unsupported' // contradictory capabilities
  | 'admin-is-contract' // the admin is a contract and the wallet is not that address
  | 'no-wallet'
  | 'not-admin';

/**
 * What the Roles page does with the Transfer Admin action.
 * - 'hidden':   no action is rendered.
 * - 'legacy':   two-step. Rendered only for the connected current admin.
 * - 'enabled':  rendered for every viewer, usable.
 * - 'disabled': rendered for every viewer, not usable; `message` is shown as text.
 */
export type AdminTransferAction =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'legacy' }
  | { readonly kind: 'enabled' }
  | {
      readonly kind: 'disabled';
      readonly reason: AdminTransferBlockReason;
      readonly message: string;
    };

/** One derivation, used by the row, the role panel and the dialog. */
export interface AdminTransferView {
  readonly mode: AdminTransferMode;
  readonly action: AdminTransferAction;
}

/** Why a one-step submission was refused before anything was sent. */
export type OneStepSubmissionError =
  | 'not-available' // the action is not 'enabled' (wallet changed, admin changed, capabilities)
  | 'address-required'
  | 'self-transfer'
  | 'not-acknowledged'; // the acknowledged address is not the address being submitted

/** Result of comparing the contract's admin with the submitted address. */
export type AdminReadBack = 'confirmed' | 'waiting' | 'unconfirmed';

// =============================================================================
// Constants
// =============================================================================

const HIDDEN_ACTION: AdminTransferAction = { kind: 'hidden' };
const LEGACY_ACTION: AdminTransferAction = { kind: 'legacy' };
const ENABLED_ACTION: AdminTransferAction = { kind: 'enabled' };

/** The view for "nothing to transfer": no contract, no capabilities or no admin. */
export const NO_ADMIN_TRANSFER: AdminTransferView = { mode: 'none', action: HIDDEN_ACTION };

// =============================================================================
// Helpers
// =============================================================================

function isBlank(value: unknown): boolean {
  return typeof value !== 'string' || value.trim().length === 0;
}

function blocked(reason: AdminTransferBlockReason): AdminTransferAction {
  return { kind: 'disabled', reason, message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason] };
}

// =============================================================================
// Rules
// =============================================================================

/**
 * Whether two address strings name the same address: equal after trimming and lower-casing.
 * False when either side is not a string or is blank, so two missing addresses never match.
 * No format parsing.
 */
export function isSameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = a.trim().toLowerCase();
  return left.length > 0 && left === b.trim().toLowerCase();
}

/**
 * The transfer mode from the two capability flags.
 *
 * `hasOneStepAdminTransfer` is read strictly: turning the irreversible flow on needs the exact
 * value `true`. `hasTwoStepAdmin` is read as truthy, the same way the pending-admin state is
 * gated, so whenever pending state can be derived the mode is never 'one-step'.
 */
export function getAdminTransferMode(
  capabilities: AccessControlCapabilities | null | undefined
): AdminTransferMode {
  if (!capabilities) return 'none';
  const oneStep = capabilities.hasOneStepAdminTransfer === true;
  const twoStep = Boolean(capabilities.hasTwoStepAdmin);
  if (oneStep && twoStep) return 'conflict';
  if (oneStep) return 'one-step';
  if (twoStep) return 'two-step';
  return 'none';
}

/**
 * The single rule for offering the Transfer Admin action. First match wins.
 * `enabled` is returned only in one-step mode, for a wallet whose address equals the admin,
 * with no contradicting expiration mode, the expiration read not loading and not failed.
 */
export function getAdminTransferAction(input: {
  mode: AdminTransferMode;
  adminAddress: string | null | undefined;
  adminAddressKind: 'account' | 'contract' | undefined;
  connectedAddress: string | null | undefined;
  expirationMode: ExpirationMetadata['mode'] | undefined;
  isExpirationLoading: boolean;
  hasExpirationError: boolean;
}): AdminTransferAction {
  const { mode, adminAddress, adminAddressKind, connectedAddress, expirationMode } = input;

  if (mode === 'none') return HIDDEN_ACTION;
  // Nothing to transfer
  if (isBlank(adminAddress)) return HIDDEN_ACTION;
  if (mode === 'two-step') return LEGACY_ACTION;
  // Anything that is not exactly one-step from here on fails closed
  if (mode !== 'one-step') return blocked('unsupported');
  // A one-step transfer has no expiration; a mode that says otherwise is a contradiction
  if (expirationMode === 'required' || expirationMode === 'contract-managed') {
    return blocked('unsupported');
  }
  // Until the mode is known the action waits
  if (input.isExpirationLoading) return blocked('checking');
  // A failed read cannot rule out a contradiction, so the action stays blocked
  if (input.hasExpirationError) return blocked('check-failed');
  // A matching wallet is allowed even for a contract admin: a contract account can be a wallet
  if (isSameAddress(connectedAddress, adminAddress)) return ENABLED_ACTION;
  if (adminAddressKind === 'contract') return blocked('admin-is-contract');
  if (isBlank(connectedAddress)) return blocked('no-wallet');
  return blocked('not-admin');
}

/**
 * Last gate before a one-step transaction is built. Returns null only when the action
 * is enabled, the address is non-blank and not the current admin, and the acknowledged address
 * is exactly the address being submitted. The acknowledgment comparison is exact on purpose:
 * what is sent must be, character for character, what the user ticked.
 */
export function validateOneStepSubmission(input: {
  action: AdminTransferAction;
  currentAdmin: string;
  newAdminAddress: string;
  acknowledgedAddress: string;
}): OneStepSubmissionError | null {
  const { action, currentAdmin, newAdminAddress, acknowledgedAddress } = input;
  if (action?.kind !== 'enabled') return 'not-available';
  if (isBlank(newAdminAddress)) return 'address-required';
  if (isSameAddress(newAdminAddress, currentAdmin)) return 'self-transfer';
  if (acknowledgedAddress !== newAdminAddress) return 'not-acknowledged';
  return null;
}

/**
 * Whether the contract's admin confirms a submitted transfer. 'confirmed' only when
 * the admin read equals the submitted address; nothing else, including the deadline passing
 * without an error, ever counts as success.
 */
export function evaluateAdminReadBack(input: {
  submittedAdmin: string;
  previousAdmin: string;
  currentAdmin: string | null | undefined;
  deadlineReached: boolean;
}): AdminReadBack {
  const { submittedAdmin, previousAdmin, currentAdmin, deadlineReached } = input;
  if (isSameAddress(currentAdmin, submittedAdmin)) return 'confirmed';
  if (deadlineReached) return 'unconfirmed';
  // The admin moved to some third address: this submission did not take effect
  if (!isBlank(currentAdmin) && !isSameAddress(currentAdmin, previousAdmin)) return 'unconfirmed';
  return 'waiting';
}
