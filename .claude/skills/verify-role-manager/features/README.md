# Role Manager verification map

This directory is the maintained source for verifying what a Role Manager user can see and do. Read
this index before driving the app, then use the matching feature file as the recipe. Every journey
named here exists in `../scripts/drive.mjs` under the same name.

## Baseline preconditions

- Launch through `verify.sh launch dev` or `verify.sh launch docker` (see `../SKILL.md`), or let
  `verify.sh prove <mode> <journey...>` do launch, doctor, drive and cleanup in one call.
- `verify.sh doctor` prints `DOCTOR OK` for the run before any journey is trusted.
- The browser profile is fresh for every journey: IndexedDB is empty, so no contract is saved and
  the Address Book is empty. Journeys that need a contract add it through the real dialog first.
- Network "Sepolia testnet" (EVM) is reachable through public RPC and the access-control indexer.
  Data usually lands in ~15 s, and journeys wait up to 60 s.
- Contract journeys first choose `Sepolia testnet` in the sidebar network selector. It starts on
  "Sepolia" in dev and on "Ethereum mainnet" in Docker, where the Dockerfile enables mainnet.
  The SAC journeys and `stellar-oz` choose `Stellar Testnet` instead (see [sac.md](./sac.md),
  [stellar-oz.md](./stellar-oz.md)).
- Never drive an instance this run did not launch.

## Test contracts (Sepolia, team-owned mocks)

| `--contract`   | Address                                      | Access control          | Notes                                        |
| -------------- | -------------------------------------------- | ----------------------- | -------------------------------------------- |
| `ac` (default) | `0x447b67C43347ae336cABe9d1C60A56dF82781e1E` | AccessControl           | 6 roles, 10 members; journeys assert 6 roles |
| `ownable`      | `0x02C0AE8e78843B8c5389b57077EBD26632206Fe0` | Ownable                 | single owner                                 |
| `ownable2step` | `0x1300522C7103Eb5e041f85F8F7Dc3354501b1E75` | Ownable2Step            | owner + pending owner flow                   |
| `combined`     | `0x0e46dF975AF95B8bf8F52AbC97a49669C2d663b5` | AccessControl + Ownable | both feature sets                            |

Only `ac` has been driven end to end so far. The other mocks are wired (`--contract`) but their
expected values are not asserted yet: a run with them proves the path loads, not specific counts.

## Test contracts (Stellar Testnet, public contracts)

| Journey      | Address                                                    | Access control                                       | Notes                                              |
| ------------ | ---------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------- |
| `sac-usdc`   | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | single admin (issued asset)                          | Circle testnet USDC; admin read from chain per run |
| `sac-xlm`    | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` | none (native asset has no admin)                     | native XLM                                         |
| `stellar-oz` | `CAY5WHNBXMBFAFGCGYWZUXLPCSGXNUWQUYATPHDVRDKN2OKKY33OCCKC` | OpenZeppelin two-step Ownable + AccessControl, roles | adapters' indexer-integration fixture; regression  |

None is team-owned: Circle can change the USDC admin at any time, so the journey compares the
app with a chain read from the same run, and the OpenZeppelin contract's members change, so
`stellar-oz` asserts no counts. SAC journeys need Soroban testnet RPC and
`raw.githubusercontent.com` (where the adapter fetches the SAC spec); `stellar-oz` needs Soroban
testnet RPC and the Stellar testnet indexer.

## Driving conventions

- Read-only journeys only: no wallet connection, no transactions. Adding a contract and opening an
  alias form write only to the browser's own IndexedDB, which is discarded with the profile.
- Use ARIA roles and accessible names (`getByRole('button', { name: 'Roles', exact: true })`), never CSS
  classes, coordinates or tab order.
- Keep the 1440x1400 viewport (see the Add Contract gotcha).
- Wait for observable state (a heading, a row count, an enabled button), never a fixed sleep.

## Proof and skip reporting

- Each journey writes `journal.md` (action -> observed result), numbered screenshots and ARIA
  snapshots, `result.json`, `trace.zip`, and `console-errors.txt` / `network-failures.txt` when
  there are any, under `~/.cache/verify-role-manager/runs/<run-id>/evidence/<journey>-<HHMMSS>/`.
- A journey exits 0 (PASS), 1 (FAIL: the app did not do what the map says) or 3 (BLOCKED: the
  browser could not reach the data hosts, an environment problem). Never report BLOCKED as PASS or
  as an app regression.
- Report the run ID, mode (dev or docker), journey names and their results. If you could not run
  an entry point, say so with the failing step. Do not count a different path as verified.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behaviour.
It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behaviour.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify.sh` starts with `Preconditions:` and pairs each user action with the
   journey step that performs it and the observable result it must produce.
4. `Gotchas` lists traps that can waste or invalidate a run.

When the UI changes, update the feature file and its journey in `drive.mjs` together.

## Features

- [Add Contract + Dashboard](./add-contract-dashboard.md) covers adding a contract through the
  dialog, the Dashboard overview, persistence across reload, and the contract selector
  (`add-contract`).
- [Authorized Accounts](./authorized-accounts.md) covers the accounts table and its search
  (`authorized-accounts`).
- [Roles](./roles.md) covers the role list and role details (`roles`).
- [Role Changes](./role-changes.md) covers the indexer-backed history table and its search
  (`role-changes`).
- [Address Book](./address-book.md) covers the saved-addresses view and the Add Alias entry point
  (`address-book`).
- [Stellar Asset Contracts](./sac.md) covers adding a SAC on Stellar Testnet, its admin on the
  Dashboard, Roles and Authorized Accounts, the no-admin state for native XLM, and the
  history-not-available state (`sac-usdc`, `sac-xlm`).
- [Stellar OpenZeppelin contract](./stellar-oz.md) is the regression for an existing Stellar
  OpenZeppelin access-control contract: badges, roles, accounts, indexer history, reload
  (`stellar-oz`).
