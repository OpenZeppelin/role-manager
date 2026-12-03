// drive.test.mjs: offline unit tests for the pure parts of drive.mjs (SAC journeys, SF-4).
//   node --test .claude/skills/verify-role-manager/scripts/drive.test.mjs
// No dependencies, no network, no browser. drive.mjs is a script that runs main() on import, so
// the loader below copies it to a temp file without its final `main().catch(...)` call, adds an
// export list, and imports that copy. drive.mjs itself is unchanged. If the loader cannot find the
// entry point, the first test says so; update ENTRY below when drive.mjs's last statement changes.
// Test names carry the SF-4 property they verify (P1..P9, see artifacts 05-tests.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DRIVE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'drive.mjs');
const ENTRY = '\nmain().catch(';
const EXPORTS = [
  'APP_TEXT',
  'BlockedError',
  'DATA_HOSTS',
  'JOURNEY_NETWORK',
  'NETWORKS',
  'OZ_INTERFACE_BADGES',
  'SAC_TEXT',
  'STRKEY_VERSION',
  'checkOzCapabilities',
  'checkSacDashboard',
  'checkSacSummary',
  'crc16xmodem',
  'egressTried',
  'expectAdminShown',
  'readExpectedAdmin',
  'readSacAdmin',
  'readScAddress',
  'readScVal',
  'shownAddresses',
  'strkeyDecode',
  'strkeyEncode',
  'truncated',
  'xdrReader',
];

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** Import drive.mjs without running main(), as if launched for `journey`. */
async function loadDrive(journey) {
  const src = fs.readFileSync(DRIVE, 'utf8');
  const at = src.lastIndexOf(ENTRY);
  if (at < 0) throw new Error(`drive.mjs entry point "${ENTRY.trim()}" not found: update ENTRY`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-test-'));
  tempDirs.push(dir);
  const file = path.join(dir, `drive-${journey}.mjs`);
  fs.writeFileSync(file, `${src.slice(0, at)}\nexport { ${EXPORTS.join(', ')} };\n`);
  const argv = process.argv;
  process.argv = [argv[0], file, '--url', 'http://127.0.0.1:9', '--out', dir, '--journey', journey];
  try {
    return await import(pathToFileURL(file).href);
  } finally {
    process.argv = argv;
  }
}

const d = await loadDrive('sac-usdc');

// Addresses on Stellar Testnet (spec Test Plan). USDC_ADMIN is the admin stored on chain at
// ledger 6061630 (2026-12-03), the same one the dev-mode runs read.
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const USDC_ADMIN = 'CCELIKMY7RQ3BQERWSOQHLIVYC5E3UHLTLDYIO2NVS5XGFEXYER5UWSB';
// USDC's issuer account (it appears in the asset name on chain).
const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

// getLedgerEntries `xdr` for each SAC's instance entry, Soroban testnet, ledger 6061630. Real
// storage: METADATA map, Admin (USDC only), AssetInfo.
const USDC_INSTANCE_XDR =
  'AAAABgAAAAAAAAABUEXNXsBymnaP1a0CUFhS308Cjc6DDlrFIgm6SEg7LwEAAAAUAAAAAQAAABMAAAABAAAAAQAAAAMAAAAPAAAACE1FVEFEQVRBAAAAEQAAAAEAAAADAAAADwAAAAdkZWNpbWFsAAAAAAMAAAAHAAAADwAAAARuYW1lAAAADgAAAD1VU0RDOkdCQkQ0N0lGNkxXSzdQN01ERVZTQ1dSN0RQVVdWM05ZM0RUUUVWRkw0TkFUNEFRSDNaTExGTEE1AAAAAAAADwAAAAZzeW1ib2wAAAAAAA4AAAAEVVNEQwAAABAAAAABAAAAAQAAAA8AAAAFQWRtaW4AAAAAAAASAAAAAYi0KZj8YbDAkbSdA60VwLpN0Ouax4Q7Tay7cxSXwSPaAAAAEAAAAAEAAAABAAAADwAAAAlBc3NldEluZm8AAAAAAAAQAAAAAQAAAAIAAAAPAAAACUFscGhhTnVtNAAAAAAAABEAAAABAAAAAgAAAA8AAAAKYXNzZXRfY29kZQAAAAAADgAAAARVU0RDAAAADwAAAAZpc3N1ZXIAAAAAAA0AAAAgQj59BfLsr7/sGSshWj8b6WrtuNjnAlSr40E+AgfeVrI=';
const XLM_INSTANCE_XDR =
  'AAAABgAAAAAAAAAB15KLcsJwPM/q9+uf9O9NUEpVqLl5/JtFDqLIQrTRzmEAAAAUAAAAAQAAABMAAAABAAAAAQAAAAIAAAAPAAAACE1FVEFEQVRBAAAAEQAAAAEAAAADAAAADwAAAAdkZWNpbWFsAAAAAAMAAAAHAAAADwAAAARuYW1lAAAADgAAAAZuYXRpdmUAAAAAAA8AAAAGc3ltYm9sAAAAAAAOAAAABm5hdGl2ZQAAAAAAEAAAAAEAAAABAAAADwAAAAlBc3NldEluZm8AAAAAAAAQAAAAAQAAAAEAAAAPAAAABk5hdGl2ZQAA';

// ---------- XDR builders for synthetic entries ----------

const u32 = (v) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
};
const varBytes = (buf) =>
  Buffer.concat([u32(buf.length), buf, Buffer.alloc((4 - (buf.length % 4)) % 4)]);
