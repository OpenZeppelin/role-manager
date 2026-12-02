#!/usr/bin/env node
// drive.mjs: Playwright journeys for Role Manager. Normally called through `verify.sh drive`.
//   node drive.mjs --url http://127.0.0.1:5190 --out <dir> --journey <name> [--mode dev|docker]
//                  [--contract ac|ownable|ownable2step|combined] [--headed]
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
const DATA_TIMEOUT = 60_000; // RPC + indexer data usually lands in ~15 s

fs.mkdirSync(OUT, { recursive: true });
const journal = [];
const problems = [];
let shotNo = 0;

function log(line) {
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'journal.md'), line + '\n');
}

// Hosts the app talks to for Sepolia data: RPC, access-control indexer, ABI sources.
const DATA_HOSTS = [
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
];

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
  const egress = process.env.VERIFY_BROWSER_EGRESS || 'auto';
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
      'browser could not reach the Sepolia data hosts directly or through the relay: machine network, not the app'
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
    status = 'fail';
    error = String(e?.message || e)
      .split('\n')
      .slice(0, 6)
      .join('\n');
    log(`\n**FAIL**: ${error}`);
    await t.captureFailure();
  }
  await context.tracing.stop({ path: path.join(OUT, 'trace.zip') }).catch(() => {});
  await browser.close().catch(() => {});
  writeResult(status, error, egress);
  relay?.server.close();
  log(`\nresult: ${status.toUpperCase()} (${OUT})`);
  console.log(`${JOURNEY}: ${status.toUpperCase()}`);
  process.exit(status === 'pass' ? 0 : 1);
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
 * Choose "Sepolia testnet" in the sidebar network selector, as a user would, so every journey starts
 * from the same network. It starts on "Sepolia" in dev (mainnet disabled by app.config.json) and on
 * "Ethereum mainnet" in Docker (the Dockerfile env enables mainnet); with mainnet selected a Sepolia
 * contract added from the Dashboard empty state is saved but not selected.
 */
async function selectSepolia(t) {
  const { page } = t;
  const selector = page.getByRole('combobox').first();
  const current = async () => (await selector.innerText()).replace(/\s+/g, ' ').trim();
  await t.step('choose sidebar network "Sepolia testnet"', async () => {
    const before = await current();
    if (!/^Sepolia\b/.test(before)) {
      await selector.click();
      await page.getByRole('menuitem', { name: 'Sepolia testnet', exact: true }).click();
    }
    // Require it to stay on Sepolia for two consecutive checks (guards against a late auto-switch).
    let stable = 0;
    await until(
      async () => {
        stable = /^Sepolia\b/.test(await current()) ? stable + 1 : 0;
        return stable >= 2;
      },
      20_000,
      'the sidebar network to settle on Sepolia'
    );
    return /^Sepolia\b/.test(before) ? 'already "Sepolia"' : `was "${before}", now "Sepolia"`;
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
 * Add a contract the way a user does: Add Contract dialog -> Ethereum (EVM) -> Sepolia testnet ->
 * name + address -> Add. Two entry points behave differently on success:
 *   via 'sidebar'     "Select Contract" -> "Add new contract": dialog shows "Contract Added" -> Done.
 *   via 'empty-state' Dashboard "Add Contract" (only with no contract selected): the new contract is
 *                     auto-selected, the empty state unmounts with its dialog, and only the
 *                     "Contract added successfully" toast confirms it.
 * Either way the contract ends up selected in the sidebar.
 */
async function addContract(t, mock, via = 'sidebar') {
  const { page } = t;
  const dialog = page.getByRole('dialog');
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
  await t.step('choose Blockchain "Ethereum (EVM)"', async () => {
    const blockchain = dialog.getByRole('combobox', { name: 'Blockchain' });
    if ((await text(blockchain)).includes('Ethereum'))
      return 'already "Ethereum (EVM)" (from the selected network)';
    for (let attempt = 1; attempt <= 3; attempt++) {
      await blockchain.click();
      const ok = await page
        .getByRole('menuitem', { name: 'Ethereum (EVM)' })
        .click({ timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (ok && (await dialog.isVisible()) && (await text(blockchain)).includes('Ethereum')) {
        return `Blockchain shows "Ethereum (EVM)"${attempt > 1 ? ` (attempt ${attempt})` : ''}`;
      }
      await page.keyboard.press('Escape').catch(() => {});
      if (!(await dialog.isVisible()))
        throw new Error('Add Contract dialog closed while picking the ecosystem');
    }
    throw new Error('could not select Ethereum (EVM) in 3 attempts');
  });
  await t.step('choose Network "Sepolia testnet"', async () => {
    const network = dialog.getByRole('combobox').nth(1);
    if (!(await text(network)).includes('Sepolia testnet')) {
      await network.click();
      await page.getByRole('menuitem', { name: 'Sepolia testnet', exact: true }).click();
    }
    await dialog
      .getByRole('textbox', { name: /^Contract Address/ })
      .waitFor({ timeout: DATA_TIMEOUT });
    return 'Network "Sepolia testnet"; Contract Name / Contract Address / Contract ABI fields shown';
  });
  await t.step(`enter name "${mock.name}" and address ${mock.address}`, async () => {
    await dialog.getByRole('textbox', { name: /^Contract Name/ }).fill(mock.name);
    await dialog.getByRole('textbox', { name: /^Contract Address/ }).fill(mock.address);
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
    if (outcome === 'closed-with-toast') {
      if (via !== 'empty-state') throw new Error('dialog closed without its success step');
      return 'dialog closed (empty state replaced by the new contract); toast "Contract added successfully"';
    }
    throw new Error(`dialog ended at "${outcome}": ${await text(dialog)}`);
  });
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
  const trigger = t.page
    .getByRole('button', { name: /Select Contract|0x[0-9a-fA-F]{4}\.\.\./ })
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
    await selectSepolia(t);
    await t.step('read empty Dashboard', async () => {
      await t.main().getByRole('heading', { name: 'No Contract Selected' }).waitFor();
      return '"No Contract Selected" (fresh profile)';
    });
    await addContract(t, mock, 'empty-state');
    await t.step('read Dashboard contract data', async () => {
      const main = t.main();
      await main.getByText('Contract Information').waitFor({ timeout: DATA_TIMEOUT });
      await main.getByText(mock.name).first().waitFor();
      const stats = await until(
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
    await selectSepolia(t);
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
    await selectSepolia(t);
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
    await selectSepolia(t);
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
};

main().catch((e) => {
  // Anything that escapes main (Playwright missing, browser launch, tracing) is an environment
  // problem, not an app result.
  blocked(`harness error: ${String(e?.message || e).split('\n')[0]}`);
});
