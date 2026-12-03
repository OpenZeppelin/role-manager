# Stellar Asset Contracts (SAC)

A user adds a Stellar Asset Contract on Stellar Testnet and sees who its admin is. The Stellar
adapter recognises the contract and supplies every SAC-specific text: the type label "Stellar Asset
Contract", the "One-Step Admin Transfer" badge, the admin role name "Asset Admin" with its
description, and the notes. The app shows that text as given. An issued asset (Circle testnet USDC)
has one admin, shown as one role with one member and as one authorized account. The native XLM
contract has no admin: the app shows its generic no-admin state, followed by the adapter's note.
Neither has history yet, so Role Changes shows its history-not-available state.

## Sub-features

- `sac-add` adds a SAC through the dialog; "Contract Added" shows the adapter's type label, the
  one-step badge (issued asset only) or the no-admin note (native XLM only), and no OpenZeppelin
  interface badge.
- `sac-dashboard` shows `Contract Type Stellar Asset Contract`, and Roles / Authorized Accounts
  counts of 1 (issued asset) or 0 (native XLM).
- `sac-admin-role` lists one role, `Asset Admin`, with the adapter's description and the on-chain
  admin as its only member, and no Assign or Revoke.
- `sac-admin-account` lists the admin as the only authorized account, with the `Asset Admin`
  badge and no `Edit Roles`.
- `sac-no-admin` shows `No Admin` ("This contract has no admin. There is nothing to manage.") and
  the adapter's note on Roles and Authorized Accounts for native XLM, with no error and no action.
- `sac-history` shows `History Not Available` on Role Changes and no history table.
- `sac-persist` keeps the SAC selected, with its type label, across a reload and lists it in the
  contract selector.

## How to get to it (user POV)