const scSymbol = (s) => Buffer.concat([u32(15), varBytes(Buffer.from(s, 'utf8'))]);
const scString = (s) => Buffer.concat([u32(14), varBytes(Buffer.from(s, 'utf8'))]);
const scU32 = (v) => Buffer.concat([u32(3), u32(v)]);
const scI128 = () => Buffer.concat([u32(10), Buffer.alloc(16)]);
const scVec = (items) => Buffer.concat([u32(16), u32(1), u32(items.length), ...items]);
const scMap = (pairs) => Buffer.concat([u32(17), u32(1), u32(pairs.length), ...pairs.flat()]);
const scAddressBytes = (strkey) =>
  strkey.startsWith('G')
    ? Buffer.concat([u32(0), u32(0), Buffer.from(d.strkeyDecode(strkey, d.STRKEY_VERSION.account))])
    : Buffer.concat([u32(1), Buffer.from(d.strkeyDecode(strkey, d.STRKEY_VERSION.contract))]);
const scAddress = (strkey) => Buffer.concat([u32(18), scAddressBytes(strkey)]);
const ADMIN_KEY = scVec([scSymbol('Admin')]);

/** LedgerEntryData::ContractData for `contract`'s instance, with the given executable and storage. */
function instanceEntry(contract, { executable = 1, storage = [] } = {}) {
  const exe = executable === 0 ? Buffer.concat([u32(0), Buffer.alloc(32, 7)]) : u32(executable);
  return Buffer.concat([
    u32(6), // CONTRACT_DATA
    u32(0), // ext
    scAddressBytes(contract),
    u32(20), // key: SCV_LEDGER_KEY_CONTRACT_INSTANCE
    u32(1), // persistent
    u32(19), // val: SCV_CONTRACT_INSTANCE
    exe,
    u32(1),
    u32(storage.length),
    ...storage.flat(),
  ]).toString('base64');
}

// ---------- fetch stub for readSacAdmin ----------

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
/** Answer every fetch with `body` (JSON) and record the requests. */
function stubRpc(body) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (body instanceof Error) throw body;
    return { json: async () => body };
  };
  return calls;
}
const entries = (...xdrs) => ({
  jsonrpc: '2.0',
  id: 1,
  result: { entries: xdrs.map((xdr) => ({ xdr })) },
});

// ---------- P8: strkey and XDR codec ----------

