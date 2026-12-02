# Role Changes

Role Changes is the selected contract's access-control history (grants, revokes, ownership and
admin transfers), read from the indexer. It is paginated, and the user can search by address or
transaction hash and filter by date, action and role.

## Sub-features

- `changes-list` shows table `Role changes history` with Date/Time, Action, Role, Account and
  Transaction columns.
- `changes-paginate` moves between pages (navigation `Role changes pagination`: `Previous`, `Next`,
  "Page N").
- `changes-search` searches by full address or transaction hash (server-side filter).
- `changes-filters` filters by date range, action type and role. Not driven yet.
- `changes-refresh` reloads the history (`Refresh`). Not driven yet.

## How to get to it (user POV)

- Sidebar button `Role Changes` (route `/role-changes`).

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- The journey selects sidebar network `Sepolia testnet`, then adds the AccessControl mock through
  the sidebar Add Contract flow.
- The Sepolia access-control indexer is reachable.

Run `verify.sh drive role-changes`.

- **Open.** Choose sidebar `Role Changes`. The URL is `/role-changes` and the heading is
  `Role Changes`.
- **List.** Table `Role changes history` fills with history rows: 20 for the AC mock on 2026-12-02.
  Evidence: `NN-role-changes`.
- **Paginate.** If `Next` is enabled, click it: "Page 2" shows with rows, and `Previous` returns to
  "Page 1". With the AC mock, `Next` was disabled (one page).
- **Search, no match.** Type `0x000000000000000000000000000000000000dEaD` into
  `Search by full address or transaction hash`. The table shows heading `No Role Changes Found`.
  Evidence: `NN-role-changes-no-match`.
- **Clear.** Empty the search box. The original row count returns.

## Gotchas

- The empty result is one table row holding the "No Role Changes Found" state, so "zero data rows"
  is the wrong check. Wait for the heading.
- With an active search, that empty state still reads "No role changes have been recorded for
  <contract> yet.", as if the contract had no history at all. This is current app copy, not a
  harness bug.
- The AC mock's 20 rows equal one page. If the mock gains events, `Next` enables and the journey
  covers page 2 automatically.
- Search is debounced and runs server-side (the indexer), so allow the data timeout, not a short
  fixed wait.
