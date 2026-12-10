---
name: verify-role-manager
description: Launch the Role Manager web app (Vite SPA in apps/role-manager) from this checkout, either as the Vite dev server or as the production Docker image, and drive it in a real browser with Playwright to prove user-visible behaviour with screenshots and ARIA snapshots. Use it before review to verify a dependency bump, security alert fix, Dockerfile/base-image change or UI change in the running app, not just in unit tests.
---

# Verify Role Manager

Role Manager is a client-only React SPA (no backend). Users pick a contract on a network, and the app
reads its access-control state (roles, members, owners, history) from public RPC and an indexer.
Everything a user touches is the web UI, so this skill drives a browser. The read-only paths below
need no wallet and send no transactions.

All commands run from the repo root through one helper:

```bash
S=.claude/skills/verify-role-manager/scripts
$S/verify.sh help
```

## Quick start

```bash
$S/verify.sh setup                               # once per machine: pinned Playwright + Chromium, outside the repo
$S/verify.sh prove dev add-contract              # dev server:   launch -> doctor -> drive -> cleanup
$S/verify.sh prove docker add-contract           # Docker image: build -> run -> doctor -> drive -> cleanup
```

`prove` exits 0 only if launch, doctor and every journey pass, and prints `PROVE OK run=<id>`,
`PROVE FAIL run=<id>`, or `PROVE BLOCKED run=<id>` (exit 3: the browser could not reach the data
hosts, see Gotchas). It always runs cleanup. Use the step-by-step commands below when you need to
look around between steps.

**Shared machines.** Docker builds and Playwright runs are heavy. If your workspace has a heavy-run
queue, wrap the bounded `prove` call in it as one unit (`<queue-script> --label "Role Manager:
verify" $S/verify.sh prove dev add-contract`): its server lives only for the check, a few minutes.
Never wrap a bare `launch` you intend to leave running. That would hold a queue slot for as long as
the server lives.

## Prerequisites

- Node >= 22.13 and pnpm 11 (`packageManager` in package.json). Dev mode needs the repo installed:
  `LOCAL_UI=false LOCAL_ADAPTERS=false pnpm install --frozen-lockfile` (if pnpm fails with
  `ERR_PNPM_MISSING_TIME`, add `--config.trust-policy=no-downgrade`). The `LOCAL_*=false` flags stop
  `.pnpmfile.cjs` from rewriting `@openzeppelin/ui-*` to local tarballs.
- Docker mode needs a running Docker daemon. It does not need `node_modules`: the image installs
  from the lockfile itself.
- Outbound network: Sepolia public RPC and the access-control indexer; for the SAC journeys, Soroban
  testnet RPC and `raw.githubusercontent.com` too; for `stellar-oz`, Soroban testnet RPC and the
  Stellar testnet indexer. No API keys needed.
- Playwright is **not** a repo dependency and must not become one. `verify.sh setup` copies
  `harness/package.json` and `harness/package-lock.json` (playwright 1.65.1, hash-pinned) into
  `~/.cache/verify-role-manager/harness` (override the root with `VERIFY_HOME`) and runs `npm ci`
  there, which verifies every package hash; `drive.mjs` loads Playwright from there. To bump it,
  edit `harness/package.json` and regenerate the lockfile with `npm install --package-lock-only`
  in a copy outside the repo; setup reinstalls when the lockfile changes. The harness uses npm,
  not pnpm, on purpose: it lives outside the workspace, and npm keeps it clear of the repo's pnpm
  settings (release-age gate, overrides, `.pnpmfile.cjs` hooks) and its store.

## Launch

```bash
$S/verify.sh launch dev [--port N]                    # Vite dev server, 127.0.0.1, first free port from 5190
$S/verify.sh launch docker [--port N] [--image REF]   # root Dockerfile, first free port from 3100 -> container 3000
export VERIFY_RUN=<run-id printed by launch>
```

- **dev** runs the same server as `pnpm dev` (Vite in `apps/role-manager`) but calls the binary
  directly with `--host 127.0.0.1 --port N --strictPort`, so the recorded PID is the server and the
  port cannot drift. It serves the working tree as it is, uncommitted edits included.