describe('P8 strkey and XDR codec (the chain read P1 depends on)', () => {
  test('P8 loader: drive.mjs imports without running its entry point', () => {
    for (const name of EXPORTS) assert.ok(name in d, `drive.mjs no longer defines ${name}`);
  });

  test('P8 crc16xmodem matches the published check value', () => {
    assert.equal(d.crc16xmodem(Buffer.from('123456789')), 0x31c3);
    assert.equal(d.crc16xmodem(new Uint8Array()), 0);
  });

  test('P8 strkey round-trips the SAC ids, the USDC admin and an account', () => {
    const { account, contract } = d.STRKEY_VERSION;
    for (const id of [USDC, XLM, USDC_ADMIN])
      assert.equal(d.strkeyEncode(contract, d.strkeyDecode(id, contract)), id);
    assert.equal(d.strkeyEncode(account, d.strkeyDecode(USDC_ISSUER, account)), USDC_ISSUER);
    assert.equal(d.strkeyDecode(USDC, contract).length, 32);
  });

  test('P8 strkey boundary: all-zero and all-0xff keys encode to 56 chars and decode back', () => {
    const { contract } = d.STRKEY_VERSION;
    for (const fill of [0, 0xff]) {
      const key = new Uint8Array(32).fill(fill);
      const s = d.strkeyEncode(contract, key);
      assert.equal(s.length, 56);
      assert.match(s, /^C/);
      assert.deepEqual([...d.strkeyDecode(s, contract)], [...key]);
    }
  });

  test('P8 strkeyDecode rejects a wrong kind, a bad checksum, a bad character and a bad length', () => {
    const { account, contract } = d.STRKEY_VERSION;
    assert.throws(() => d.strkeyDecode(USDC, account), /not a valid strkey of the expected kind/);
    assert.throws(() => d.strkeyDecode(USDC_ISSUER, contract), /expected kind/);
    const flipped = USDC.slice(0, -1) + (USDC.endsWith('A') ? 'B' : 'A');
    assert.throws(() => d.strkeyDecode(flipped, contract), /expected kind/);
    assert.throws(() => d.strkeyDecode(USDC.toLowerCase(), contract), /not a strkey/);
    assert.throws(
      () => d.strkeyDecode(`${USDC.slice(0, 20)}1${USDC.slice(21)}`, contract),
      /not a strkey/
    );
    assert.throws(() => d.strkeyDecode(USDC.slice(0, -2), contract), /expected kind/);
    assert.throws(() => d.strkeyDecode(`${USDC}AAAA`, contract), /expected kind/);
  });

  test('P8 readScVal reads symbols with XDR padding and walks past every scalar arm', () => {
    const buf = Buffer.concat([
      scSymbol('Admin'), // 5 bytes + 3 padding
      scSymbol('MEDATADA'), // 8 bytes, no padding
      scU32(7),
      scI128(),
      scString('USDC:issuer'),
      Buffer.concat([u32(0), u32(1)]), // bool true
      u32(1), // void
      Buffer.concat([u32(5), Buffer.alloc(8)]), // u64
      Buffer.concat([u32(12), Buffer.alloc(32)]), // i256
      scSymbol('end'),
    ]);
    const x = d.xdrReader(buf);
    assert.deepEqual(d.readScVal(x), { type: 'symbol', value: 'Admin' });
    assert.deepEqual(d.readScVal(x), { type: 'symbol', value: 'MEDATADA' });
    assert.equal(d.readScVal(x).type, 'scalar');
    assert.equal(d.readScVal(x).type, 'scalar');
    assert.equal(d.readScVal(x).type, 'opaque');
    assert.deepEqual(d.readScVal(x), { type: 'bool', value: true });
    assert.deepEqual(d.readScVal(x), { type: 'void' });
    assert.equal(d.readScVal(x).type, 'scalar');
    assert.equal(d.readScVal(x).type, 'scalar');
    assert.deepEqual(d.readScVal(x), { type: 'symbol', value: 'end' });
  });

  test('P8 readScVal reads nested vec, map and both address kinds; empty vec and map are null', () => {
    const x = d.xdrReader(
      Buffer.concat([
        scMap([[ADMIN_KEY, scAddress(USDC_ADMIN)]]),
        scAddress(USDC_ISSUER),
        Buffer.concat([u32(16), u32(0)]),
        Buffer.concat([u32(17), u32(0)]),
      ])
    );
    const map = d.readScVal(x);
    assert.equal(map.type, 'map');
    assert.deepEqual(map.value[0][0], { type: 'vec', value: [{ type: 'symbol', value: 'Admin' }] });
    assert.deepEqual(map.value[0][1], { type: 'address', value: USDC_ADMIN });
    assert.deepEqual(d.readScVal(x), { type: 'address', value: USDC_ISSUER });
    assert.deepEqual(d.readScVal(x), { type: 'vec', value: null });
    assert.deepEqual(d.readScVal(x), { type: 'map', value: null });
  });

  test('P8 readScVal and readScAddress reject arms they cannot read', () => {
    assert.throws(() => d.readScVal(d.xdrReader(u32(99))), /unsupported SCVal type 99/);
    assert.throws(() => d.readScAddress(d.xdrReader(u32(2))), /unsupported SCAddress type 2/);
    assert.throws(
      () => d.readScAddress(d.xdrReader(Buffer.concat([u32(0), u32(1)]))),
      /unknown public key type/
    );
  });
});

