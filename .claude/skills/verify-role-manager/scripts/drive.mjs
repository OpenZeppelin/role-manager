#!/usr/bin/env node
// drive.mjs: Playwright journeys for Role Manager. Normally called through `verify.sh drive`.
//   node drive.mjs --url http://127.0.0.1:5190 --out <dir> --journey <name> [--mode dev|docker]
//                  [--contract ac|ownable|ownable2step|combined] [--headed]
// Journeys: smoke, add-contract, authorized-accounts, roles, role-changes, address-book (Sepolia
// mocks), sac-usdc, sac-xlm (Stellar Testnet SACs), stellar-oz (Stellar Testnet OpenZeppelin
// access-control contract). Exit 0 PASS, 1 FAIL, 3 BLOCKED.
// Playwright is loaded from the scratch harness ($VERIFY_HOME/harness), never from the repo.
// Every journey starts from a fresh browser profile (empty IndexedDB), so journeys that need a
// contract add it through the real Add Contract dialog first.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const VERIFY_HOME =
  process.env.VERIFY_HOME || path.join(os.homedir(), '.cache/verify-role-manager');
const require = createRequire(path.join(VERIFY_HOME, 'harness', 'package.json'));
// Loaded in main() so a missing harness reports BLOCKED (exit 3) instead of crashing.
let chromium;

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--'))
      acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
  }, [])
);
const URL_BASE = String(args.url || '').replace(/\/$/, '');
const OUT = args.out;
const JOURNEY = args.journey;
if (!URL_BASE || !OUT || !JOURNEY) {
  console.error('usage: drive.mjs --url <base> --out <dir> --journey <name>');
  process.exit(2);
}

/** Stellar Testnet data hosts, as warm-up requests. The driver also reads SAC admins from the RPC. */
const STELLAR_HOSTS = {
  rpc: {
    url: 'https://soroban-testnet.stellar.org/',
    method: 'POST',
    body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}',
  },
  // The adapter fetches the pinned SAC interface spec from this repo when it loads a SAC.
  sacSpec: {
    url: 'https://raw.githubusercontent.com/stellar/stellar-asset-contract-spec/main/README.md',
    method: 'GET',
  },
  // Access-control history for OpenZeppelin contracts (Role Changes).
  indexer: {
    url: 'https://stellar-testnet.indexer.pasevin.com/',
    method: 'POST',
    body: '{"query":"{__typename}"}',
  },
};

/**
 * Networks the journeys add contracts on, as a user picks them. `sidebarItem` / `dialogItem` are
 * the menu items' accessible names, `selected` matches the selector text once chosen, `addressField`
 * the dialog's address textbox, and `hosts` the data hosts the warm-up must reach first.
 */
const NETWORKS = {
  sepolia: {
    label: 'Sepolia testnet',
    blockchain: 'Ethereum (EVM)',
    // "Sepolia testnet" is also a substring of "Arbitrum Sepolia testnet" and five more.
    item: { name: 'Sepolia testnet', exact: true },
    selected: /^Sepolia\b/,
    addressField: /^Contract Address/,
    hosts: [
      {
        url: 'https://11155111.rpc.thirdweb.com/',
        method: 'POST',
        body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}',
      },
      {
        url: 'https://ethereum-sepolia.indexer.pasevin.com/',
        method: 'POST',
        body: '{"query":"{__typename}"}',
      },
      {
        url: 'https://api.etherscan.io/v2/api?chainid=11155111&module=proxy&action=eth_blockNumber',
        method: 'GET',
      },
      { url: 'https://sourcify.dev/server/v2/', method: 'GET' },
    ],
  },
  stellarTestnet: {
    label: 'Stellar Testnet',
    blockchain: 'Stellar',
    // Its accessible name carries the "TESTNET" tag ("Stellar Testnet TESTNET").
    item: { name: /^Stellar Testnet\b/ },
    selected: /^Stellar Testnet\b/,
    addressField: /^Contract ID/,
    // The SAC journeys' hosts. No indexer: a SAC reports no history, so a slow or down indexer
    // (seen at 13-27 s per request) must not make them BLOCKED. stellar-oz swaps in its own list.
    hosts: [STELLAR_HOSTS.rpc, STELLAR_HOSTS.sacSpec],
  },
};

// Team-owned Sepolia mocks (EVM, network "Sepolia testnet"). Data comes from public RPC + indexer.
export const MOCKS = {
  // roles / accounts = Dashboard stats observed 2026-12-02 (10 role memberships across 6 accounts).
  ac: {
    address: '0x447b67C43347ae336cABe9d1C60A56dF82781e1E',
    name: 'Verify AccessControl',
    type: 'AccessControl',
    roles: 6,
    accounts: 6,
  },
  ownable: {
    address: '0x02C0AE8e78843B8c5389b57077EBD26632206Fe0',
    name: 'Verify Ownable',
    type: 'Ownable',
  },
  ownable2step: {
    address: '0x1300522C7103Eb5e041f85F8F7Dc3354501b1E75',
    name: 'Verify Ownable2Step',
  },
  combined: { address: '0x0e46dF975AF95B8bf8F52AbC97a49669C2d663b5', name: 'Verify Combined' },
};
for (const mock of Object.values(MOCKS)) mock.network = NETWORKS.sepolia;

/**
 * Stellar Asset Contracts on Stellar Testnet (features/sac.md). Their admin is not listed here:
 * the journeys read it from chain during the run, because the issuer can change it at any time.
 */
export const SACS = {
  usdc: {
    key: 'usdc',
    address: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', // Circle testnet USDC
    name: 'Verify USDC SAC',
    network: NETWORKS.stellarTestnet,
  },
  xlm: {
    key: 'xlm',
    address: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', // native XLM
    name: 'Verify XLM SAC',
    network: NETWORKS.stellarTestnet,
  },
};

/**
 * Text the Stellar adapter supplies for a SAC (capabilities.labels and notes). The app holds none
 * of it, so these journeys check that the adapter's text reaches the screen unchanged.
 */
const SAC_TEXT = {
  contractType: 'Stellar Asset Contract',
  oneStepFeature: 'One-Step Admin Transfer',
  adminName: 'Asset Admin',
  adminDescriptionStart: 'The asset admin can mint',
  nativeNoAdminNote: 'The native asset has no admin',
};
/**
 * An OpenZeppelin access-control contract on Stellar Testnet: the adapters' indexer-integration
 * fixture (two-step Ownable + two-step AccessControl with role enumeration). Not team-owned and its
 * members change, so the journey asserts what the adapter reports for it, never member counts.
 */
export const STELLAR_OZ = {
  key: 'stellar-oz',
  address: 'CAY5WHNBXMBFAFGCGYWZUXLPCSGXNUWQUYATPHDVRDKN2OKKY33OCCKC',
  name: 'Verify Stellar OZ AccessControl',
  network: NETWORKS.stellarTestnet,
  // Badges on "Contract Added" and the Dashboard (Contract Type, Contract Features).
  capabilities: [
    'AccessControl',
    'Ownable',
    'Two-Step Ownership',
    'Two-Step Admin',
    'Enumerable Roles',
  ],
  // Role cards the adapter names for the owner and the two-step admin.
  fixedRoles: ['Owner', 'Contract Admin'],
};

// The app's own generic copy for a contract with no admin and without history.
const APP_TEXT = {
  noAdminTitle: 'No Admin',
  noAdminSentence: 'This contract has no admin. There is nothing to manage.',
  historyNotAvailable: 'History Not Available',
};
// Badges the app shows for OpenZeppelin interfaces. None may appear for a SAC.
const OZ_INTERFACE_BADGES =
  /\bAccessControl\b|\bOwnable\b|Two-Step Ownership|Two-Step Admin|Enumerable Roles/;

const STELLAR_JOURNEYS = ['sac-usdc', 'sac-xlm', 'stellar-oz'];
/** The journey's network: Stellar Testnet for the Stellar journeys, else Sepolia. */
const JOURNEY_NETWORK = STELLAR_JOURNEYS.includes(JOURNEY)
  ? NETWORKS.stellarTestnet
  : NETWORKS.sepolia;
const DATA_TIMEOUT = 60_000; // RPC + indexer data usually lands in ~15 s

