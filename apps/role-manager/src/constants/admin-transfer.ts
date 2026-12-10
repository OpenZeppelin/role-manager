/**
 * One-step admin transfer copy
 *
 * Every sentence the app shows for an immediate, irreversible admin transfer. The copy is the
 * app's own and generic: it names no ecosystem, contract kind or address format. The adapter
 * contributes one noun, the admin's display name, inside the warning and success sentences and
 * nothing else, so no adapter can weaken the warning.
 */
import type { AdminTransferBlockReason } from '../utils/admin-transfer';
import { ADMIN_ROLE_NAME } from './roles';

/** Why the Transfer Admin action is shown but disabled, as visible text next to the button. */
export const ADMIN_TRANSFER_BLOCK_MESSAGES: Record<AdminTransferBlockReason, string> = {
  checking: 'Checking transfer options…',
  'check-failed': 'Transfer options could not be checked. Reload the page to try again.',
  unsupported: 'This contract reports an admin transfer setup that Role Manager does not support.',
  'admin-is-contract': 'The admin is a contract. It cannot sign from a wallet.',
  'no-wallet': "Connect the admin's wallet to transfer.",
  'not-admin': 'Only the current admin can transfer.',
};

/** Label of the row action and of the dialog's submit button. */
export const IMMEDIATE_ADMIN_TRANSFER_ACTION_LABEL = 'Transfer Admin';

export const IMMEDIATE_ADMIN_TRANSFER_TITLE = 'Transfer Admin';
export const IMMEDIATE_ADMIN_TRANSFER_DESCRIPTION =
  'Transfer the admin of this contract to another address.';

export const IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE =
  'This transfer is immediate and cannot be undone';

/**
 * Warning body for a one-step admin transfer.
 * @param adminName - The admin role's display name (adapter label or app fallback). A blank or
 *   non-string name falls back to the app's generic name, so the sentence is never broken.
 */
export function immediateAdminTransferWarning(adminName: string): string {
  const name =
    typeof adminName === 'string' && adminName.trim().length > 0
      ? adminName.trim()
      : ADMIN_ROLE_NAME;
  return `The new address becomes the ${name} as soon as the transaction confirms. Nobody has to accept it, and it cannot be cancelled or reversed. If the address is wrong, admin control of this contract is lost for good.`;
}

export const IMMEDIATE_TRANSFER_ADDRESS_LABEL = 'New admin';
export const IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL =
  'I have checked this address and understand that this transfer cannot be undone.';

export const ADMIN_SELF_TRANSFER_ERROR = 'This address is already the admin.';

export const ADMIN_TRANSFER_PENDING_TITLE = 'Transferring Admin…';
export const ADMIN_TRANSFER_PENDING_DESCRIPTION = 'Please confirm the transaction in your wallet';

export const ADMIN_TRANSFER_CONFIRMING_TITLE = 'Confirming the New Admin…';
export const ADMIN_TRANSFER_CONFIRMING_DESCRIPTION =
  'The transaction was submitted. Waiting for the contract to show the new admin.';

export const ADMIN_TRANSFER_SUCCESS_TITLE = 'Admin Transferred';

/**
 * Lead-in of the success sentence; the submitted address follows it in full.
 * @param adminName - Same fallback rule as immediateAdminTransferWarning.
 */
export function adminTransferSuccessDescription(adminName: string): string {
  const name =
    typeof adminName === 'string' && adminName.trim().length > 0
      ? adminName.trim()
      : ADMIN_ROLE_NAME;
  return `The ${name} is now`;
}

export const ADMIN_TRANSFER_CANCELLED_MESSAGE =
  'The transaction was cancelled. Nothing was sent. You can go back to the form or close the dialog.';

export const ADMIN_TRANSFER_UNCONFIRMED_TITLE = 'Transfer Not Confirmed';
// States only what the app knows: the read may be failing or the chain may be slow
export const ADMIN_TRANSFER_UNCONFIRMED_MESSAGE =
  "The transaction was submitted, but Role Manager could not confirm that the contract's admin is now the address you entered. Check the transaction before trying again.";
export const ADMIN_TRANSFER_TRANSACTION_LABEL = 'Transaction';