// ---------- P1 / P3 / P5: readSacAdmin ----------

describe('P1 P3 P5 readSacAdmin (the expected admin, read from chain)', () => {
  test('P1 USDC: returns the stored admin from the real instance entry, after one getLedgerEntries', async () => {
    const calls = stubRpc(entries(USDC_INSTANCE_XDR));
    assert.equal(await d.readSacAdmin(USDC), USDC_ADMIN);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, d.NETWORKS.stellarTestnet.hosts[0].url);
    assert.equal(calls[0].body.method, 'getLedgerEntries');
    // The request key is the contract's persistent instance key.
    const key = Buffer.from(calls[0].body.params.keys[0], 'base64');
    assert.equal(key.length, 48);
    assert.deepEqual([key.readUInt32BE(0), key.readUInt32BE(4)], [6, 1]);
    assert.deepEqual(
      [...key.subarray(8, 40)],
      [...d.strkeyDecode(USDC, d.STRKEY_VERSION.contract)]
    );
    assert.deepEqual([key.readUInt32BE(40), key.readUInt32BE(44)], [20, 1]);
  });

  test('P3 native XLM: the real instance entry stores no admin, so the result is null', async () => {
    stubRpc(entries(XLM_INSTANCE_XDR));
    assert.equal(await d.readSacAdmin(XLM), null);
  });

  test('P1 an account admin (issuer, never changed) comes back as its G… address', async () => {
    stubRpc(entries(instanceEntry(USDC, { storage: [[ADMIN_KEY, scAddress(USDC_ISSUER)]] })));
    assert.equal(await d.readSacAdmin(USDC), USDC_ISSUER);
  });

  test('P1 boundary: the admin is found by its key, not by position, among other storage', async () => {
    const storage = [
      [scSymbol('METADATA'), scMap([[scSymbol('decimal'), scU32(7)]])],
      [scVec([scSymbol('Allowance')]), scI128()], // a one-element vec that is not Admin
      [scVec([scSymbol('Admin'), scSymbol('x')]), scAddress(USDC_ISSUER)], // two elements: not Admin
      [ADMIN_KEY, scAddress(USDC_ADMIN)],
    ];
    stubRpc(entries(instanceEntry(USDC, { storage })));
    assert.equal(await d.readSacAdmin(USDC), USDC_ADMIN);
  });

  test('P5 a contract that is not a SAC on chain (Wasm executable) fails as data, not BLOCKED', async () => {
    stubRpc(
      entries(instanceEntry(USDC, { executable: 0, storage: [[ADMIN_KEY, scAddress(USDC_ADMIN)]] }))
    );
    await assert.rejects(d.readSacAdmin(USDC), (e) => {
      assert.ok(!(e instanceof d.BlockedError), 'must not be BLOCKED');
      assert.match(e.message, /is not a Stellar Asset Contract on chain/);
      return true;
    });
  });

  test('P5 no instance on chain fails as data, not BLOCKED', async () => {
    stubRpc(entries());
    await assert.rejects(d.readSacAdmin(USDC), (e) => {
      assert.ok(!(e instanceof d.BlockedError));
      assert.match(e.message, /no contract instance on chain/);
      return true;
    });
  });

  test('P5 a stored admin that is not an address fails as data', async () => {
    stubRpc(entries(instanceEntry(USDC, { storage: [[ADMIN_KEY, scSymbol('nobody')]] })));
    await assert.rejects(d.readSacAdmin(USDC), /the stored admin is not an address/);
  });

  test('P5 an entry that is not contract data fails as data', async () => {
    stubRpc(entries(Buffer.concat([u32(0), Buffer.alloc(40)]).toString('base64')));
    await assert.rejects(d.readSacAdmin(USDC), /ledger entry is not contract data/);
  });

  test('P5 an unreachable RPC is BLOCKED (BlockedError), naming the host', async () => {
    stubRpc(new TypeError('fetch failed'));
    await assert.rejects(d.readSacAdmin(USDC), (e) => {
      assert.ok(e instanceof d.BlockedError, `expected BlockedError, got ${e.name}`);
      assert.equal(e.name, 'BlockedError');
      assert.match(
        e.message,
        /driver could not read CBIELT.* from https:\/\/soroban-testnet\.stellar\.org\/: fetch failed/
      );
      return true;
    });
  });

  test('P5 a timed-out RPC is BLOCKED', async () => {
    stubRpc(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    await assert.rejects(d.readSacAdmin(USDC), d.BlockedError);
  });

  test('P5 an RPC that answers with a JSON-RPC error is BLOCKED', async () => {
    stubRpc({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'method not found' } });
    await assert.rejects(d.readSacAdmin(USDC), (e) => {
      assert.ok(e instanceof d.BlockedError);
      assert.match(e.message, /getLedgerEntries failed: .*method not found/);
      return true;
    });
  });

  test('P5 an RPC that answers with something other than JSON is BLOCKED', async () => {
    globalThis.fetch = async () => ({
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });
    await assert.rejects(d.readSacAdmin(USDC), d.BlockedError);
  });

  test('P5 an invalid contract id is a driver bug (plain Error), raised before any request', async () => {
    const calls = stubRpc(entries(USDC_INSTANCE_XDR));
    await assert.rejects(d.readSacAdmin(USDC_ISSUER), (e) => {
      assert.ok(!(e instanceof d.BlockedError));
      return true;
    });
    assert.equal(calls.length, 0);
  });
});