fs.mkdirSync(OUT, { recursive: true });
const journal = [];
const problems = [];
let shotNo = 0;

function log(line) {
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'journal.md'), line + '\n');
}

// Hosts the app talks to for this journey's data: RPC, access-control indexer, ABI / spec sources.
// stellar-oz needs the indexer for its history and loads no SAC spec.
const DATA_HOSTS =
  JOURNEY === 'stellar-oz' ? [STELLAR_HOSTS.rpc, STELLAR_HOSTS.indexer] : JOURNEY_NETWORK.hosts;
// VERIFY_BROWSER_EGRESS, see launchWithNetwork. Anything but "direct" or "relay" means "auto".
const EGRESS = process.env.VERIFY_BROWSER_EGRESS || 'auto';

/**
 * An environment problem found inside a journey (a data host the driver itself cannot reach).
 * main() reports it as BLOCKED (exit 3), never as an app FAIL.
 */
class BlockedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BlockedError';
  }
}

/**
 * Byte-for-byte CONNECT relay in this Node process. Used only as a fallback when the browser's own
 * network is dead (see launchWithNetwork). TLS stays end to end between the browser and the real
 * host; the relay never sees or changes content. Loopback (the app itself) bypasses it.
 */
let relay = null;
async function startRelay() {
  if (relay) return relay;
  const server = http.createServer((req, res) => {
    res.writeHead(405);
    res.end('CONNECT only');
  });
  server.on('connect', (req, client, head) => {
    // req.url is the CONNECT authority: "host:443" or "[ipv6]:443". Relay HTTPS (443) only.
    const m = /^(?:\[([^\]]+)\]|([^:\[\]]+)):(\d+)$/.exec(req.url || '');
    const host = m && (m[1] || m[2]);
    if (!host || m[3] !== '443') {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = net.connect(443, host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  relay = { server, url: `http://127.0.0.1:${server.address().port}` };
  return relay;
}

/** Open connections to every data host from the app's origin; resolve to per-host results. */
async function warmUp(context, timeoutMs) {
  const probe = await context.newPage();
  const loaded = await probe
    .goto(`${URL_BASE}/OZ-Logo-BlackBG.svg`, { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!loaded) {
    await probe.close();
    return DATA_HOSTS.map(({ url }) => ({
      url,
      ok: false,
      error: 'app origin did not load',
      ms: 0,
    }));
  }
  const results = await probe
    .evaluate(
      async ({ targets, timeoutMs }) =>
        Promise.all(
          targets.map(async ({ url, method, body }) => {
            const t = Date.now();
            try {
              const r = await fetch(url, {
                method,
                body,
                headers: body ? { 'content-type': 'application/json' } : {},
                signal: AbortSignal.timeout(timeoutMs),
              });
              return { url, ok: true, status: r.status, ms: Date.now() - t };
            } catch (e) {
              return { url, ok: false, error: e.name, ms: Date.now() - t };
            }
          })
        ),
      { targets: DATA_HOSTS, timeoutMs }
    )
    .catch((e) =>
      DATA_HOSTS.map(({ url }) => ({ url, ok: false, error: e.message.split('\n')[0], ms: 0 }))
    );
  await probe.close();
  return results;
}

/**
 * Launch Chromium and make sure it can reach the data hosts before the app runs.
 *
 * Why: on the reference macOS machine (network extensions: endpoint security, VPN transparent
 * proxy, Tailscale DNS) a fresh browser's first connection to each host takes ~7-8 s, and for long
 * stretches the browser cannot connect at all while Node and curl on the same machine can. A cold
 * or dead browser network shows up in the app as "Failed to Load Contract".
 *
 * Egress (VERIFY_BROWSER_EGRESS): "direct" = browser's own network only; "relay" = always through
 * the CONNECT relay above; "auto" (default) = direct first, relay if direct cannot warm up. The
 * warm-up runs from the app's origin (Chromium partitions connection pools by site) and sends one
 * real request per data host (RPC eth_chainId, indexer {__typename}, Etherscan eth_blockNumber,
 * Sourcify root) to open and prove the connections. It does not touch app state; the app still
 * makes all of its own requests. If nothing gets through the journey
 * is BLOCKED (environment), not FAIL (app).
 */
async function launchWithNetwork() {
  const egress = EGRESS;
  const plan =
    egress === 'direct'
      ? ['direct', 'direct']
      : egress === 'relay'
        ? ['relay', 'relay']
        : ['direct', 'relay', 'relay'];
  for (const [i, mode] of plan.entries()) {
    const launchOpts = { channel: 'chromium', headless: !args.headed };
    if (mode === 'relay')
      launchOpts.proxy = { server: (await startRelay()).url, bypass: '127.0.0.1,localhost' };
    const browser = await chromium.launch(launchOpts);
    // Tall viewport: in short viewports the Add Contract dialog's "Add" button sits below the dialog
    // edge and a click lands on the backdrop, closing the dialog.
    const context = await browser.newContext({ viewport: { width: 1440, height: 1400 } });
    const results = await warmUp(context, mode === 'direct' ? 20_000 : 30_000);
    const summary = results
      .map((r) => `${new URL(r.url).host} ${r.ok ? r.status : r.error} ${r.ms}ms`)
      .join(', ');
    // In auto mode a slow direct warm-up (>3 s per host) means the browser's network is degraded;
    // the app's own short RPC timeouts would then fail, so prefer the relay.
    const healthy = results.every(
      (r) => r.ok && (egress !== 'auto' || mode !== 'direct' || r.ms < 3000)
    );
    if (healthy) {
      log(`- **browser network warm-up** -> egress ${mode} (attempt ${i + 1}): ${summary}`);
      return { browser, context, egress: mode };
    }
    log(`- browser network warm-up attempt ${i + 1} (egress ${mode}) not usable: ${summary}`);
    await browser.close();
  }
  return null;
}

function writeResult(status, error, egress) {
  fs.writeFileSync(
    path.join(OUT, 'result.json'),
    JSON.stringify(
      { journey: JOURNEY, mode: args.mode, url: URL_BASE, egress, status, error, steps: journal },
      null,
      2
    )
  );
}

/** How the warm-up tried to reach the data hosts under `egress`, for the BLOCKED message. */
function egressTried(egress) {
  if (egress === 'direct') return 'directly (VERIFY_BROWSER_EGRESS=direct: relay not tried)';
  if (egress === 'relay') return 'through the relay (VERIFY_BROWSER_EGRESS=relay)';
  return 'directly or through the relay';
}

/** Environment problem (browser network, harness, launch): BLOCKED, exit 3, result.json written. */
function blocked(error) {
  log(`\n**BLOCKED**: ${error}`);
  writeResult('blocked', error, null);
  relay?.server.close();
  console.log(`${JOURNEY}: BLOCKED`);
  process.exit(3);
}

async function main() {
  ({ chromium } = require('playwright'));
  const launched = await launchWithNetwork();
  if (!launched) {
    blocked(
      `browser could not reach the ${JOURNEY_NETWORK.label} data hosts ${egressTried(EGRESS)}: machine network, not the app`
    );
  }
  const { browser, context, egress } = launched;
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // RPC / indexer / explorer outages show up here first (e.g. net::ERR_NAME_NOT_RESOLVED).
  page.on('requestfailed', (r) =>
    fs.appendFileSync(
      path.join(OUT, 'network-failures.txt'),
      `${r.failure()?.errorText} ${r.url()}\n`
    )
  );
  page.on('console', (m) => {
    if (m.type() === 'error')
      fs.appendFileSync(path.join(OUT, 'console-errors.txt'), m.text() + '\n');
  });

  log(`# ${JOURNEY} (${args.mode || 'unknown'} mode) against ${URL_BASE}\n`);
  log(`started ${new Date().toISOString()}\n`);
  const t = makeKit(page);
  let status = 'pass';
  let error = null;
  try {
    const fn = JOURNEYS[JOURNEY];
    if (!fn)
      throw new Error(`unknown journey "${JOURNEY}". Known: ${Object.keys(JOURNEYS).join(', ')}`);
    await fn(t, args);
    if (problems.length) throw new Error(`uncaught page errors:\n${problems.join('\n')}`);
  } catch (e) {
    status = e instanceof BlockedError ? 'blocked' : 'fail';
    error = String(e?.message || e)
      .split('\n')
      .slice(0, 6)
      .join('\n');
    log(`\n**${status.toUpperCase()}**: ${error}`);
    await t.captureFailure();
  }
  await context.tracing.stop({ path: path.join(OUT, 'trace.zip') }).catch(() => {});
  await browser.close().catch(() => {});
  writeResult(status, error, egress);
  relay?.server.close();
  log(`\nresult: ${status.toUpperCase()} (${OUT})`);
  console.log(`${JOURNEY}: ${status.toUpperCase()}`);
  process.exit({ pass: 0, fail: 1, blocked: 3 }[status]);
}

function makeKit(page) {
  const kit = {
    page,
    /** One user action and the observable result it must produce. */
    async step(action, fn) {
      const started = Date.now();
      const observed = await fn();
      const entry = { action, observed: observed ?? 'ok', ms: Date.now() - started };
      journal.push(entry);
      log(`- **${action}** -> ${entry.observed} (${entry.ms} ms)`);
      return observed;
    },
    /** Screenshot + ARIA snapshot of the page (or a locator), numbered in capture order. */
    async shot(name, locator) {
      const n = String(++shotNo).padStart(2, '0');
      const base = path.join(OUT, `${n}-${name}`);
      await page.screenshot({ path: `${base}.png`, fullPage: true });
      fs.writeFileSync(`${base}.aria.txt`, await (locator || page.locator('body')).ariaSnapshot());
      log(`  - evidence: ${n}-${name}.png, ${n}-${name}.aria.txt`);
    },
    /**
     * Best-effort evidence after a failure: viewport screenshot (a full-page one can hang on a page
     * that never finished loading), then the ARIA tree. Each part that cannot be captured is logged
     * instead of silently skipped.
     */
    async captureFailure() {
      const n = String(++shotNo).padStart(2, '0');
      const base = path.join(OUT, `${n}-failure`);
      const got = [];
      try {
        await page.screenshot({ path: `${base}.png`, timeout: 15_000 });
        got.push(`${n}-failure.png`);
      } catch (e) {
        log(`  - failure screenshot not captured: ${String(e?.message || e).split('\n')[0]}`);
      }
      try {
        fs.writeFileSync(
          `${base}.aria.txt`,
          await page.locator('body').ariaSnapshot({ timeout: 10_000 })
        );
        got.push(`${n}-failure.aria.txt`);
      } catch (e) {
        log(`  - failure ARIA snapshot not captured: ${String(e?.message || e).split('\n')[0]}`);
      }
      if (got.length) log(`  - evidence: ${got.join(', ')}`);
    },
    nav: (name) => page.getByRole('button', { name, exact: true }),
    main: () => page.getByRole('main'),
  };
  return kit;
}

// ---------- shared user paths ----------

/** Open the app and wait until it is usable: nav rendered and the network list loaded. */
async function openApp(t, route = '/') {
  const { page } = t;
  await t.step(`open ${route}`, async () => {
    // 'domcontentloaded', not 'load': on a loaded machine 'load' (all subresources) can exceed the
    // timeout. Usability is proven by the nav buttons and network list below.
    await page.goto(URL_BASE + route, { timeout: 60_000, waitUntil: 'domcontentloaded' });
    for (const name of [
      'Dashboard',
      'Authorized Accounts',
      'Roles',
      'Role Changes',
      'Address Book',
    ]) {
      await t.nav(name).waitFor({ timeout: 120_000 });
    }
    // Picking an ecosystem in Add Contract while this still says "Loading networks..." can close the
    // dialog, so wait for it.
    await page
      .getByRole('combobox')
      .first()
      .filter({ hasNotText: 'Loading networks' })
      .waitFor({ timeout: 60_000 });
    const net = (await page.getByRole('combobox').first().innerText()).replace(/\s+/g, ' ').trim();
    return `title "${await page.title()}", 5 nav buttons, sidebar network "${net}"`;
  });
}

/**
 * A row in a network selector's open list. ui-components 3.14.0 rebuilt NetworkSelector as a
 * listbox, so its rows are `option`; up to 3.13.0 they were `menuitem`. Accept both, so journeys
 * run on either side of that upgrade.
 */
function networkItem(page, item) {
  return page.getByRole('option', item).or(page.getByRole('menuitem', item));
}

/**
 * Choose a network (default "Sepolia testnet") in the sidebar network selector, as a user would, so
 * every journey starts from the same network. It starts on "Sepolia" in dev (mainnet disabled by
 * app.config.json) and on "Ethereum mainnet" in Docker (the Dockerfile env enables mainnet); with
 * another network selected, a contract added from the Dashboard empty state is saved but not
 * selected.
 */
async function selectNetwork(t, net = NETWORKS.sepolia) {
  const { page } = t;
  const selector = page.getByRole('combobox').first();
  const current = async () => (await selector.innerText()).replace(/\s+/g, ' ').trim();
  await t.step(`choose sidebar network "${net.label}"`, async () => {
    const before = await current();
    // On a slow load the menu has been seen to re-render while opening, leaving the item never
    // clickable; close it and retry.
    for (let attempt = 1; attempt <= 3 && !net.selected.test(before); attempt++) {
      await selector.click();
      const picked = await networkItem(page, net.item)
        .first()
        .click({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      if (picked) break;
      await page.keyboard.press('Escape').catch(() => {});
    }
    // Require it to stay on the network for two consecutive checks (guards against a late
    // auto-switch).
    let stable = 0;
    await until(
      async () => {
        stable = net.selected.test(await current()) ? stable + 1 : 0;
        return stable >= 2;
      },
      20_000,
      `the sidebar network to settle on ${net.label}`
    );
    const now = await current();
    return net.selected.test(before) ? `already "${before}"` : `was "${before}", now "${now}"`;
  });
}

/** Poll fn() until it returns a truthy value or the timeout passes. */
async function until(fn, timeout, what) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      /* element not there yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timed out after ${timeout / 1000}s waiting for ${what}`);
}

const escapeRegExp = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const text = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ').trim();

/** Pick the mock contract for this run (--contract, default AccessControl). */
function mockFor(argsIn, fallback = 'ac') {
  const key = argsIn.contract && argsIn.contract !== true ? String(argsIn.contract) : fallback;
  const mock = MOCKS[key];
  if (!mock)
    throw new Error(`unknown --contract ${key}; use one of ${Object.keys(MOCKS).join(', ')}`);
  return { key, ...mock };
}

/**
 * Add a contract the way a user does: Add Contract dialog -> Blockchain -> Network -> name +
 * address -> Add, on the contract's network (mock.network; Ethereum (EVM) / Sepolia testnet for the
 * mocks). Two entry points behave differently on success:
 *   via 'sidebar'     "Select Contract" -> "Add new contract": dialog shows "Contract Added" -> Done.
 *   via 'empty-state' Dashboard "Add Contract" (only with no contract selected): the new contract is
 *                     auto-selected, the empty state unmounts with its dialog, and only the
 *                     "Contract added successfully" toast confirms it.
 * Either way the contract ends up selected in the sidebar. `onAdded(dialog)` runs while the
 * "Contract Added" step is on screen, before "Done" (sidebar entry only), to check what it shows.
 */
async function addContract(t, mock, via = 'sidebar', { onAdded } = {}) {
  const { page } = t;
  const net = mock.network;
  const dialog = page.getByRole('dialog');
  if (onAdded && via !== 'sidebar')
    throw new Error('onAdded needs the sidebar entry: only it shows the "Contract Added" step');
  await t.step(`open Add Contract dialog via ${via}`, async () => {
    if (via === 'empty-state') {
      for (let attempt = 1; attempt <= 3; attempt++) {
        await t.main().getByRole('button', { name: 'Add Contract' }).click();
        const opened = await dialog
          .getByRole('heading', { name: 'Add Contract' })
          .waitFor({ timeout: 5000 })
          .then(() => true)
          .catch(() => false);
        if (opened)
          return `Dashboard empty state "Add Contract"${attempt > 1 ? ` (attempt ${attempt})` : ''}`;
      }
      throw new Error(
        'Add Contract dialog did not open from the Dashboard empty state after 3 clicks'
      );
    }
    await openContractMenu(t);
    await page.getByRole('menuitem', { name: 'Add new contract' }).click();
    return 'sidebar contract selector -> "Add new contract"';
  });
  await dialog.getByRole('heading', { name: 'Add Contract' }).waitFor();
  await t.step(`choose Blockchain "${net.blockchain}"`, async () => {
    const blockchain = dialog.getByRole('combobox', { name: 'Blockchain' });
    if ((await text(blockchain)).includes(net.blockchain))
      return `already "${net.blockchain}" (from the selected network)`;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await blockchain.click();
      const ok = await page
        .getByRole('menuitem', { name: net.blockchain })
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (ok && (await dialog.isVisible()) && (await text(blockchain)).includes(net.blockchain)) {
        return `Blockchain shows "${net.blockchain}"${attempt > 1 ? ` (attempt ${attempt})` : ''}`;
      }
      await page.keyboard.press('Escape').catch(() => {});
      if (!(await dialog.isVisible()))
        throw new Error('Add Contract dialog closed while picking the ecosystem');
    }
    throw new Error(`could not select ${net.blockchain} in 3 attempts`);
  });
  await t.step(`choose Network "${net.label}"`, async () => {
    const network = dialog.getByRole('combobox').nth(1);
    if (!(await text(network)).includes(net.label)) {
      await network.click();
      await networkItem(page, net.item).first().click();
    }
    await dialog
      .getByRole('textbox', { name: net.addressField })
      .waitFor({ timeout: DATA_TIMEOUT });
    return `Network "${net.label}"; Contract Name and ${net.addressField.source.slice(1)} fields shown`;
  });
  await t.step(`enter name "${mock.name}" and address ${mock.address}`, async () => {
    await dialog.getByRole('textbox', { name: /^Contract Name/ }).fill(mock.name);
    await dialog.getByRole('textbox', { name: net.addressField }).fill(mock.address);
    const add = dialog.getByRole('button', { name: 'Add', exact: true });
    await until(() => add.isEnabled(), 30_000, 'the Add button to enable');
    return '"Add" enabled';
  });
  await t.shot(`add-${mock.key}-filled`, dialog);
  await t.step('click "Add"', async () => {
    const add = dialog.getByRole('button', { name: 'Add', exact: true });
    await add.scrollIntoViewIfNeeded();
    await add.click();
    const toast = page.getByText('Contract added successfully', { exact: true });
    const outcome = await until(
      async () => {
        if (await dialog.isVisible()) {
          const h = await text(dialog.getByRole('heading', { level: 2 }).first()).catch(() => '');
          if (/Contract Added|Failed to Load Contract|Contract Not Supported/.test(h)) return h;
          return null;
        }
        return (await toast.isVisible()) ? 'closed-with-toast' : null;
      },
      90_000,
      'the dialog to leave "Loading Contract..."'
    );
    if (outcome === 'Contract Added') {
      await dialog.getByText('Contract added successfully!').waitFor();
      await t.shot(`add-${mock.key}-success`, dialog);
      return 'dialog "Contract Added" with "Contract added successfully!"';
    }
    if (outcome === 'Contract Not Supported') {
      // The base-revision result for a SAC; read as FAIL, which is how a base run shows the
      // journey detects the change.
      await t.shot(`add-${mock.key}-not-supported`, dialog);
    }
    if (outcome === 'closed-with-toast') {
      if (via !== 'empty-state') throw new Error('dialog closed without its success step');
      return 'dialog closed (empty state replaced by the new contract); toast "Contract added successfully"';
    }
    throw new Error(`dialog ended at "${outcome}": ${await text(dialog)}`);
  });
  if (onAdded) await onAdded(dialog);
  if (await dialog.isVisible()) {
    await t.step('click "Done"', async () => {
      await dialog.getByRole('button', { name: 'Done' }).click();
      await dialog.waitFor({ state: 'hidden' });
      return 'dialog closed';
    });
  }
  await t.step('read the sidebar contract selector', async () => {
    await page
      .getByRole('button', { name: new RegExp(escapeRegExp(mock.name)) })
      .first()
      .waitFor({ timeout: 15_000 });
    return `selector shows "${mock.name}"`;
  });
}

/** Open the sidebar contract selector menu ("Select Contract" or the selected contract's name). */
async function openContractMenu(t) {
  // The selected contract's button carries its truncated address: 0x… (EVM) or C… (Stellar).
  const trigger = t.page
    .getByRole('button', { name: /Select Contract|0x[0-9a-fA-F]{4}\.\.\.|\bC[A-Z2-7]{4,}\.\.\./ })
    .first();
  const menu = t.page.getByRole('menu');
  // A click right after load has been seen to not open the menu; check and retry.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await trigger.click();
    if (
      await menu
        .waitFor({ timeout: 3000 })
        .then(() => true)
        .catch(() => false)
    )
      return menu;
  }
  throw new Error('sidebar contract selector menu did not open after 3 clicks');
}

/** Navigate with the sidebar and wait for the page heading. */
async function goTo(t, nav, route) {
  await t.step(`sidebar "${nav}"`, async () => {
    await t.nav(nav).click();
    await t.page.waitForURL((u) => new URL(u).pathname === route);
    await t.main().getByRole('heading', { name: nav, level: 1 }).waitFor();
    return `URL ${route}, heading "${nav}"`;
  });
}

// Data rows contain cells; empty states ("No Role Changes Found") render as a row whose single cell
// holds a heading, so rows with a heading are not data.
const dataRows = (table) =>
  table
    .getByRole('row')
    .filter({ has: table.page().getByRole('cell') })
    .filter({ hasNot: table.page().getByRole('heading') });

/** Dashboard stat cards once loaded: "Roles N Configured…", "Authorized Accounts N With active…". */
async function readDashboardStats(main) {
  return until(
    async () => {
      const body = await text(main);
      const roles = body.match(/Roles (\d+) Configured/);
      const accounts = body.match(/Authorized Accounts (\d+) With active/);
      return roles && accounts
        ? { roles: Number(roles[1]), accounts: Number(accounts[1]), body }
        : null;
    },
    DATA_TIMEOUT,
    'the Roles and Authorized Accounts stats to load'
  );
}

// ---------- Stellar chain read (SAC journeys) ----------
//
// The expected admin is read from chain by this driver, not from the app: Soroban RPC
// getLedgerEntries for the contract's instance entry, then the `Admin` key of its instance storage,
// which is what the SAC's `admin()` returns. Plain fetch + a minimal XDR reader, so the harness
// gains no dependency. Docs: developers.stellar.org (getLedgerEntries; Stellar XDR Stellar-contract).

const STRKEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STRKEY_VERSION = { account: 6 << 3, contract: 2 << 3 }; // "G…", "C…"
const STRKEY_RAW_LENGTH = 35; // version byte + 32-byte key + 2-byte CRC16
const XDR = {
  LEDGER_ENTRY_CONTRACT_DATA: 6,
  SC_ADDRESS_ACCOUNT: 0,
  SC_ADDRESS_CONTRACT: 1,
  PUBLIC_KEY_ED25519: 0,
  SCV_LEDGER_KEY_CONTRACT_INSTANCE: 20,
  DURABILITY_PERSISTENT: 1,
  CONTRACT_EXECUTABLE_WASM: 0,
  CONTRACT_EXECUTABLE_STELLAR_ASSET: 1,
};
const CHAIN_READ_TIMEOUT = 20_000;

function crc16xmodem(bytes) {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Strkey ("G…" / "C…") -> 32-byte key, checking version byte and checksum. */
function strkeyDecode(strkey, version) {
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const ch of strkey) {
    const v = STRKEY_ALPHABET.indexOf(ch);
    if (v < 0) throw new Error(`not a strkey: ${strkey}`);
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const raw = Uint8Array.from(bytes);
  const crc = crc16xmodem(raw.subarray(0, 33));
  if (
    raw.length !== STRKEY_RAW_LENGTH ||
    raw[0] !== version ||
    raw[33] !== (crc & 0xff) ||
    raw[34] !== crc >> 8
  )
    throw new Error(`not a valid strkey of the expected kind: ${strkey}`);
  return raw.subarray(1, 33);
}

/** 32-byte key -> strkey ("G…" / "C…"). */
function strkeyEncode(version, key) {
  const raw = new Uint8Array(STRKEY_RAW_LENGTH);
  raw[0] = version;
  raw.set(key, 1);
  const crc = crc16xmodem(raw.subarray(0, 33));
  raw[33] = crc & 0xff;
  raw[34] = crc >> 8;
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of raw) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += STRKEY_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += STRKEY_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Sequential XDR reader over a Buffer. */
function xdrReader(buf) {
  let o = 0;
  const r = {
    u32() {
      const v = buf.readUInt32BE(o);
      o += 4;
      return v;
    },
    bytes(n) {
      const v = buf.subarray(o, o + n);
      o += n;
      return v;
    },
    varBytes() {
      const n = r.u32();
      const v = r.bytes(n);
      o += (4 - (n % 4)) % 4; // XDR pads to 4 bytes
      return v;
    },
    skip(n) {
      o += n;
    },
  };
  return r;
}

/** SCAddress -> strkey. Only account and contract addresses can hold a SAC admin. */
function readScAddress(x) {
  const type = x.u32();
  if (type === XDR.SC_ADDRESS_ACCOUNT) {
    if (x.u32() !== XDR.PUBLIC_KEY_ED25519) throw new Error('unknown public key type');
    return strkeyEncode(STRKEY_VERSION.account, x.bytes(32));
  }
  if (type === XDR.SC_ADDRESS_CONTRACT) return strkeyEncode(STRKEY_VERSION.contract, x.bytes(32));
  throw new Error(`unsupported SCAddress type ${type}`);
}

/**
 * SCVal -> { type, value }. Reads every SCVal arm so it can walk past storage entries it does not
 * need (asset info, metadata); only symbol, vec, map, address and the instance carry a value.
 */
function readScVal(x) {
  const type = x.u32();
  switch (type) {
    case 0: // bool
      return { type: 'bool', value: x.u32() === 1 };
    case 1: // void
      return { type: 'void' };
    case 2: // error: type + code
    case 5: // u64
    case 6: // i64
    case 7: // timepoint
    case 8: // duration
    case 21: // ledger key nonce (i64)
      x.skip(8);
      return { type: 'scalar' };
    case 3: // u32
    case 4: // i32
      x.skip(4);
      return { type: 'scalar' };
    case 9: // u128
    case 10: // i128
      x.skip(16);
      return { type: 'scalar' };
    case 11: // u256
    case 12: // i256
      x.skip(32);
      return { type: 'scalar' };
    case 13: // bytes
    case 14: // string
      x.varBytes();
      return { type: 'opaque' };
    case 15: // symbol
      return { type: 'symbol', value: x.varBytes().toString('utf8') };
    case 16: // vec (optional)
      return { type: 'vec', value: x.u32() ? readArray(x, () => readScVal(x)) : null };
    case 17: // map (optional)
      return {
        type: 'map',
        value: x.u32() ? readArray(x, () => [readScVal(x), readScVal(x)]) : null,
      };
    case 18: // address
      return { type: 'address', value: readScAddress(x) };
    case 19: {
      // contract instance: executable, optional storage map
      const executable = x.u32();
      if (executable === XDR.CONTRACT_EXECUTABLE_WASM) x.skip(32); // wasm hash
      const storage = x.u32() ? readArray(x, () => [readScVal(x), readScVal(x)]) : [];
      return { type: 'instance', executable, storage };
    }
    case 20: // ledger key contract instance
      return { type: 'instance-key' };
    default:
      throw new Error(`unsupported SCVal type ${type}`);
  }
}

function readArray(x, readItem) {
  return Array.from({ length: x.u32() }, readItem);
}

/**
 * The admin of a SAC on Stellar Testnet, read from chain: a "G…"/"C…" address, or null when the
 * contract stores none (native XLM). Throws BlockedError when the RPC cannot be reached or answers
 * with an error (environment), and Error when the entry is not a SAC instance (data).
 */
async function readSacAdmin(contractId) {
  const key = Buffer.alloc(48);
  key.writeUInt32BE(XDR.LEDGER_ENTRY_CONTRACT_DATA, 0);
  key.writeUInt32BE(XDR.SC_ADDRESS_CONTRACT, 4);
  Buffer.from(strkeyDecode(contractId, STRKEY_VERSION.contract)).copy(key, 8);
  key.writeUInt32BE(XDR.SCV_LEDGER_KEY_CONTRACT_INSTANCE, 40);
  key.writeUInt32BE(XDR.DURABILITY_PERSISTENT, 44);
  const rpc = STELLAR_HOSTS.rpc.url;
  let body;
  try {
    const res = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getLedgerEntries',
        params: { keys: [key.toString('base64')] },
      }),
      signal: AbortSignal.timeout(CHAIN_READ_TIMEOUT),
    });
    body = await res.json();
  } catch (e) {
    throw new BlockedError(`driver could not read ${contractId} from ${rpc}: ${e?.message || e}`);
  }
  if (body.error)
    throw new BlockedError(`${rpc} getLedgerEntries failed: ${JSON.stringify(body.error)}`);
  const entry = body.result?.entries?.[0];
  if (!entry) throw new Error(`no contract instance on chain for ${contractId}`);
  const x = xdrReader(Buffer.from(entry.xdr, 'base64'));
  if (x.u32() !== XDR.LEDGER_ENTRY_CONTRACT_DATA)
    throw new Error('ledger entry is not contract data');
  x.u32(); // ext
  readScAddress(x); // contract
  readScVal(x); // key
  x.u32(); // durability
  const instance = readScVal(x);
  if (instance.type !== 'instance' || instance.executable !== XDR.CONTRACT_EXECUTABLE_STELLAR_ASSET)
    throw new Error(`${contractId} is not a Stellar Asset Contract on chain`);
  // The SAC stores its admin under DataKey::Admin, encoded as Vec[Symbol("Admin")].
  const admin = instance.storage.find(
    ([k]) => k.type === 'vec' && k.value?.length === 1 && k.value[0].value === 'Admin'
  );
  if (!admin) return null;
  if (admin[1].type !== 'address') throw new Error('the stored admin is not an address');
  return admin[1].value;
}

// ---------- SAC journey steps ----------

/** Read the SAC's admin from chain and check it is the kind of asset the journey expects. */
async function readExpectedAdmin(t, sac, { issued }) {
  let admin = null;
  await t.step(
    `read the admin of ${sac.address} from chain (Soroban RPC getLedgerEntries)`,
    async () => {
      admin = await readSacAdmin(sac.address);
      if (issued && !admin)
        throw new Error('the contract stores no admin; expected an issued asset');
      if (!issued && admin) throw new Error(`the contract stores admin ${admin}; expected none`);
      return admin ? `admin ${admin}` : 'no admin stored (as expected for the native asset)';
    }
  );
  return admin;
}

/**
 * The "Contract Added" step's capability summary: the adapter's type label, the one-step badge
 * for an issued asset only, the native no-admin note for native XLM only, no OpenZeppelin badge.
 */
function checkSacSummary(t, { issued }) {
  return async (dialog) => {
    await t.step('read the capability summary on "Contract Added"', async () => {
      const summary = await text(dialog);
      if (!summary.includes(SAC_TEXT.contractType))
        throw new Error(`no "${SAC_TEXT.contractType}" label: ${summary}`);
      if (summary.includes(SAC_TEXT.oneStepFeature) !== issued)
        throw new Error(`"${SAC_TEXT.oneStepFeature}" badge ${issued ? 'missing' : 'shown'}`);
      if (summary.includes(SAC_TEXT.nativeNoAdminNote) === issued)
        throw new Error(`native no-admin note ${issued ? 'shown' : 'missing'}`);
      const oz = summary.match(OZ_INTERFACE_BADGES);
      if (oz) throw new Error(`OpenZeppelin interface badge "${oz[0]}" shown for a SAC`);
      return `"${SAC_TEXT.contractType}", ${issued ? `"${SAC_TEXT.oneStepFeature}"` : `note "${SAC_TEXT.nativeNoAdminNote}…"`}, no OpenZeppelin interface badge`;
    });
  };
}

/** Dashboard of a SAC: the adapter's type label and the expected Roles / Authorized Accounts counts. */
async function checkSacDashboard(t, sac, { issued }) {
  const expected = issued ? 1 : 0;
  await t.step('read Dashboard contract data', async () => {
    const main = t.main();
    await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
    await main.getByText(sac.name).first().waitFor();
    const stats = await readDashboardStats(main);
    if (!stats.body.includes(`Contract Type ${SAC_TEXT.contractType}`))
      throw new Error(`Contract Type is not "${SAC_TEXT.contractType}": ${stats.body}`);
    if (stats.body.includes(SAC_TEXT.oneStepFeature) !== issued)
      throw new Error(
        `"${SAC_TEXT.oneStepFeature}" ${issued ? 'missing' : 'shown'} on the Dashboard`
      );
    if (stats.roles !== expected || stats.accounts !== expected)
      throw new Error(
        `stats Roles ${stats.roles}, Authorized Accounts ${stats.accounts}; expected ${expected} and ${expected}`
      );
    return `Contract Type "${SAC_TEXT.contractType}"${issued ? `, feature "${SAC_TEXT.oneStepFeature}"` : ''}; stats Roles ${stats.roles}, Authorized Accounts ${stats.accounts}`;
  });
  await t.shot(`sac-${sac.key}-dashboard`, t.main());
}

/**
 * Click the "Copy address" button in scope and return the clipboard: the full address a user gets,
 * where the page shows it truncated.
 */
async function copyAddress(t, scope) {
  await t.page
    .context()
    .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL_BASE });
  await scope.getByRole('button', { name: 'Copy address' }).first().click();
  return t.page.evaluate(() => navigator.clipboard.readText());
}