- **docker** runs `docker build -t role-manager-verify:<run-id> .` (several minutes; log in
  `evidence/docker-build.log`), then `docker run -d --name <run-id> -p 127.0.0.1:N:3000`. The
  container runs static-web-server on port 3000, the production runtime (config in
  `docker/static-web-server.toml`): app routes such as `/roles` get `index.html` (GET and HEAD), and
  a missing file (e.g. `/assets/x.js`) returns 404, never `index.html`. Cache-Control: hashed
  `/assets` js/css/wasm get `public, max-age=31536000, immutable`; `index.html` (deep links too),
  `app.config.json` and the root logos get `no-cache`; every other response, a 404 included, gets
  `no-store`. The image is scratch-based with no shell or node, so `docker exec` into it does not
  work; read `docker logs` (copied to `evidence/server.log`) instead. Pass `--image REF` to run an image you already built. Cleanup
  never removes an image it did not build.
- Launch returns once HTTP answers. That only means a process is up: run **doctor** before driving.
  Usable means the browser smoke in doctor passed (nav rendered, network list loaded, no page
  errors). The first page load in dev mode triggers Vite's dependency optimisation and can take
  10-30 s; doctor waits for it.
- No seed data or migrations: the app keeps user data (added contracts, aliases) in the browser's
  IndexedDB, and every journey starts in a fresh browser profile. Contract data comes live from the
  Sepolia mocks listed in [features/README.md](features/README.md).

## Doctor

```bash
$S/verify.sh doctor [-r RUN_ID]      # exit 0 and "DOCTOR OK" = worth driving
```

Read-only. It checks, and writes to `evidence/doctor.txt`:

- dev: the recorded PID is alive, is our `vite ... --port N`, and owns the listening port. It
  also prints the checkout's git revision and warns if HEAD or tracked files changed since launch.
- docker: the container is running, carries our `verify-role-manager.run=<run-id>` label, maps
  `127.0.0.1:N -> 3000`, and runs the image ID recorded at launch (built from the recorded revision).
- `GET /` returns 200 with `<title>Role Manager</title>`, and `GET /roles` returns 200 (SPA fallback,
  which deep links need).
- docker only, Cache-Control (the config relies on a static-web-server 2.44.3 quirk that a version
  bump can break): the first `/assets/*.js` in `index.html` returns
  `200 public, max-age=31536000, immutable`, and `/assets/verify-missing.js` returns `404 no-store`.
- Browser smoke (`smoke` journey, evidence in `evidence/doctor/`): five sidebar nav buttons, the
  sidebar network selector leaves "Loading networks...", the Dashboard heading renders, and there
  are no uncaught page errors.

Run it first whenever anything looks off. A failing doctor means fix or relaunch, not drive.

## Drive

```bash
$S/verify.sh drive <journey...> [-r RUN_ID] [--contract ac|ownable|ownable2step|combined]
```

Journeys (one per feature file in [features/](features/README.md), plus `smoke`):