// ---------- P3: readExpectedAdmin (issued vs native) ----------

describe('P3 readExpectedAdmin (the journey expects an admin for USDC, none for XLM)', () => {
  const sac = (address) => ({ address });

  test('P3 happy: issued USDC returns its admin; native XLM returns null; both journal the read', async () => {
    stubRpc(entries(USDC_INSTANCE_XDR));
    const kit = fakeKit();
    assert.equal(await d.readExpectedAdmin(kit, sac(USDC), { issued: true }), USDC_ADMIN);
    assert.match(kit.steps[0].observed, new RegExp(`admin ${USDC_ADMIN}`));
    stubRpc(entries(XLM_INSTANCE_XDR));
    const kit2 = fakeKit();
    assert.equal(await d.readExpectedAdmin(kit2, sac(XLM), { issued: false }), null);
    assert.match(kit2.steps[0].observed, /no admin stored/);
  });

  test('P3 failure: an issued journey on a contract with no admin fails', async () => {
    stubRpc(entries(XLM_INSTANCE_XDR));
    await assert.rejects(
      d.readExpectedAdmin(fakeKit(), sac(XLM), { issued: true }),
      /stores no admin; expected an issued asset/
    );
  });

  test('P3 failure: the native journey on a contract that stores an admin fails, naming it', async () => {
    stubRpc(entries(USDC_INSTANCE_XDR));
    await assert.rejects(
      d.readExpectedAdmin(fakeKit(), sac(USDC), { issued: false }),
      new RegExp(`stores admin ${USDC_ADMIN}; expected none`)
    );
  });
});

// ---------- P2: the capability summary and Dashboard checks ----------

/** A journey kit that runs each step and records it; shots are no-ops. */
function fakeKit(main) {
  const steps = [];
  return {
    steps,
    async step(action, fn) {
      const observed = await fn();
      steps.push({ action, observed });
      return observed;
    },
    async shot() {},
    main: () => main,
  };
}
const fakeLocator = (body) => ({
  innerText: async () => body,
  getByText: () => ({ waitFor: async () => {}, first: () => ({ waitFor: async () => {} }) }),
});

const ISSUED_SUMMARY =
  'Contract Added Verify USDC SAC Stellar Asset Contract Detected features One-Step Admin Transfer Done';