/** "CBIELT...XDAMA"-style text the app shows for an address (ui-utils truncateMiddle). */
const truncated = (address, start, end) => `${address.slice(0, start)}...${address.slice(-end)}`;

/** Stellar addresses ("G…" / "C…") that `pageText` shows truncated to start…end, in page order. */
function shownAddresses(pageText, start, end) {
  const pattern = new RegExp(`\\b[GC][A-Z2-7]{${start - 1}}\\.\\.\\.[A-Z2-7]{${end}}\\b`, 'g');
  return pageText.match(pattern) ?? [];
}

/**
 * Throw unless `shown` (from shownAddresses) holds the chain admin in its start…end form, naming
 * what the page shows instead. The full address is checked separately through the clipboard.
 */
function expectAdminShown(shown, admin, start, end, page) {
  const expected = truncated(admin, start, end);
  if (!shown.includes(expected))
    throw new Error(
      `admin on ${page} is ${shown.join(', ') || 'not shown'}; expected the chain admin ${admin} (shown as ${expected})`
    );
}

/** Roles or Authorized Accounts shows the generic no-admin state, the adapter's note, no action. */
async function checkNoAdminState(t, nav, route, shotName) {
  await goTo(t, nav, route);
  await t.step(`read the ${nav} page`, async () => {
    const main = t.main();
    await main
      .getByRole('heading', { name: APP_TEXT.noAdminTitle })
      .waitFor({ timeout: DATA_TIMEOUT });
    await main.getByText(APP_TEXT.noAdminSentence).waitFor();
    await main.getByText(SAC_TEXT.nativeNoAdminNote, { exact: false }).first().waitFor();
    const buttons = (await main.getByRole('button').allInnerTexts()).map((b) => b.trim());
    const action = buttons.find((b) =>
      /retry|try again|assign|revoke|transfer|edit roles/i.test(b)
    );
    if (action) throw new Error(`no-admin state offers "${action}"`);
    return `"${APP_TEXT.noAdminTitle}": "${APP_TEXT.noAdminSentence}" then the adapter note; no error, no action`;
  });
  await t.shot(shotName, t.main());
}

