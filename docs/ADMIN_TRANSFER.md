# One-Step Admin Transfer

Some contracts have a single admin that can be handed over in one transaction. The current admin signs, and the new address is the admin as soon as the transaction confirms. Nobody accepts, nothing expires, and nothing can be cancelled. If the address is wrong, admin control of the contract is lost for good.

Role Manager offers this transfer from the Roles page. Because there is no second step to catch a mistake, the app adds its own safeguards:

- The action is usable only by the wallet that is the current admin.
- The dialog warns that the transfer is immediate and cannot be undone.
- The new address is shown again in full, and the user must tick an acknowledgment for that exact address.
- The dialog says "Admin Transferred" only after the contract itself shows the new admin.

A Stellar Asset Contract is the first contract type that uses this flow. The app does not check for it by name. It follows what the adapter reports, so any contract whose adapter reports the same capability gets the same flow.

Contracts with a two-step admin transfer (initiate, then accept) are not affected. Their dialog works as before.

## Contents

- [What the user sees](#what-the-user-sees)
- [Why the action can be disabled](#why-the-action-can-be-disabled)
- [How a transfer can end](#how-a-transfer-can-end)
- [Safety rules](#safety-rules)
- [For adapter authors](#for-adapter-authors)
- [For contributors](#for-contributors)
- [Limits](#limits)

## What the user sees

The screenshots come from two runs of the app on Stellar Testnet on 4 December 2026. Every transaction in them was signed by a test account and submitted to the network. The wallet's signing prompt is from the real Freighter extension. That prompt and the success screen come from the second run, so they show a different new admin address from the dialog screenshots before them. Each image is cropped to the part of the page its step describes, and the images live in `docs/images/admin-transfer/`.

1. **Roles page.** The admin role lists one member, the admin address. Its row has one action, "Transfer Admin". Every viewer sees the button. It is enabled only for the admin's own wallet. For anyone else it is disabled, and the reason is shown as text next to it.

   The admin's own wallet is connected, and the action is enabled:

   ![Roles page with the admin's wallet connected: the admin row is marked You and its Transfer Admin button is enabled](images/admin-transfer/05-admin-enabled.png)

   Another wallet is connected, and the action is disabled with its reason:

   ![Roles page with another wallet connected: the Transfer Admin button is disabled, with the text Only the current admin can transfer](images/admin-transfer/03-non-admin-disabled.png)

2. **Dialog, before an address is entered.** The title is "Transfer Admin". A warning says "This transfer is immediate and cannot be undone". There is no expiration field. The acknowledgment checkbox and the submit button are disabled. The grey text in the address field is the example placeholder, not an entered address.

   <img src="images/admin-transfer/06-dialog-empty.png" alt="Transfer Admin dialog with no address entered: the address field shows its grey example placeholder, the warning is shown, and the checkbox and the submit button are disabled" width="504" />

3. **Address entered.** A "Resolved account" block appears under the field, with the account in short form and a copy button. The address appears again below the warning, in full and never shortened. The checkbox becomes available. Entering the current admin's address shows "This address is already the admin." and nothing can be sent.

   <img src="images/admin-transfer/08-before-tick.png" alt="Transfer Admin dialog with an address entered: a Resolved account block is under the field, the address is repeated in full below the warning, the checkbox is not ticked and the submit button is disabled" width="504" />

4. **Acknowledgment ticked.** The submit button "Transfer Admin" becomes enabled. The tick belongs to the address it was made for. Any change to the address removes it.

   <img src="images/admin-transfer/09-after-tick.png" alt="Transfer Admin dialog with the acknowledgment ticked: the submit button is enabled" width="504" />

5. **Signing.** The dialog shows "Transferring Admin…" while the wallet asks for one signature.

   <img src="images/admin-transfer/13-signing-app.png" alt="Transfer Admin dialog showing Transferring Admin and Waiting for wallet signature" width="504" />

   The wallet's prompt, here from the Freighter extension. It names the site that asks (`127.0.0.1`, because this run served the app locally), the signing account, the network and the fee. The image is cut at the lower edge of the wallet's window.

   <img src="images/admin-transfer/14-signing-wallet.png" alt="Freighter's Confirm Transaction prompt: the requesting site, the wallet account, the network Test Net, the fee, a Transaction details link, and the Cancel and Confirm buttons" width="672" />

6. **Confirming.** After the transaction is submitted, the dialog shows "Confirming the New Admin…" until the contract shows the new admin. This is often too short to notice.

7. **Success.** "Admin Transferred", the new admin's address in full, the transaction id (a link when an explorer is known), and a "Done" button. The dialog stays open until the user closes it.

   <img src="images/admin-transfer/16-success.png" alt="Transfer Admin dialog showing Admin Transferred: the new admin's address in full, the transaction id as a link, and a Done button" width="504" />

8. **Roles page afterwards.** The admin role shows the new address. There is no pending transfer and nothing to accept. The wallet that sent the transfer is no longer the admin, so its button is now disabled with "Only the current admin can transfer."

   ![Roles page after the transfer: the admin row shows the new address, and the Transfer Admin button is disabled for the wallet that sent the transfer](images/admin-transfer/17-roles-new-admin.png)

## Why the action can be disabled

| Text next to the button                                                             | When                                                                                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Connect the admin's wallet to transfer."                                           | No wallet is connected.                                                                                                                           |
| "Only the current admin can transfer."                                              | A wallet is connected, and it is not the admin.                                                                                                   |
| "The admin is a contract. It cannot sign from a wallet."                            | The adapter reports the admin as a contract, and the connected wallet is not that address.                                                        |
| "Checking transfer options…"                                                        | The app is still reading the contract's transfer settings. This ends when that one read succeeds or fails.                                        |
| "Transfer options could not be checked. Reload the page to try again."              | That read failed, so the app cannot rule out a contradiction. The action stays disabled for every viewer until a reload reads the settings again. |
| "This contract reports an admin transfer setup that Role Manager does not support." | The adapter's answers contradict each other (see [For adapter authors](#for-adapter-authors)).                                                    |

A contract with no admin shows no Transfer Admin action at all.

If the wallet or the admin changes while the dialog is open, the form shows the same reason and the submit button is disabled.

## How a transfer can end

| Screen                   | Meaning                                                                                                                                                                                                                                | What the user can do                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| "Admin Transferred"      | The contract's admin is now the submitted address.                                                                                                                                                                                     | Done.                                                                                                                            |
| "Transaction Cancelled"  | The signature was rejected in the wallet. Nothing was sent.                                                                                                                                                                            | "Try Again" returns to the form. It does not reopen the wallet. The address is kept and the acknowledgment must be ticked again. |
| "Transfer Failed"        | The wallet or the network reported an error. The app re-reads the admin, so the Roles page shows what the chain holds.                                                                                                                 | "Try Again" returns to the form, with the same rule: a new tick is needed.                                                       |
| "Transfer Not Confirmed" | The transaction was submitted, but after 30 seconds the contract's admin is not the submitted address. The app does not know whether the transfer failed or is late. The transaction id is shown, as a link when an explorer is known. | "Close" only. Check the transaction before trying again.                                                                         |

While the wallet prompt is open or the app is confirming, Escape does not close the dialog, and the close button asks for confirmation first. Closing does not cancel a transaction that was already sent.

## Safety rules

These rules hold whatever the adapter or the network does. Each one is covered by tests.

- **Nothing is sent without an acknowledgment of the exact address.** The address that is signed is, character for character, the address that was shown and ticked.
- **Nothing is sent unless the connected wallet is the admin at the moment of submitting.** A wallet that changed after the dialog opened is refused.
- **One submission sends one transaction.** A double click cannot send two.
- **Nothing is re-sent without the form.** After a rejected signature or an error, the next transaction needs a new tick and a new click.
- **"Admin Transferred" is a statement about the contract.** A wallet or adapter reporting success is not enough. The app reads the admin back and compares it with the submitted address.
- **Contradictory capabilities offer nothing.** The dialog cannot open for them.
- **The warning is the app's own text.** The adapter supplies only the admin's display name inside it, so no adapter can soften the warning.

What the app does not check: whether the new address exists, is funded, can sign, or is the one the user meant. The chain does not check this either. The repeated address and the acknowledgment are the only protection, so read the address before ticking.

Only wallet execution is offered. There is no relayer option for this transfer.

## For adapter authors

The flow is driven by fields from `@openzeppelin/ui-types` 3.7.0. Role Manager holds no contract-specific or ecosystem-specific logic for it.

| Field                                               | Effect in Role Manager                                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `AccessControlCapabilities.hasOneStepAdminTransfer` | Must be exactly `true` to select the one-step flow.                                                              |
| `AccessControlCapabilities.hasSingleAdmin`          | Must be `true` so the Roles page shows an admin row to put the action on.                                        |
| `AccessControlCapabilities.labels.adminName`        | Shown as the role name, and inside the warning and success sentences. A generic name is used when it is missing. |
| `AdminInfo.admin` (from `getAdminInfo`)             | The address compared with the connected wallet, and read back after a transfer.                                  |
| `AdminInfo.adminAddressKind`                        | `'contract'` selects the "admin is a contract" reason. Optional.                                                 |
| `getExpirationMetadata(…, 'admin')`                 | Should return mode `none`, or the method can be absent.                                                          |
| `transferAdminRole`                                 | Called once with the new admin and an `undefined` expiration.                                                    |

Role Manager refuses to offer the transfer when the answers contradict each other:

- `hasOneStepAdminTransfer` and `hasTwoStepAdmin` are both set.
- `hasOneStepAdminTransfer` is set and the expiration mode is `required` or `contract-managed`.

After `transferAdminRole` resolves, `getAdminInfo` must return the new admin within 30 seconds. If it does not, the user sees "Transfer Not Confirmed". Return the transaction id as `id` on the operation result so that screen can show it.

Capabilities for a contract that gets the one-step flow look like this. The labels are invented, to show that the text is the adapter's.

```ts
import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

const capabilities: AccessControlCapabilities = {
  hasOwnable: false,
  hasTwoStepOwnable: false,
  hasAccessControl: false,
  hasTwoStepAdmin: false,
  hasEnumerableRoles: false,
  supportsHistory: false,
  verifiedAgainstOZInterfaces: false,
  hasSingleAdmin: true,
  hasOneStepAdminTransfer: true,
  labels: {
    contractType: 'Vault',
    features: ['One-Step Admin Transfer'],
    adminName: 'Vault Keeper',
    adminDescription: 'The Vault Keeper can pause the vault and change its keeper.',
  },
};
```

## For contributors

All paths are under `apps/role-manager/src/`.

| File                                                                          | Role                                                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `utils/admin-transfer.ts`                                                     | Every rule of the flow, as pure functions.                                    |
| `constants/admin-transfer.ts`                                                 | Every sentence of the flow. Generic text only.                                |
| `components/Shared/ImmediateTransferAcknowledgment.tsx`                       | The warning, the repeated address and the checkbox. Stateless.                |
| `hooks/useRolesPageData.ts`                                                   | Derives the transfer mode and action once, as `adminTransfer`.                |
| `hooks/useAdminTransferDialog.ts`                                             | The step machine, the submission guard and the read-back.                     |
| `components/Admin/TransferAdminDialog.tsx`                                    | The dialog. One-step screens are selected with `transferMode="one-step"`.     |
| `components/Roles/AccountRow.tsx`, `components/Shared/TransferRoleButton.tsx` | The row action and its visible disabled reason.                               |
| `pages/Roles.tsx`                                                             | Passes `adminTransfer` down and keeps the dialog closed when no mode can run. |

### Rules module

The functions in `utils/admin-transfer.ts` never throw, never change an argument, and read nothing but their arguments. None of them is async.

| Function                             | Returns                                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `getAdminTransferMode(capabilities)` | `'none'`, `'two-step'`, `'one-step'` or `'conflict'`, from the two capability flags only.                                           |
| `getAdminTransferAction(input)`      | What the row shows: `hidden`, `legacy` (the two-step rule), `enabled`, or `disabled` with a `reason` and a `message`.               |
| `validateOneStepSubmission(input)`   | `null` when the transfer may be sent. Otherwise `'not-available'`, `'address-required'`, `'self-transfer'` or `'not-acknowledged'`. |
| `evaluateAdminReadBack(input)`       | `'confirmed'` only when the contract's admin equals the submitted address. Otherwise `'waiting'` or `'unconfirmed'`.                |
| `isSameAddress(a, b)`                | Whether two address strings match after trimming and lower-casing. False when either is blank or missing.                           |

This example uses the `capabilities` object from the section above.

```ts
import { getAdminTransferAction, getAdminTransferMode } from '@/utils/admin-transfer';

const mode = getAdminTransferMode(capabilities); // 'one-step'

const action = getAdminTransferAction({
  mode,
  adminAddress: 'GADMIN',
  adminAddressKind: 'account',
  connectedAddress: 'GOTHER',
  expirationMode: 'none',
  isExpirationLoading: false,
});
// { kind: 'disabled', reason: 'not-admin', message: 'Only the current admin can transfer.' }
```

Two rules for changes in this area:

- Derive the mode and the action in `useRolesPageData` only, and pass the result down by props. A second derivation can drift from the first.
- Keep new text in `constants/admin-transfer.ts` generic. A source test fails on ecosystem-specific words.

### Tests

The flow is covered at four levels: the rules (tables and property tests), the hook (including a model-based test of the step machine), the components, and the Roles page over a mocked adapter service. The two-step flow is pinned by characterization tests. Run them from `apps/role-manager` with `pnpm test`.

A real transfer cannot be tested automatically, because it needs a wallet signature.

## Limits

- **History.** A one-step transfer does not appear on the Role Changes page for a contract whose adapter reports no history support.
- **Ownership transfer.** One-step ownership transfer keeps its existing dialog, without this acknowledgment.
- **Two-step admin transfer.** Its button is still shown only to the current admin, with no disabled reason for other viewers.
- **Keyboard and screen readers.** The warning, the checkbox and the disabled reason are exposed to assistive technology. A full keyboard-only pass of the flow is checked by hand, not by an automated test.
