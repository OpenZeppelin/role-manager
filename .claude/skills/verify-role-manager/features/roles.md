# Roles

Roles lists the selected contract's roles with their member counts. Selecting a role shows its
details: identifier, members, and the assign, revoke and edit actions. The AccessControl mock has
six roles.

## Sub-features

- `roles-list` shows one card per role, named "<Role> N member(s)".
- `roles-select` selects a card (`aria-selected=true`) and shows its details panel.
- `roles-refresh` reloads role data (`Refresh roles data`). Not driven yet.
- `roles-edit-label` edits a role's local name and description (`Edit role`). Local write, not
  driven.
- `roles-assign-revoke` grants or revokes a role. Needs a wallet and a transaction, so it is out of
  scope.

## How to get to it (user POV)

- Sidebar button `Roles` (route `/roles`).
- Dashboard stat card `Roles`, button `Open`.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- The journey selects sidebar network `Sepolia testnet`, then adds the AccessControl mock through
  the sidebar Add Contract flow.

Run `verify.sh drive roles`.

- **Open.** Choose sidebar `Roles`. The URL is `/roles` and the heading is `Roles`.
- **List.** Six role cards appear (buttons named `/\d+ members?/`): Pauser 1, Operator 2, Upgrader 1,
  Minter 4, Burner 1, Default Admin 1 (observed 2026-12-02). Evidence: `NN-roles`.
- **Select.** Click the second card (`Operator`). It becomes `aria-selected=true` and the details
  panel shows that role. Evidence: `NN-role-details`.

## Gotchas

- Role cards are `div role="button"` elements. Match them by the "N members" part of their name, not
  by position in the page.
- The journey asserts exactly 6 cards for the AC mock. Other mocks (`--contract`) only need at least
  one card.
- Assign / Revoke / Transfer buttons need a connected wallet. Do not click them in verification.