- In the sidebar network combobox, choose `Stellar Testnet`.
- Open the sidebar contract selector (`Select Contract`, or the selected contract's name) and
  choose `Add new contract`. Blockchain `Stellar` and network `Stellar Testnet` are preselected.
- The read pages are the `Dashboard`, `Roles`, `Authorized Accounts` and `Role Changes` sidebar
  buttons.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- Fresh browser profile (every journey starts with one).
- The checkout carries adapter-stellar with SAC support (7.1.0 or later) and ui-types 3.7.0 or
  later. Before that, both journeys end at "Contract Not Supported", which is the base result.
- The driver (Node) and the browser reach Soroban testnet RPC
  (`https://soroban-testnet.stellar.org/`); the browser also reaches `raw.githubusercontent.com`,
  where the adapter fetches the pinned SAC interface spec.

Run `verify.sh drive sac-usdc sac-xlm` (or `prove <mode> sac-usdc sac-xlm`). They take no
`--contract`: each drives its own SAC.

| Journey    | Contract                                                                        | Admin                                                                            |
| ---------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `sac-usdc` | Circle testnet USDC, `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | read from chain at run time (a contract address on 2026-12-03, `CCELIKMY…5UWSB`) |
| `sac-xlm`  | native XLM, `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`          | none                                                                             |

Both journeys:

- **Chain read.** Before the browser opens, the driver reads the contract's instance entry with
  Soroban RPC `getLedgerEntries` and takes the `Admin` value from its instance storage, which is
  what the SAC's `admin()` returns. It checks the entry's executable is the Stellar asset
  executable. `sac-usdc` needs an admin there, `sac-xlm` needs none. The journal records the
  address.
- **Network.** Open `/`. In the sidebar network combobox, choose the menuitem whose name starts
  with `Stellar Testnet` unless it already reads so, and wait for it to stay there.
- **Open dialog.** Open the sidebar contract selector and choose `Add new contract`. Dialog
  `Add Contract` opens with Blockchain `Stellar` and network `Stellar Testnet`.
- **Fill.** Enter `Verify USDC SAC` (or `Verify XLM SAC`) in `Contract Name` and the contract ID in
  `Contract ID`. `Add` becomes enabled. Evidence: `NN-add-<usdc|xlm>-filled`.
- **Add.** Click `Add`. The title becomes `Contract Added` with `Contract added successfully!`.
  Evidence: `NN-add-<usdc|xlm>-success`.
- **Summary.** The dialog's capability summary holds `Stellar Asset Contract`, and no
  `AccessControl`, `Ownable`, `Two-Step Ownership`, `Two-Step Admin` or `Enumerable Roles`. USDC:
  `One-Step Admin Transfer` and no native note. XLM: the note "…The native asset has no admin…" and
  no one-step badge. `Done` closes the dialog and the selector shows the contract's name.
- **Dashboard.** `Contract Information` for the contract, `Contract Type Stellar Asset Contract`.
  USDC: feature `One-Step Admin Transfer`, `Roles 1`, `Authorized Accounts 1`. XLM: `Roles 0`,
  `Authorized Accounts 0`. Evidence: `NN-sac-<usdc|xlm>-dashboard`.

`sac-usdc` then:

- **Roles.** Exactly one role card: `Asset Admin`, `1 member`. The details show the adapter's
  description ("The asset admin can mint…") and the admin, truncated as the app shows it (first 10
  and last 8 characters). No `Assign` or `Revoke`. `Copy address` on that row puts the full address
  on the clipboard, and it equals the chain read. Evidence: `NN-sac-usdc-roles`.
- **Authorized Accounts.** Table `Authorized accounts` has one row: the admin (first 6, last 4
  characters) with the `Asset Admin` badge, and no `Edit Roles`. `Copy address` gives the chain
  admin. Evidence: `NN-sac-usdc-authorized-accounts`.
- **Role Changes.** Heading `History Not Available`, and no table `Role changes history`.
  Evidence: `NN-sac-usdc-role-changes`.
- **Persistence.** Go to `Dashboard` and reload. `Verify USDC SAC` is still selected and
  `Contract Type Stellar Asset Contract` renders again. Evidence:
  `NN-sac-usdc-dashboard-after-reload`.
- **Selector.** The sidebar contract selector lists `Verify USDC SAC` and `Add new contract`.
  Evidence: `NN-sac-usdc-contract-selector`.

`sac-xlm` then:

- **Roles** and **Authorized Accounts.** Each shows heading `No Admin`, the sentence "This contract
  has no admin. There is nothing to manage." and the adapter's note, and no button to retry,
  assign, revoke, transfer or edit roles. Evidence: `NN-sac-xlm-roles`,
  `NN-sac-xlm-authorized-accounts`.
- **Role Changes.** As for USDC. Evidence: `NN-sac-xlm-role-changes`.

Screenshot sets for the spec's flows (artifacts `001-sac-support`, Test Plan): **Add SAC** is
`add-usdc-filled`, `add-usdc-success`, `sac-usdc-dashboard`; **View admin** is `sac-usdc-roles`,
`sac-usdc-authorized-accounts`, `sac-usdc-role-changes`; **Native XLM** is the whole `sac-xlm`
set. The transfer flow is not here: it needs a wallet.

## Gotchas

- **The admin is not a constant.** Circle can move the USDC admin. The journey compares against
  the chain read from the same run, never a recorded address. If `sac-usdc` fails because the
  contract stores no admin, the testnet asset changed, not the app.
- **Truncated addresses.** Roles shows 10…8 characters and Authorized Accounts 6…4. The full
  address is only in the clipboard after `Copy address`; the journey grants the page clipboard
  permission for that.
- **Base revision.** On a checkout without SAC support (adapter-stellar 6.x, e.g. `b0b95e7`) both
  journeys FAIL at "Contract Not Supported", with evidence `NN-add-<usdc|xlm>-not-supported`. That
  is the expected base result, not a harness problem.
- **BLOCKED, not FAIL.** If the browser cannot reach Soroban testnet RPC or
  `raw.githubusercontent.com`, or the driver's chain read cannot reach the RPC, the journey exits 3.
  The Stellar testnet indexer is not in the warm-up: a SAC reports no history, and that indexer has
  been seen taking 13-27 s per request.
- **Docker mode needs published packages.** While the app is wired to local preview tarballs
  (`file:` paths outside the repo), the Docker build cannot install them. Run SAC journeys in dev
  mode until adapter-stellar and ui-types are published.
- **Network switch console errors.** Switching the sidebar from Sepolia to Stellar Testnet logs
  `RuntimeDisposedError` from the EVM adapter's service health check in `console-errors.txt`, on
  the base revision too (run `rm-20261203-204947-77894`). It does not fail the journey.