/**
 * Throw unless `shown` (dialog or Dashboard text) carries every capability the adapter reports for
 * the OpenZeppelin contract and none of the SAC text: an OpenZeppelin contract must look as before.
 */
function checkOzCapabilities(shown, where) {
  const missing = STELLAR_OZ.capabilities.filter(
    (c) => !new RegExp(`\\b${escapeRegExp(c)}\\b`).test(shown)
  );
  if (missing.length)
    throw new Error(`${where} lacks ${missing.map((c) => `"${c}"`).join(', ')}: ${shown}`);
  const sac = [SAC_TEXT.contractType, SAC_TEXT.oneStepFeature].find((v) => shown.includes(v));
  if (sac) throw new Error(`${where} shows the SAC text "${sac}" for an OpenZeppelin contract`);
}

/** Role Changes shows the generic history-not-available state and no history table. */
async function checkHistoryNotAvailable(t, sac) {
  await goTo(t, 'Role Changes', '/role-changes');
  await t.step('read the Role Changes page', async () => {
    const main = t.main();
    await main
      .getByRole('heading', { name: APP_TEXT.historyNotAvailable })
      .waitFor({ timeout: DATA_TIMEOUT });
    if (await t.page.getByLabel('Role changes history').count())
      throw new Error('a history table is shown');
    return `"${APP_TEXT.historyNotAvailable}"; no history table`;
  });
  await t.shot(`sac-${sac.key}-role-changes`, t.main());
}