| Journey               | Feature file                                                    | Proves                                                                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smoke`               | (doctor)                                                        | shell renders: 5 nav buttons, network list loaded, Dashboard heading, no page errors                                                                                                                                         |
| `add-contract`        | [add-contract-dashboard.md](features/add-contract-dashboard.md) | add via empty state (toast) and via sidebar ("Contract Added" -> Done), Dashboard data (Contract Type, Roles 6, Authorized Accounts 6), reload persistence, selector lists both                                              |
| `authorized-accounts` | [authorized-accounts.md](features/authorized-accounts.md)       | 6 account rows, search to "No matching accounts found", clear back to 6                                                                                                                                                      |
| `roles`               | [roles.md](features/roles.md)                                   | 6 role cards with member counts, selecting a role                                                                                                                                                                            |
| `role-changes`        | [role-changes.md](features/role-changes.md)                     | indexer history rows, pagination, search to "No Role Changes Found", clear                                                                                                                                                   |
| `address-book`        | [address-book.md](features/address-book.md)                     | "Saved Addresses" empty state, "Add Alias" opens the form                                                                                                                                                                    |
| `sac-usdc`            | [sac.md](features/sac.md)                                       | Stellar Testnet USDC SAC: "Contract Added" with the adapter's type label and badge, Dashboard 1 / 1, one "Asset Admin" role and one account whose address equals the chain read, "History Not Available", reload persistence |
| `sac-xlm`             | [sac.md](features/sac.md)                                       | native XLM SAC: "Contract Added" with the no-admin note, Dashboard 0 / 0, "No Admin" on Roles and Authorized Accounts, "History Not Available"                                                                               |
| `stellar-oz`          | [stellar-oz.md](features/stellar-oz.md)                         | regression, Stellar Testnet OpenZeppelin contract: AccessControl / Ownable / two-step badges and no SAC text, Dashboard counts above 0, Owner, Contract Admin and enumerated roles, account rows, indexer history, reload    |

`--contract` picks the mock: `ac` (default, the only one with asserted counts), `ownable`,
`ownable2step` or `combined`. The `sac-*` journeys ignore it: each drives its own Stellar Asset
Contract on Stellar Testnet, and reads the expected admin from chain during the run. `stellar-oz`
ignores it too: it drives one OpenZeppelin contract on Stellar Testnet. For a dependency or alert PR, run at least `add-contract` in the mode
the change affects (`docker` for Dockerfile/base-image or runtime changes, `dev` for app
dependencies), plus the feature files whose code paths the change touches.

Each journey is a scripted user path in `scripts/drive.mjs`. It uses ARIA roles and accessible
names (`getByRole('button', { name: 'Add Contract' })`), never CSS classes or coordinates, and
asserts observable results at each step. To add or change a journey, edit `JOURNEYS` in
`drive.mjs` and the matching feature file in the same change. For one-off exploring, use
`node $S/drive.mjs --url $URL --out ~/.cache/verify-role-manager/scratch --journey <name> --headed`
to watch it, or open `trace.zip` from any run with
`~/.cache/verify-role-manager/harness/node_modules/.bin/playwright show-trace <trace.zip>`.

## Evidence

Everything lands outside the repo, under `~/.cache/verify-role-manager/runs/<run-id>/evidence/`
(`$VERIFY_HOME/runs/...`):

| File                                           | What it proves                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| `instance.env`                                 | mode, URL, PID or container + image ID, git revision, start time   |
| `server.log` / `docker-build.log`              | Vite output or container logs; the image build                     |
| `doctor.txt`, `doctor/`                        | the doctor verdict and its browser smoke                           |
| `<journey>-<HHMMSS>/journal.md`                | every user action -> observed result, in order, with timings       |
| `<journey>-<HHMMSS>/NN-*.png`, `NN-*.aria.txt` | screenshot + accessibility tree at each checkpoint                 |
| `<journey>-<HHMMSS>/result.json`               | pass/fail/blocked, error, browser egress, steps (machine-readable) |
| `<journey>-<HHMMSS>/trace.zip`                 | full Playwright trace (DOM, network, console)                      |
| `<journey>-<HHMMSS>/console-errors.txt`        | browser console errors, if any                                     |
| `<journey>-<HHMMSS>/network-failures.txt`      | failed browser requests (RPC/indexer outages), if any              |
| `cleanup.txt`                                  | when the instance was torn down                                    |

Proof standards:

- Drive the real user path: open dialogs by their buttons, pick from the real menus, read what
  renders. No deep-linking past a step, no IndexedDB seeding, no calling app internals.
- Capture the action and the resulting state: the journal pairs each action with what was observed,
  and checkpoints are captured mid-journey, not only at the end.
- Check the second view of anything stored: a contract added through the dialog must survive a page
  reload (IndexedDB) and appear in the contract selector, not just in the success dialog.
- Data comes from the live Sepolia mocks through the production RPC/indexer boundary. Nothing is
  mocked inside the app.
- When comparing a change (dependency PR, alert fix), run the same journeys on the base and on the
  change and report both run IDs. A journey that fails on both is a pre-existing or data problem,
  not a regression. Say which.
- Report a journey that could not run as **not verified**, with the failing step and reason. Never
  substitute a different path and call it verified.

## Cleanup

```bash
$S/verify.sh cleanup [-r RUN_ID] [--keep-image]
```

Stops only what the run recorded: the dev server PID (after checking it is still our
`vite --port N`), or the container named `<run-id>` (after checking its run label) and the image
`role-manager-verify:<run-id>` if this run built it (`--keep-image` keeps it). It never kills by
process name. It saves container logs, removes `instance.env`, confirms the port is free, and lists
the evidence directory, which it never deletes. `prove` calls cleanup on every exit path; after a
failed manual run, call it yourself. `verify.sh runs` lists runs, and any still `LIVE` need cleanup.

## Isolation

Each run gets its own port, run ID, container name and browser profile, so several runs (dev and
docker, or several worktrees) can coexist on one machine. Never drive an instance this run did not
launch, such as a teammate's `pnpm dev` on 5173: you cannot vouch for its revision, and its browser
profile is not yours.

## Gotchas

- **Add Contract "Add" button below the fold.** In a short viewport the button sits under the dialog
  edge and a click hits the backdrop, which closes the dialog. drive.mjs uses a 1440x1400 viewport
  and scrolls the button into view. Keep both if you write new journeys.
- **Ecosystem picked too early.** Choosing "Ethereum (EVM)" in Add Contract while the sidebar still
  shows "Loading networks..." has been seen to close the dialog. `openApp` waits for the network list.
- **The browser's network can be dead while curl works.** On a Mac with network extensions
  (endpoint security, VPN transparent proxy, Tailscale MagicDNS), Chromium's connections to the
  data hosts were seen taking ~7-8 s each when cold, or never completing for long stretches
  (`ERR_NAME_NOT_RESOLVED`, `ERR_ABORTED`, `ERR_CONNECTION_RESET`), while Node and curl on the
  same machine reached the same hosts in well under a second. In the app this shows up as "Failed to Load Contract". So before opening the
  app, drive.mjs warms connections to the RPC, indexer, Etherscan and Sourcify from the app's
  origin. If the browser's own network cannot do that, drive.mjs relaunches the browser with its
  outbound HTTPS relayed through a CONNECT relay in the driver's Node process. That is a
  byte-for-byte TCP relay: TLS stays end to end with the real hosts, and the app's requests are
  unchanged. The journal's first line and `result.json` (`egress`) say which path was used: `direct`
  or `relay`. Force one with `VERIFY_BROWSER_EGRESS=direct|relay` (default `auto`). If neither gets
  through, the journey reports **BLOCKED** (exit 3), an environment problem: re-run it, do not
  report it as an app result. For any data failure, read `network-failures.txt` in the journey's
  evidence before blaming the app. The likely cause was a per-app firewall (LuLu) holding
  connections from the Playwright Chromium binary behind unanswered prompts. Once Chromium was
  allowed, both modes passed with `egress direct` and warm-ups of 0.1-0.5 s per host (runs
  rm-20261202-073226-72685, rm-20261202-073744-79615). So when `egress relay` shows up, check the
  firewall's rules for Chromium first, and keep the relay only as the fallback.
- **Live data is slow and external.** Roles, members and history come from public Sepolia RPC and the
  indexer: allow ~15 s (journeys wait up to 60 s). If RPC or the indexer is down, journeys fail at the
  data step. Report that as an outage, not as a regression, after checking the same journey on the base.
- **Mainnet differs per mode, by design.** `public/app.config.json` sets
  `mainnet_networks_disabled: true`, but `VITE_APP_CFG_FEATURE_FLAG_*` env vars override it (they are
  applied after the JSON in `apps/role-manager/src/main.tsx`), and the Dockerfile sets
  `VITE_APP_CFG_FEATURE_FLAG_MAINNET_NETWORKS_DISABLED=false` by default. So:
  - **dev**: mainnet disabled. The "Mainnet networks are disabled on this hosted Role Manager" banner
    shows and the sidebar starts on "Sepolia" (every dev run, e.g. `rm-20261202-033550-66166`).
  - **docker**: mainnet enabled. No banner, and the sidebar starts on "Ethereum mainnet" (both
    Docker runs so far, `rm-20261202-032808-58563` and `rm-20261202-034120-72662`).

  Neither is a bug. Journeys choose "Sepolia testnet" first so both modes start alike. A Docker image
  built with `--build-arg VITE_APP_CFG_FEATURE_FLAG_MAINNET_NETWORKS_DISABLED=true` (the hosted
  build) behaves like dev here.

- **SAC journeys run on Stellar Testnet.** They warm up Soroban testnet RPC and
  `raw.githubusercontent.com` instead of the Sepolia hosts, and the driver itself reads the expected
  admin from Soroban RPC; if either cannot be reached the journey is BLOCKED (exit 3). On a revision
  without SAC support they FAIL at "Contract Not Supported", the expected base result. More in
  [features/sac.md](features/sac.md) (Gotchas), including why Docker mode waits for published
  packages. `stellar-oz` warms Soroban testnet RPC and the
  Stellar testnet indexer instead, because it reads history.
- **Network menu names need `exact: true`.** "Sepolia testnet" is also a substring of "Arbitrum Sepolia
  testnet" and five more.
- **Docker build context.** The Dockerfile copies only the root manifests and configs
  (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `.pnpmfile.cjs`, `tsconfig*.json`)
  plus `packages/`, `apps/` and `scripts/`. A change elsewhere does not reach the image. Analytics stays off unless built with
  `--build-arg VITE_APP_CFG_FEATURE_FLAG_ANALYTICS_ENABLED=true`, which verification should not do.

## Maintaining this skill

The feature map in [features/](features/README.md) is the maintained source of what to verify. When
the UI changes (labels, routes, dialogs), update the feature file and its journey together, and
re-run the journey in both modes. Keep the four-section shape described in the map's README.
After editing `drive.mjs`, run its offline unit tests: `node --test $S/drive.test.mjs` (no network,
under a second).
