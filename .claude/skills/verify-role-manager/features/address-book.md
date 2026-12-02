# Address Book

The Address Book lists saved addresses and their aliases (labels) across networks, so addresses
show human-readable names everywhere in the app. Aliases live in the browser's IndexedDB. A user
can add one here or from any address with "Edit label".

## Sub-features

- `book-list` shows "Saved Addresses", or the "No aliases yet" empty state.
- `book-add-entry` opens the alias form from `Add Alias`.
- `book-more-actions` offers bulk actions from `More actions` (not driven yet).
- `label-inline` sets an alias from an address's `Edit label` button elsewhere in the app (not
  driven yet).

## How to get to it (user POV)

- Sidebar button `Address Book` (route `/address-book`).
- `Edit label` next to a resolved address, for example in the Add Contract dialog or on the
  Dashboard's Contract Information card.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` prints `DOCTOR OK` for the run.
- Fresh browser profile, so the book is empty. No contract is needed.

Run `verify.sh drive address-book`.

- **Open.** Choose sidebar `Address Book`. The URL is `/address-book` and the heading is
  `Address Book`.
- **Empty state.** The main region shows `Saved Addresses`, buttons `Add Alias` and `More actions`,
  and heading `No aliases yet`. Evidence: `NN-address-book`.
- **Add entry point.** Choose `Add Alias`. The alias form opens with its textboxes. Evidence:
  `NN-address-book-add-form`. The journey stops here: saving an alias is a local write beyond
  the read-only scope of this map.

## Gotchas

- The book is per browser profile. A fresh Playwright profile is always empty, so "No aliases yet"
  is the expected state, not a bug.
- Saving an alias, `More actions` and the inline `Edit label` path are not driven yet. Report
  them as not verified if a change touches them, or extend the journey first.
