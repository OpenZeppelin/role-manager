# Add Contract + Dashboard

A user adds a deployed contract by choosing a blockchain and network and entering a name and
address. The app loads its schema and detects its access-control capabilities, saves it in the
browser and selects it. The Dashboard then shows the contract's information, pending role changes,
and role and account counts, and the contract stays saved across reloads.

## Sub-features

- `add-empty-state` adds the first contract from the Dashboard empty state.
- `add-sidebar` adds another contract from the sidebar contract selector.
- `add-validate` loads the schema, detects AccessControl / Ownable, and rejects unsupported or
  unreachable contracts ("Contract Not Supported", "Failed to Load Contract" with "Try Again").
- `dashboard-overview` shows Contract Information, Contract Type, Pending Role Changes, and the Roles
  and Authorized Accounts stats for the selected contract.
- `contract-persist` keeps saved contracts in IndexedDB across a page reload.
- `contract-selector` lists saved contracts and "Add new contract" in the sidebar menu.

## How to get to it (user POV)

- With no contract selected, choose `Add Contract` in the Dashboard's "No Contract Selected" state.
- Open the sidebar contract selector (`Select Contract`, or the selected contract's name) and
  choose `Add new contract`.
- The Dashboard is the `/` route and the `Dashboard` sidebar button.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- Fresh browser profile (every journey starts with one).

Run `verify.sh drive add-contract` (or `prove <mode> add-contract`). Default mock: `ac`. The second
contract is always `ownable`.

- **Network.** Open `/`. In the sidebar network combobox, choose menuitem `Sepolia testnet` (exact)
  unless it already reads "Sepolia", and wait for it to stay on Sepolia.
- **Empty Dashboard.** The main region shows heading `No Contract Selected`.
- **Open dialog (empty state).** Choose `Add Contract` in the main region. Dialog `Add Contract` opens.
- **Pick ecosystem.** Open combobox `Blockchain` and choose menuitem `Ethereum (EVM)`. The combobox
  reads `Ethereum (EVM)`.
- **Pick network.** Open the second combobox and choose menuitem `Sepolia testnet` (exact). Textboxes
  `Contract Name *`, `Contract Address *` and `Contract ABI (Optional)` appear.
- **Fill.** Enter `Verify AccessControl` and `0x447b67C43347ae336cABe9d1C60A56dF82781e1E`. "Resolved
  account 0x447b...1e1E" appears and `Add` becomes enabled. Evidence: `NN-add-ac-filled`.
- **Add (empty state).** Scroll `Add` into view and click it. The title becomes `Loading Contract...`,
  then the dialog disappears with the empty state, and toast `Contract added successfully` shows.
- **Dashboard.** The main region shows `Contract Information` for `Verify AccessControl`,
  `Contract Type AccessControl`, `Pending Role Changes`, and the stats `Roles 6` and
  `Authorized Accounts 6`. Evidence: `NN-dashboard`.
- **Add (sidebar).** Open the sidebar contract selector, choose `Add new contract`, and add
  `Verify Ownable` / `0x02C0AE8e78843B8c5389b57077EBD26632206Fe0`. Blockchain and network are
  preselected from the current contract. The dialog shows `Contract Added` with
  `Contract added successfully!`, then `Done` closes it. Evidence: `NN-add-ownable-success`.
- **Second contract.** The Dashboard switches to `Verify Ownable` with `Contract Type Ownable`.
  Evidence: `NN-dashboard-second`.
- **Persistence.** Reload the page. A saved contract is still selected and `Contract Information`
  renders again.
- **Selector.** Open the sidebar contract selector. Menu `Select Contract` lists both contracts and
  `Add new contract`. Evidence: `NN-contract-selector`.

## Gotchas

- The starting sidebar network differs per mode, by design: dev starts on "Sepolia" (mainnet
  disabled by `app.config.json`), Docker on "Ethereum mainnet" (the Dockerfile's env enables
  mainnet). See the mainnet gotcha in `../SKILL.md`. The journey chooses "Sepolia testnet" first
  so both modes run the same path.
- The empty-state entry depends on that network:
  - **Sidebar on Sepolia** (same network as the new contract): the contract is auto-selected, the
    empty state unmounts with its dialog, and only the toast confirms the add. The `Contract Added`
    step never shows. Seen in every dev run, e.g. `rm-20261202-033550-66166` `add-contract-033637`.
  - **Sidebar on Ethereum mainnet** (Docker default, different network): the dialog shows
    `Contract Added`, but after `Done` the contract is not selected and the Dashboard stays on
    "No Contract Selected". Seen in `rm-20261202-032808-58563` `add-contract-032922`, before the
    journey selected Sepolia. Likely a real app gap: `DashboardEmptyState` passes no
    `onContractAdded` to its dialog, while the sidebar dialog calls `selectContractById`, which
    switches networks. Worth an issue.
    The sidebar entry shows the full success step and selects the contract either way. Prove both
    entries: they are different code paths.
- In a short viewport, `Add` sits below the dialog edge and a click lands on the backdrop, closing
  the dialog. Keep the 1440x1400 viewport and scroll the button into view.
- Picking `Ethereum (EVM)` while the sidebar network selector still reads "Loading networks..."
  has closed the dialog. Wait for the network list first (`openApp` does).
- Menu names need `exact: true`: "Sepolia testnet" is a substring of "Arbitrum Sepolia testnet".
- `Failed to Load Contract` with an RPC `AbortError` in `console-errors.txt` means the browser
  could not reach the RPC in time. Check the warm-up line in `journal.md` and
  `network-failures.txt` before reporting an app bug.
- `Roles 6` / `Authorized Accounts 6` are the AC mock's values as of 2026-12-02 (10 role
  memberships across 6 accounts). If the team changes the mock, update `MOCKS` in `drive.mjs` and
  this file together.