const NATIVE_SUMMARY =
  'Contract Added Verify XLM SAC Stellar Asset Contract The native asset has no admin, so nothing can be managed. Done';

describe('P2 checkSacSummary ("Contract Added" capability summary)', () => {
  const run = (issued, body) => d.checkSacSummary(fakeKit(), { issued })(fakeLocator(body));

  test('P2 happy: issued asset with type label and one-step badge; native with the note', async () => {
    await run(true, ISSUED_SUMMARY);
    await run(false, NATIVE_SUMMARY);
  });

  test('P2 boundary: whitespace and line breaks in the dialog text are normalised', async () => {
    await run(true, ISSUED_SUMMARY.replace(/ /g, '\n  '));
  });

  test('P2 failure: no type label', async () => {
    await assert.rejects(
      run(true, ISSUED_SUMMARY.replace('Stellar Asset Contract', 'Contract')),
      /no "Stellar Asset Contract" label/
    );
  });

  test('P2 failure: issued asset without the one-step badge', async () => {
    await assert.rejects(
      run(true, ISSUED_SUMMARY.replace('One-Step Admin Transfer', '')),
      /"One-Step Admin Transfer" badge missing/
    );
  });

  test('P2 failure: native asset showing the one-step badge', async () => {
    await assert.rejects(run(false, `${NATIVE_SUMMARY} One-Step Admin Transfer`), /badge shown/);
  });

  test('P2 failure: native asset without the no-admin note; issued asset with it', async () => {
    await assert.rejects(
      run(false, NATIVE_SUMMARY.replace('The native asset has no admin', '')),
      /native no-admin note missing/
    );
    await assert.rejects(
      run(true, `${ISSUED_SUMMARY} The native asset has no admin`),
      /native no-admin note shown/
    );
  });

  test('P2 failure (SC-003): any OpenZeppelin interface badge fails, plain words do not', async () => {
    for (const badge of [
      'AccessControl',
      'Ownable',
      'Two-Step Ownership',
      'Two-Step Admin',
      'Enumerable Roles',
    ])
      await assert.rejects(
        run(true, `${ISSUED_SUMMARY} ${badge}`),
        new RegExp(`OpenZeppelin interface badge "${badge}"`)
      );
    // Word boundaries: "Ownables" or "AccessControlled" are not the badges.
    assert.equal(d.OZ_INTERFACE_BADGES.test('Ownables AccessControlled'), false);
  });
});

const dashboard = (type, roles, accounts, extra = '') =>
  `Contract Information Verify USDC SAC Contract Type ${type} ${extra} Roles ${roles} Configured roles Authorized Accounts ${accounts} With active roles`;
const USDC_SAC = { key: 'usdc', name: 'Verify USDC SAC' };

describe('P2 checkSacDashboard (type label and counts)', () => {
  const run = (issued, body) =>
    d.checkSacDashboard(fakeKit(fakeLocator(body)), USDC_SAC, { issued });

  test('P2 happy: issued 1 / 1 with the badge; native 0 / 0 without it', async () => {
    await run(true, dashboard('Stellar Asset Contract', 1, 1, 'One-Step Admin Transfer'));
    await run(false, dashboard('Stellar Asset Contract', 0, 0));
  });

  test('P2 failure: wrong counts (boundary 0 vs 1 and 2)', async () => {
    await assert.rejects(
      run(true, dashboard('Stellar Asset Contract', 0, 0, 'One-Step Admin Transfer')),
      /stats Roles 0, Authorized Accounts 0; expected 1 and 1/
    );
    await assert.rejects(
      run(true, dashboard('Stellar Asset Contract', 1, 2, 'One-Step Admin Transfer')),
      /expected 1 and 1/
    );
    await assert.rejects(run(false, dashboard('Stellar Asset Contract', 1, 1)), /expected 0 and 0/);
  });

  test('P2 failure: Contract Type is not the adapter label', async () => {
    await assert.rejects(
      run(true, dashboard('Ownable', 1, 1, 'One-Step Admin Transfer')),
      /Contract Type is not "Stellar Asset Contract"/
    );
  });

  test('P2 failure: badge missing for issued, shown for native', async () => {
    await assert.rejects(
      run(true, dashboard('Stellar Asset Contract', 1, 1)),
      /missing on the Dashboard/
    );
    await assert.rejects(
      run(false, dashboard('Stellar Asset Contract', 0, 0, 'One-Step Admin Transfer')),
      /shown on the Dashboard/
    );
  });
});