const JOURNEYS = {
  /** Doctor's browser check: the shell renders and nothing throws. */
  async smoke(t) {
    await openApp(t);
    await t.step('read Dashboard', async () => {
      await t.main().getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
      return 'Dashboard heading visible';
    });
    await t.shot('smoke');
  },

  /** features/add-contract-dashboard.md */
  async 'add-contract'(t, a) {
    const mock = mockFor(a);
    const second = { key: 'ownable', ...MOCKS.ownable };
    await openApp(t);
    await selectNetwork(t);
    await t.step('read empty Dashboard', async () => {
      await t.main().getByRole('heading', { name: 'No Contract Selected' }).waitFor();
      return '"No Contract Selected" (fresh profile)';
    });
    await addContract(t, mock, 'empty-state');
    await t.step('read Dashboard contract data', async () => {
      const main = t.main();
      await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      await main.getByText(mock.name).first().waitFor();
      const stats = await readDashboardStats(main);
      if (mock.type && !stats.body.includes(`Contract Type ${mock.type}`))
        throw new Error(`Contract Type is not ${mock.type}`);
      if (mock.roles && stats.roles !== mock.roles)
        throw new Error(`Roles stat is ${stats.roles}, expected ${mock.roles}`);
      if (mock.accounts && stats.accounts !== mock.accounts)
        throw new Error(`Authorized Accounts stat is ${stats.accounts}, expected ${mock.accounts}`);
      return `"Contract Information" for ${mock.name}, Contract Type ${mock.type ?? '?'}; stats Roles ${stats.roles}, Authorized Accounts ${stats.accounts}`;
    });
    await t.shot('dashboard', t.main());
    if (mock.key !== second.key) {
      await addContract(t, second, 'sidebar');
      await t.step(`read Dashboard for "${second.name}"`, async () => {
        await t.main().getByText(second.name).first().waitFor({ timeout: DATA_TIMEOUT });
        await until(
          async () => (await text(t.main())).includes(`Contract Type ${second.type}`),
          DATA_TIMEOUT,
          `Contract Type ${second.type}`
        );
        return `Dashboard switched to ${second.name}, Contract Type ${second.type}`;
      });
      await t.shot('dashboard-second', t.main());
    }
    await t.step('reload the page (IndexedDB persistence)', async () => {
      await t.page.reload();
      await t.nav('Dashboard').waitFor({ timeout: 60_000 });
      await t.main().getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      return 'after reload a saved contract is still selected and the Dashboard shows its data';
    });
    await t.step('open the contract selector', async () => {
      const menu = await openContractMenu(t);
      await menu.getByText(mock.name).first().waitFor();
      if (mock.key !== second.key) await menu.getByText(second.name).first().waitFor();
      await t.shot('contract-selector', menu);
      await t.page.keyboard.press('Escape');
      return `menu lists ${mock.key !== second.key ? `"${mock.name}" and "${second.name}"` : `"${mock.name}"`} plus "Add new contract"`;
    });
  },

  /** features/authorized-accounts.md */
  async 'authorized-accounts'(t, a) {
    const mock = mockFor(a);
    await openApp(t);
    await selectNetwork(t);
    await addContract(t, { key: mock.key, ...mock });
    await goTo(t, 'Authorized Accounts', '/authorized-accounts');
    const table = t.page.getByLabel('Authorized accounts');
    const total = await t.step('read the accounts table', async () => {
      // Rows arrive progressively (RPC + indexer), so wait for the expected count, or for a count
      // that holds steady for 3 s when the mock has no expected value.
      let last = -1;
      let steady = 0;
      const n = await until(
        async () => {
          const c = await dataRows(table).count();
          steady = c > 0 && c === last ? steady + 1 : 0;
          last = c;
          if (mock.accounts) return c === mock.accounts ? c : null;
          return steady >= 6 ? c : null;
        },
        DATA_TIMEOUT,
        mock.accounts ? `${mock.accounts} account rows (last saw ${last})` : 'a steady row count'
      ).catch((e) => {
        throw new Error(`${e.message}; last count ${last}`);
      });
      return n;
    });
    await t.shot('authorized-accounts', t.main());
    await t.step('search for an address that holds no role', async () => {
      await t.page
        .getByRole('textbox', { name: 'Search accounts' })
        .fill('0x000000000000000000000000000000000000dEaD');
      await t.main().getByText('No matching accounts found').waitFor();
      return '"No matching accounts found"';
    });
    await t.shot('authorized-accounts-no-match', t.main());
    await t.step('clear the search', async () => {
      await t.page.getByRole('textbox', { name: 'Search accounts' }).fill('');
      const n = await until(
        async () => ((await dataRows(table).count()) === total ? total : 0),
        15_000,
        `${total} rows again`
      );
      return `${n} rows again`;
    });
  },

  /** features/roles.md */
  async roles(t, a) {
    const mock = mockFor(a);
    await openApp(t);
    await selectNetwork(t);
    await addContract(t, { key: mock.key, ...mock });
    await goTo(t, 'Roles', '/roles');
    const cards = t.main().getByRole('button', { name: /\d+ members?/ });
    const names = await t.step('read the role list', async () => {
      await until(
        async () => {
          const c = await cards.count();
          return mock.roles ? c === mock.roles : c > 0;
        },
        DATA_TIMEOUT,
        mock.roles ? `${mock.roles} role cards` : 'role cards'
      ).catch(() => {});
      const all = (await cards.allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
      if (mock.roles && all.length !== mock.roles)
        throw new Error(`${all.length} role cards, expected ${mock.roles}: ${all.join(' | ')}`);
      return all;
    });
    await t.shot('roles', t.main());
    await t.step(`select the second role "${names[1] ?? names[0]}"`, async () => {
      const card = cards.nth(names.length > 1 ? 1 : 0);
      await card.click();
      await until(
        async () => (await card.getAttribute('aria-selected')) === 'true',
        10_000,
        'the card to be selected'
      );
      return 'card aria-selected=true; details panel shows that role';
    });
    await t.shot('role-details', t.main());
  },

  /** features/role-changes.md */
  async 'role-changes'(t, a) {
    const mock = mockFor(a);
    await openApp(t);
    await selectNetwork(t);
    await addContract(t, { key: mock.key, ...mock });
    await goTo(t, 'Role Changes', '/role-changes');
    const table = t.page.getByLabel('Role changes history');
    const total = await t.step('read the history table', async () =>
      until(async () => dataRows(table).count(), DATA_TIMEOUT, 'history rows (indexer)')
    );
    await t.shot('role-changes', t.main());
    const pager = t.page.getByRole('navigation', { name: 'Role changes pagination' });
    await t.step('page through history', async () => {
      const next = pager.getByRole('button', { name: 'Next' });
      if (!(await next.isEnabled())) return `single page (${total} rows, "Next" disabled)`;
      await next.click();
      await pager.getByText('Page 2').waitFor({ timeout: DATA_TIMEOUT });
      const n2 = await until(async () => dataRows(table).count(), DATA_TIMEOUT, 'page 2 rows');
      await t.shot('role-changes-page-2', t.main());
      await pager.getByRole('button', { name: 'Previous' }).click();
      await pager.getByText('Page 1').waitFor({ timeout: DATA_TIMEOUT });
      return `"Next" -> Page 2 with ${n2} rows; "Previous" -> Page 1`;
    });
    const search = t.page.getByRole('textbox', {
      name: 'Search by full address or transaction hash',
    });
    await t.step('search for an address with no history', async () => {
      await search.fill('0x000000000000000000000000000000000000dEaD');
      // The empty result renders as a single row holding the "No Role Changes Found" state.
      await table
        .getByRole('heading', { name: 'No Role Changes Found' })
        .waitFor({ timeout: DATA_TIMEOUT });
      return `"No Role Changes Found" (was ${total} rows)`;
    });
    await t.shot('role-changes-no-match', t.main());
    await t.step('clear the search', async () => {
      await search.fill('');
      await until(
        async () => (await dataRows(table).count()) === total,
        DATA_TIMEOUT,
        `${total} rows again`
      );
      return `${total} rows again`;
    });
  },

  /** features/address-book.md */
  async 'address-book'(t) {
    await openApp(t);
    await goTo(t, 'Address Book', '/address-book');
    await t.step('read the empty book', async () => {
      await t.main().getByText('Saved Addresses').first().waitFor();
      await t.main().getByRole('heading', { name: 'No aliases yet' }).waitFor();
      return '"Saved Addresses" with "No aliases yet" (fresh profile)';
    });
    await t.shot('address-book', t.main());
    await t.step('click "Add Alias"', async () => {
      await t.main().getByRole('button', { name: 'Add Alias' }).click();
      await until(
        async () => (await t.page.getByRole('textbox').count()) > 0,
        10_000,
        'the alias form'
      );
      return 'alias form opened';
    });
    await t.shot('address-book-add-form');
  },

  /** features/sac.md: an issued asset (Circle testnet USDC), whose admin is read from chain. */
  async 'sac-usdc'(t) {
    const sac = SACS.usdc;
    const admin = await readExpectedAdmin(t, sac, { issued: true });
    await openApp(t);
    await selectNetwork(t, sac.network);
    await addContract(t, sac, 'sidebar', { onAdded: checkSacSummary(t, { issued: true }) });
    await checkSacDashboard(t, sac, { issued: true });

    await goTo(t, 'Roles', '/roles');
    await t.step('read the role list and the admin role', async () => {
      const main = t.main();
      const cards = main.getByRole('button', { name: /\d+ members?/ });
      const count = await steadyCount(() => cards.count(), 'role cards');
      const card = (await cards.allInnerTexts()).map((c) => c.replace(/\s+/g, ' ').trim());
      if (count !== 1) throw new Error(`${count} role cards, expected 1: ${card.join(' | ')}`);
      if (!card[0].includes(SAC_TEXT.adminName) || !/\b1 member\b/.test(card[0]))
        throw new Error(
          `role card is "${card[0]}", expected "${SAC_TEXT.adminName}" with 1 member`
        );
      // Role details (the only role is selected): adapter description, admin as the only member.
      await main.getByText(SAC_TEXT.adminDescriptionStart, { exact: false }).first().waitFor();
      const shown = await until(
        async () => {
          const found = shownAddresses(await text(main), 10, 8);
          return found.length ? found : null;
        },
        DATA_TIMEOUT,
        'an address in the admin role details'
      );
      expectAdminShown(shown, admin, 10, 8, 'Roles');
      const buttons = (await main.getByRole('button').allInnerTexts()).map((b) => b.trim());
      const action = buttons.find((b) => /^\+?\s*Assign\b|^Revoke\b/.test(b));
      if (action) throw new Error(`role offers "${action}"`);
      return `one role "${card[0]}"; details show the adapter description and ${truncated(admin, 10, 8)}; no Assign or Revoke`;
    });
    await t.step('copy the admin address on Roles', async () => {
      const row = t
        .main()
        .getByText(truncated(admin, 10, 8), { exact: true })
        .first()
        .locator('xpath=ancestor::*[.//button[@aria-label="Copy address"]][1]');
      const copied = await copyAddress(t, row);
      if (copied !== admin) throw new Error(`copied ${copied}, chain admin is ${admin}`);
      return `clipboard ${copied} = admin read from chain`;
    });
    await t.shot('sac-usdc-roles', t.main());

    await goTo(t, 'Authorized Accounts', '/authorized-accounts');
    const table = t.page.getByLabel('Authorized accounts');
    await t.step('read the accounts table', async () => {
      const count = await steadyCount(() => dataRows(table).count(), 'account rows');
      if (count !== 1) throw new Error(`${count} account rows, expected 1`);
      const row = await text(dataRows(table).first());
      if (!row.includes(truncated(admin, 6, 4)) || !row.includes(SAC_TEXT.adminName))
        throw new Error(
          `row is "${row}", expected ${truncated(admin, 6, 4)} with "${SAC_TEXT.adminName}"`
        );
      if (await table.getByRole('button', { name: 'Edit Roles' }).count())
        throw new Error('the row offers "Edit Roles"');
      const copied = await copyAddress(t, dataRows(table).first());
      if (copied !== admin) throw new Error(`copied ${copied}, chain admin is ${admin}`);
      return `1 row: ${truncated(admin, 6, 4)} with "${SAC_TEXT.adminName}", no "Edit Roles"; clipboard = chain admin`;
    });
    await t.shot('sac-usdc-authorized-accounts', t.main());

    await checkHistoryNotAvailable(t, sac);

    await goTo(t, 'Dashboard', '/');
    await t.step('reload the page (IndexedDB persistence)', async () => {
      await t.page.reload();
      await t.nav('Dashboard').waitFor({ timeout: 60_000 });
      const main = t.main();
      await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      await main.getByText(sac.name).first().waitFor({ timeout: DATA_TIMEOUT });
      await until(
        async () => (await text(main)).includes(`Contract Type ${SAC_TEXT.contractType}`),
        DATA_TIMEOUT,
        `Contract Type "${SAC_TEXT.contractType}" after reload`
      );
      return `after reload "${sac.name}" is still selected, Contract Type "${SAC_TEXT.contractType}"`;
    });
    await t.shot('sac-usdc-dashboard-after-reload', t.main());
    await t.step('open the contract selector', async () => {
      const menu = await openContractMenu(t);
      await menu.getByText(sac.name).first().waitFor();
      await t.shot('sac-usdc-contract-selector', menu);
      await t.page.keyboard.press('Escape');
      return `menu lists "${sac.name}" plus "Add new contract"`;
    });
  },

  /** features/sac.md: the native XLM asset contract, which has no admin. */
  async 'sac-xlm'(t) {
    const sac = SACS.xlm;
    await readExpectedAdmin(t, sac, { issued: false });
    await openApp(t);
    await selectNetwork(t, sac.network);
    await addContract(t, sac, 'sidebar', { onAdded: checkSacSummary(t, { issued: false }) });
    await checkSacDashboard(t, sac, { issued: false });
    await checkNoAdminState(t, 'Roles', '/roles', 'sac-xlm-roles');
    await checkNoAdminState(
      t,
      'Authorized Accounts',
      '/authorized-accounts',
      'sac-xlm-authorized-accounts'
    );
    await checkHistoryNotAvailable(t, sac);
  },

  /**
   * features/stellar-oz.md: regression for an existing Stellar OpenZeppelin contract.
   * Read-only; asserts kinds of data, not member counts, which change on chain.
   */
  async 'stellar-oz'(t) {
    const oz = STELLAR_OZ;
    await openApp(t);
    await selectNetwork(t, oz.network);
    await addContract(t, oz, 'sidebar', {
      onAdded: async (dialog) =>
        t.step('read the capability summary on "Contract Added"', async () => {
          checkOzCapabilities(await text(dialog), '"Contract Added"');
          return `${oz.capabilities.map((c) => `"${c}"`).join(', ')}; no SAC text`;
        }),
    });

    await t.step('read Dashboard contract data', async () => {
      const main = t.main();
      await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      await main.getByText(oz.name).first().waitFor();
      let last;
      const stats = await until(
        async () => {
          last = await readDashboardStats(main);
          return last.roles > 0 && last.accounts > 0 ? last : null;
        },
        DATA_TIMEOUT,
        'Roles and Authorized Accounts above 0'
      ).catch((e) => {
        throw new Error(
          `${e.message}; last saw Roles ${last?.roles}, Authorized Accounts ${last?.accounts}`
        );
      });
      checkOzCapabilities(stats.body, 'Dashboard');
      return `capabilities as on "Contract Added"; stats Roles ${stats.roles}, Authorized Accounts ${stats.accounts}`;
    });
    await t.shot('stellar-oz-dashboard', t.main());

    await goTo(t, 'Roles', '/roles');
    await t.step('read the role list', async () => {
      const cards = t.main().getByRole('button', { name: /\d+ members?/ });
      await steadyCount(() => cards.count(), 'role cards');
      const names = (await cards.allInnerTexts()).map((c) => c.replace(/\s+/g, ' ').trim());
      const missing = oz.fixedRoles.filter((r) => !names.some((n) => n.startsWith(`${r} `)));
      if (missing.length)
        throw new Error(`no ${missing.join(' or ')} role card: ${names.join(' | ')}`);
      if (names.length <= oz.fixedRoles.length)
        throw new Error(`no enumerated role besides ${oz.fixedRoles.join(' and ')}`);
      return `${names.length} role cards: ${oz.fixedRoles.join(', ')} and ${names.length - oz.fixedRoles.length} enumerated roles`;
    });
    await t.shot('stellar-oz-roles', t.main());

    await goTo(t, 'Authorized Accounts', '/authorized-accounts');
    await t.step('read the accounts table', async () => {
      const table = t.page.getByLabel('Authorized accounts');
      const count = await steadyCount(() => dataRows(table).count(), 'account rows');
      return `${count} account rows`;
    });
    await t.shot('stellar-oz-authorized-accounts', t.main());

    await goTo(t, 'Role Changes', '/role-changes');
    await t.step('read the history table', async () => {
      const table = t.page.getByLabel('Role changes history');
      const notAvailable = t.main().getByRole('heading', { name: APP_TEXT.historyNotAvailable });
      const rows = await until(
        async () => ((await notAvailable.count()) ? 'not available' : dataRows(table).count()),
        DATA_TIMEOUT,
        'history rows (Stellar indexer)'
      );
      if (rows === 'not available')
        throw new Error(`"${APP_TEXT.historyNotAvailable}" shown for an OpenZeppelin contract`);
      return `${rows} history rows from the indexer`;
    });
    await t.shot('stellar-oz-role-changes', t.main());

    await goTo(t, 'Dashboard', '/');
    await t.step('reload the page (IndexedDB persistence)', async () => {
      await t.page.reload();
      await t.nav('Dashboard').waitFor({ timeout: 60_000 });
      const main = t.main();
      await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      await main.getByText(oz.name).first().waitFor({ timeout: DATA_TIMEOUT });
      await until(
        async () => {
          checkOzCapabilities(await text(main), 'Dashboard after reload');
          return true;
        },
        DATA_TIMEOUT,
        'the capabilities on the Dashboard after reload'
      );
      return `after reload "${oz.name}" is still selected with the same capabilities`;
    });
    await t.shot('stellar-oz-dashboard-after-reload', t.main());
  },
};

/**
 * Wait until a count is above zero and holds for 3 s (rows and cards arrive progressively), and
 * return it.
 */
async function steadyCount(count, what) {
  let last = -1;
  let steady = 0;
  return until(
    async () => {
      const c = await count();
      steady = c > 0 && c === last ? steady + 1 : 0;
      last = c;
      return steady >= 6 ? c : null;
    },
    DATA_TIMEOUT,
    `a steady number of ${what}`
  ).catch((e) => {
    throw new Error(`${e.message}; last count ${last}`);
  });
}

main().catch((e) => {
  // Anything that escapes main (Playwright missing, browser launch, tracing) is an environment
  // problem, not an app result.
  blocked(`harness error: ${String(e?.message || e).split('\n')[0]}`);
});
