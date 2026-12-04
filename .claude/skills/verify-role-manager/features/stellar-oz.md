# Stellar OpenZeppelin contract (regression)

A user adds an existing OpenZeppelin access-control contract on Stellar Testnet and reads it as
before SAC support. The contract is the adapters' indexer-integration fixture: two-step Ownable plus
two-step AccessControl with role enumeration. The adapter reports those interfaces as badges, the
read pages list the owner, the contract admin and the enumerated roles with their members, and Role
Changes lists history from the Stellar indexer. Nothing on these pages may show SAC text. The
journey guards one rule: SAC support leaves existing Stellar contracts unchanged.

## Sub-features

- `oz-add` adds the contract through the dialog. "Contract Added" shows the `AccessControl`,
  `Ownable`, `Two-Step Ownership`, `Two-Step Admin` and `Enumerable Roles` badges, and no SAC
  text (`Stellar Asset Contract`, `One-Step Admin Transfer`).
- `oz-dashboard` shows the same capabilities (Contract Type `AccessControl Ownable`, the features)
  and Roles / Authorized Accounts counts above 0.
- `oz-roles` lists an `Owner` card, a `Contract Admin` card and at least one enumerated role.
- `oz-accounts` lists at least one authorized account.
- `oz-history` lists history rows from the indexer, not `History Not Available`.
- `oz-persist` keeps the contract selected, with the same capabilities, across a reload.

## How to get to it (user POV)

- In the sidebar network combobox, choose `Stellar Testnet`.
- Open the sidebar contract selector and choose `Add new contract`. Blockchain `Stellar` and network
  `Stellar Testnet` are preselected.
- The read pages are the `Dashboard`, `Roles`, `Authorized Accounts` and `Role Changes` sidebar
  buttons.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- Before opening the app, the browser warms up Soroban testnet RPC and the Stellar testnet indexer
  (`stellar-testnet.indexer.pasevin.com`). If the warm-up cannot reach them, the journey is BLOCKED
  (exit 3).

Run `verify.sh drive stellar-oz`. `--contract` is ignored.

- **Network.** Choose `Stellar Testnet` in the sidebar network combobox.
- **Add.** Sidebar contract selector, `Add new contract`. Fill `Contract Name` with
  `Verify Stellar OZ AccessControl` and `Contract ID` with
  `CAY5WHNBXMBFAFGCGYWZUXLPCSGXNUWQUYATPHDVRDKN2OKKY33OCCKC`, then `Add`. Evidence:
  `NN-add-stellar-oz-filled`.
- **Contract Added.** The dialog says "Contract added successfully!" and shows the five badges,
  with no SAC text. Evidence: `NN-add-stellar-oz-success`. Then `Done`.
- **Dashboard.** `Contract Information` for the contract, the same capabilities, and Roles and
  Authorized Accounts above 0 (7 and 6 on 2026-12-03). Evidence: `NN-stellar-oz-dashboard`.
- **Roles.** The role cards settle. `Owner` and `Contract Admin` are there, plus at least one
  enumerated role (7 on 2026-12-03). Evidence: `NN-stellar-oz-roles`.
- **Authorized Accounts.** The row count settles above 0 (6 on 2026-12-03). Evidence:
  `NN-stellar-oz-authorized-accounts`.
- **Role Changes.** The `Role changes history` table has rows from the indexer. Evidence:
  `NN-stellar-oz-role-changes`.
- **Reload.** Back on the Dashboard, reload. The contract is still selected with the same
  capabilities. Evidence: `NN-stellar-oz-dashboard-after-reload`.

## Gotchas

- The contract is not team-owned. Its members and history change on chain, so the journey asserts
  the kinds of data (badges, the owner and admin roles, rows present), never counts. The counts
  above are what one run saw.
- Unlike the SAC journeys, this one needs the Stellar indexer. It has been seen taking 13-27 s per
  request. A slow warm-up in `auto` mode moves the browser to the relay. A dead indexer makes the
  journey BLOCKED, not FAIL.
- It should pass on a revision without SAC support too. That is the point of a regression journey:
  run it on base and on the change and compare.
- The Roles page's Security Notice mentions Owner privileges only for a contract with an owner
  (`hasOwnable`). This contract has one, so the paragraph is expected here. On a base revision
  before that change it shows on every contract.