describe('P1 truncated (how the pages show the admin)', () => {
  test('P1 Roles 10…8 and Authorized Accounts 6…4 forms', () => {
    assert.equal(d.truncated(USDC_ADMIN, 10, 8), 'CCELIKMY7R...YER5UWSB');
    assert.equal(d.truncated(USDC_ADMIN, 6, 4), 'CCELIK...UWSB');
  });
});

describe('P1 shownAddresses / expectAdminShown (the admin on Roles)', () => {
  // Roles page text around the admin role details, as text() reads it.
  const rolesText = (shown) =>
    `Roles Asset Admin 1 member The asset admin can mint … Assigned Accounts (1) ${shown} Security Notice`;

  test('P1 happy: finds the 10…8 form of G… and C… addresses, in page order', () => {
    assert.deepEqual(d.shownAddresses(rolesText('CCELIKMY7R...YER5UWSB'), 10, 8), [
      'CCELIKMY7R...YER5UWSB',
    ]);
    assert.deepEqual(d.shownAddresses('GCUFKDEXIV...67A7UJ7A then CCELIKMY7R...YER5UWSB', 10, 8), [
      'GCUFKDEXIV...67A7UJ7A',
      'CCELIKMY7R...YER5UWSB',
    ]);
    assert.doesNotThrow(() =>
      d.expectAdminShown(['CCELIKMY7R...YER5UWSB'], USDC_ADMIN, 10, 8, 'Roles')
    );
  });

  test('P1 boundary: other truncation lengths, full addresses and hashes are not matched', () => {
    assert.deepEqual(d.shownAddresses('CCELIK...UWSB', 10, 8), []);
    assert.deepEqual(d.shownAddresses('CCELIKMY...YER5UWSB', 10, 8), []);
    assert.deepEqual(d.shownAddresses(USDC_ADMIN, 10, 8), []);
    assert.deepEqual(d.shownAddresses('0938a7...e69e', 10, 8), []);
    assert.deepEqual(d.shownAddresses('XCELIKMY7R...YER5UWSB', 10, 8), []);
  });

  test('P1 failure: a different admin fails naming what the page shows and the chain admin', () => {
    assert.throws(
      () => d.expectAdminShown(['CDLZFC3SYJ...2HHGCYSC'], USDC_ADMIN, 10, 8, 'Roles'),
      new RegExp(
        `admin on Roles is CDLZFC3SYJ\\.\\.\\.2HHGCYSC; expected the chain admin ${USDC_ADMIN} \\(shown as CCELIKMY7R\\.\\.\\.YER5UWSB\\)`
      )
    );
  });

  test('P1 failure: no address on the page says so', () => {
    assert.throws(
      () => d.expectAdminShown([], USDC_ADMIN, 10, 8, 'Roles'),
      /admin on Roles is not shown; expected the chain admin/
    );
  });
});

// ---------- P9: Stellar OpenZeppelin regression (stellar-oz) ----------

