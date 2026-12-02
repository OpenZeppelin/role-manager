# Authorized Accounts

Authorized Accounts lists every account that holds a role (or ownership) on the selected
contract, with status and roles per account, and lets the user narrow the list by search, status
and role. Its data comes from the access-control indexer and RPC.

## Sub-features

- `accounts-list` shows one row per authorized account in table `Authorized accounts`.
- `accounts-search` filters by address or ENS (`Search accounts`), with a
  "No matching accounts found" state.
- `accounts-filters` filters by status (`Filter by status`) and role (`Filter by role`). Not driven yet.
- `accounts-edit-roles` opens role management per account (`Edit Roles`). Needs a wallet, so it is
  out of scope.

## How to get to it (user POV)

- Sidebar button `Authorized Accounts` (route `/authorized-accounts`).
- Dashboard stat card `Authorized Accounts`, button `Open`.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- The journey selects sidebar network `Sepolia testnet`, then adds the AccessControl mock through
  the sidebar Add Contract flow (see
  [add-contract-dashboard.md](./add-contract-dashboard.md)).

Run `verify.sh drive authorized-accounts`.

- **Open.** Choose sidebar `Authorized Accounts`. The URL is `/authorized-accounts` and the heading
  is `Authorized Accounts`.
- **List.** Table `Authorized accounts` fills from the indexer with 6 data rows for the AC mock.
  Evidence: `NN-authorized-accounts`.
- **Search, no match.** Type `0x000000000000000000000000000000000000dEaD` into `Search accounts`.
  `No matching accounts found` appears. Evidence: `NN-authorized-accounts-no-match`.
- **Clear.** Empty the search box. The table returns to 6 rows.

## Gotchas

- 6 rows is the AC mock's state on 2026-12-02 (10 role memberships across 6 accounts). A different
  count on both base and change means the mock changed, not the app: update `MOCKS` in `drive.mjs`.
- Data rows are rows that contain cells. The header row has only column headers.
- The `Open` button on the Dashboard stat card is a second entry point that is not driven yet.