describe('P9 checkOzCapabilities (the OpenZeppelin contract looks as before)', () => {
  // Text from run rm-20261203-203813-61761 (stellar-205415/15 and 16).
  const ADDED =
    'Contract Added Contract added successfully! OZ AccessControl Contract Address CAY5WHNBXM...Y33OCCKC Access Control Features AccessControl Ownable Two-Step Ownership Two-Step Admin Enumerable Roles History OpenZeppelin two-step Ownable interface detected (with accept_ownership) Done';
  const DASHBOARD =
    'Contract Information Contract OZ AccessControl CAY5WH...CCKC Contract Type AccessControl Ownable Contract Features Two-Step Ownership Two-Step Admin Enumerable Roles History Network / Chain stellar Stellar Testnet Roles 7 Configured in system Authorized Accounts 6 With active permissions';

  test('P9 happy: the "Contract Added" summary and the Dashboard pass', () => {
    assert.doesNotThrow(() => d.checkOzCapabilities(ADDED, '"Contract Added"'));
    assert.doesNotThrow(() => d.checkOzCapabilities(DASHBOARD, 'Dashboard'));
  });

  test('P9 failure: each missing capability is named', () => {
    for (const c of d.STELLAR_OZ.capabilities) {
      const without = DASHBOARD.replaceAll(c, '');
      assert.throws(
        () => d.checkOzCapabilities(without, 'Dashboard'),
        (e) => e.message.startsWith('Dashboard lacks') && e.message.includes(`"${c}"`),
        c
      );
    }
  });

  test('P9 boundary: a capability inside a longer word does not count', () => {
    assert.throws(
      () => d.checkOzCapabilities(DASHBOARD.replace('Ownable Contract', 'Ownables Contract'), 'x'),
      /lacks "Ownable"/
    );
  });

  test('P9 failure: SAC text on an OpenZeppelin contract fails', () => {
    assert.throws(
      () => d.checkOzCapabilities(`${DASHBOARD} Stellar Asset Contract`, 'Dashboard'),
      /Dashboard shows the SAC text "Stellar Asset Contract"/
    );
    assert.throws(
      () => d.checkOzCapabilities(`${ADDED} One-Step Admin Transfer`, '"Contract Added"'),
      /SAC text "One-Step Admin Transfer"/
    );
  });

  test("P9 the fixture is the adapters' indexer-integration contract on Stellar Testnet", () => {
    assert.equal(d.STELLAR_OZ.address, 'CAY5WHNBXMBFAFGCGYWZUXLPCSGXNUWQUYATPHDVRDKN2OKKY33OCCKC');
    assert.equal(d.STELLAR_OZ.network, d.NETWORKS.stellarTestnet);
    assert.deepEqual(d.STELLAR_OZ.fixedRoles, ['Owner', 'Contract Admin']);
  });
});

// ---------- P5: the BLOCKED message names the egress actually tried ----------

describe('P5 egressTried (BLOCKED message)', () => {
  test('P5 direct does not mention the relay as tried; relay and auto say what ran', () => {
    assert.match(
      d.egressTried('direct'),
      /^directly \(VERIFY_BROWSER_EGRESS=direct: relay not tried\)$/
    );
    assert.equal(d.egressTried('relay'), 'through the relay (VERIFY_BROWSER_EGRESS=relay)');
    assert.equal(d.egressTried('auto'), 'directly or through the relay');
  });

  test('P5 boundary: an unknown egress value runs as auto, and the message says so', () => {
    assert.equal(d.egressTried('bogus'), 'directly or through the relay');
  });
});

// ---------- P5 / P6: which hosts the warm-up checks ----------

describe('P5 P6 warm-up hosts per journey', () => {
  test('P5 SAC journeys warm Soroban testnet RPC and the SAC spec host, and no indexer', () => {
    assert.equal(d.JOURNEY_NETWORK, d.NETWORKS.stellarTestnet);
    const hosts = d.DATA_HOSTS.map((h) => new URL(h.url).host);
    assert.deepEqual(hosts, ['soroban-testnet.stellar.org', 'raw.githubusercontent.com']);
    assert.ok(!hosts.some((h) => h.includes('indexer')));
  });

  test('P9 stellar-oz warms Soroban testnet RPC and the Stellar indexer, not the SAC spec host', async () => {
    const s = await loadDrive('stellar-oz');
    assert.equal(s.JOURNEY_NETWORK, s.NETWORKS.stellarTestnet);
    assert.deepEqual(
      s.DATA_HOSTS.map((h) => new URL(h.url).host),
      ['soroban-testnet.stellar.org', 'stellar-testnet.indexer.pasevin.com']
    );
  });

  test('P6 the Sepolia journeys keep the Sepolia hosts (RPC, indexer, Etherscan, Sourcify)', async () => {
    for (const journey of ['add-contract', 'roles', 'smoke']) {
      const s = await loadDrive(journey);
      assert.equal(s.JOURNEY_NETWORK.label, 'Sepolia testnet');
      assert.deepEqual(
        s.DATA_HOSTS.map((h) => new URL(h.url).host),
        [
          '11155111.rpc.thirdweb.com',
          'ethereum-sepolia.indexer.pasevin.com',
          'api.etherscan.io',
          'sourcify.dev',
        ]
      );
    }
  });
});
