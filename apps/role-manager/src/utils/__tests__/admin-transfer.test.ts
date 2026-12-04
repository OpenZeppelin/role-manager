/**
 * The admin transfer rules as tables.
 * Covers: mode truth table, action rule, submission guard, read-back,
 * Covers: total, pure, no mutation, no network or address-format input.
 */
import { describe, expect, it } from 'vitest';

import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import { caps, deepFreeze, untrusted } from '../../__tests__/fixtures/capabilities';
import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../constants/admin-transfer';
import {
  evaluateAdminReadBack,
  getAdminTransferAction,
  getAdminTransferMode,
  isSameAddress,
  NO_ADMIN_TRANSFER,
  validateOneStepSubmission,
  type AdminTransferAction,
  type AdminTransferBlockReason,
  type AdminTransferMode,
} from '../admin-transfer';

const ADMIN = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const OTHER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const THIRD = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

type ActionInput = Parameters<typeof getAdminTransferAction>[0];

function actionInput(overrides: Partial<ActionInput> = {}): ActionInput {
  return {
    mode: 'one-step',
    adminAddress: ADMIN,
    adminAddressKind: 'account',
    connectedAddress: ADMIN,
    expirationMode: 'none',
    isExpirationLoading: false,
    hasExpirationError: false,
    ...overrides,
  };
}

function disabled(reason: AdminTransferBlockReason): AdminTransferAction {
  return { kind: 'disabled', reason, message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason] };
}

// =============================================================================
// =============================================================================

describe('getAdminTransferMode truth table', () => {
  it.each<[string, AccessControlCapabilities | null | undefined, AdminTransferMode]>([
    ['null', null, 'none'],
    ['undefined', undefined, 'none'],
    ['neither flag', caps(), 'none'],
    ['one-step only', caps({ hasOneStepAdminTransfer: true }), 'one-step'],
    ['two-step only', caps({ hasTwoStepAdmin: true }), 'two-step'],
    ['both flags', caps({ hasOneStepAdminTransfer: true, hasTwoStepAdmin: true }), 'conflict'],
    ['one-step explicitly false', caps({ hasOneStepAdminTransfer: false }), 'none'],
  ])('%s → %s', (_, capabilities, expected) => {
    expect(getAdminTransferMode(capabilities)).toBe(expected);
  });

  it('no other field changes the answer, alone or together', () => {
    const noise: Partial<AccessControlCapabilities>[] = [
      { hasSingleAdmin: true },
      { labels: { features: ['One-Step Admin Transfer'], contractType: 'Two-Step Vault' } },
      { notes: ['hasOneStepAdminTransfer', 'one-step'] },
      { hasAccessControl: true },
      { hasOwnable: true },
      { hasTwoStepOwnable: true },
      { hasEnumerableRoles: true },
      { supportsHistory: true },
      { verifiedAgainstOZInterfaces: true },
    ];
    const everything = Object.assign({}, ...noise) as Partial<AccessControlCapabilities>;
    const bases: Array<[Partial<AccessControlCapabilities>, AdminTransferMode]> = [
      [{}, 'none'],
      [{ hasOneStepAdminTransfer: true }, 'one-step'],
      [{ hasTwoStepAdmin: true }, 'two-step'],
      [{ hasOneStepAdminTransfer: true, hasTwoStepAdmin: true }, 'conflict'],
    ];
    for (const [base, expected] of bases) {
      for (const extra of [...noise, everything]) {
        expect(getAdminTransferMode(caps({ ...extra, ...base }))).toBe(expected);
      }
    }
  });

  it.each([
    ['"true"', 'true'],
    ['1', 1],
    ['an object', {}],
    ['"yes"', 'yes'],
  ])('a truthy non-boolean hasOneStepAdminTransfer (%s) is not one-step', (_, value) => {
    expect(getAdminTransferMode(untrusted({ ...caps(), hasOneStepAdminTransfer: value }))).toBe(
      'none'
    );
    expect(
      getAdminTransferMode(
        untrusted({ ...caps(), hasOneStepAdminTransfer: value, hasTwoStepAdmin: true })
      )
    ).toBe('two-step');
  });

  it.each([
    ['1', 1],
    ['"true"', 'true'],
    ['an object', {}],
  ])(
    'a truthy non-boolean hasTwoStepAdmin (%s) counts as two-step, so one-step never coexists with pending state',
    (_, value) => {
      expect(getAdminTransferMode(untrusted({ ...caps(), hasTwoStepAdmin: value }))).toBe(
        'two-step'
      );
      expect(
        getAdminTransferMode(
          untrusted({ ...caps(), hasTwoStepAdmin: value, hasOneStepAdminTransfer: true })
        )
      ).toBe('conflict');
    }
  );

  it.each([
    ['0', 0],
    ['""', ''],
    ['null', null],
  ])('a falsy hasTwoStepAdmin (%s) with the one-step flag is one-step', (_, value) => {
    expect(
      getAdminTransferMode(
        untrusted({ ...caps(), hasTwoStepAdmin: value, hasOneStepAdminTransfer: true })
      )
    ).toBe('one-step');
  });
});

// =============================================================================
// =============================================================================

describe('getAdminTransferAction, the expected-results table', () => {
  it.each<[string, Partial<ActionInput>, AdminTransferAction]>([
    ['issued asset, admin’s wallet', {}, { kind: 'enabled' }],
    [
      'admin’s wallet in another case and with spaces',
      { connectedAddress: `  ${ADMIN.toLowerCase()} ` },
      { kind: 'enabled' },
    ],
    ['another wallet', { connectedAddress: OTHER }, disabled('not-admin')],
    ['no wallet (null)', { connectedAddress: null }, disabled('no-wallet')],
    ['no wallet (undefined)', { connectedAddress: undefined }, disabled('no-wallet')],
    ['no wallet (blank)', { connectedAddress: '  ' }, disabled('no-wallet')],
    [
      'admin is a contract, another wallet',
      { adminAddressKind: 'contract', connectedAddress: OTHER },
      disabled('admin-is-contract'),
    ],
    [
      'admin is a contract, no wallet',
      { adminAddressKind: 'contract', connectedAddress: null },
      disabled('admin-is-contract'),
    ],
    [
      'admin is a contract and the wallet is that address',
      { adminAddressKind: 'contract' },
      { kind: 'enabled' },
    ],
    [
      'kind omitted, another wallet (gated on the match only)',
      { adminAddressKind: undefined, connectedAddress: OTHER },
      disabled('not-admin'),
    ],
    [
      'kind omitted, no wallet',
      { adminAddressKind: undefined, connectedAddress: null },
      disabled('no-wallet'),
    ],
    ['kind omitted, admin’s wallet', { adminAddressKind: undefined }, { kind: 'enabled' }],
    ['expiration mode unknown, loading ended', { expirationMode: undefined }, { kind: 'enabled' }],
    [
      'expiration required, admin’s wallet',
      { expirationMode: 'required' },
      disabled('unsupported'),
    ],
    [
      'expiration contract-managed, admin’s wallet',
      { expirationMode: 'contract-managed' },
      disabled('unsupported'),
    ],
    [
      'expiration loading, admin’s wallet',
      { expirationMode: undefined, isExpirationLoading: true },
      disabled('checking'),
    ],
    [
      'expiration loading, another wallet',
      { expirationMode: undefined, isExpirationLoading: true, connectedAddress: OTHER },
      disabled('checking'),
    ],
    [
      'expiration read failed, admin’s wallet',
      { expirationMode: undefined, hasExpirationError: true },
      disabled('check-failed'),
    ],
    [
      'expiration read failed, another wallet',
      { expirationMode: undefined, hasExpirationError: true, connectedAddress: OTHER },
      disabled('check-failed'),
    ],
    [
      'expiration read failed with a cached mode none, admin’s wallet',
      { expirationMode: 'none', hasExpirationError: true },
      disabled('check-failed'),
    ],
    [
      'expiration read failed, two-step stays legacy',
      { mode: 'two-step', expirationMode: undefined, hasExpirationError: true },
      { kind: 'legacy' },
    ],
    [
      'contradicting expiration wins over loading',
      { expirationMode: 'required', isExpirationLoading: true },
      disabled('unsupported'),
    ],
    ['named no-admin shape (mode none)', { mode: 'none', adminAddress: null }, { kind: 'hidden' }],
    ['mode none with an admin', { mode: 'none' }, { kind: 'hidden' }],
    ['one-step, admin null', { adminAddress: null }, { kind: 'hidden' }],
    ['one-step, admin undefined', { adminAddress: undefined }, { kind: 'hidden' }],
    ['one-step, admin blank', { adminAddress: '   ' }, { kind: 'hidden' }],
    ['conflict, admin blank', { mode: 'conflict', adminAddress: '' }, { kind: 'hidden' }],
    ['two-step, admin blank', { mode: 'two-step', adminAddress: '' }, { kind: 'hidden' }],
    ['two-step, admin’s wallet', { mode: 'two-step' }, { kind: 'legacy' }],
    ['two-step, another wallet', { mode: 'two-step', connectedAddress: OTHER }, { kind: 'legacy' }],
    [
      'two-step, no wallet, expiration required and loading',
      {
        mode: 'two-step',
        connectedAddress: null,
        expirationMode: 'required',
        isExpirationLoading: true,
      },
      { kind: 'legacy' },
    ],
    ['both flags, admin’s wallet', { mode: 'conflict' }, disabled('unsupported')],
    [
      'both flags, another wallet',
      { mode: 'conflict', connectedAddress: OTHER },
      disabled('unsupported'),
    ],
    [
      'both flags, contract admin, no wallet, loading',
      {
        mode: 'conflict',
        adminAddressKind: 'contract',
        connectedAddress: null,
        isExpirationLoading: true,
      },
      disabled('unsupported'),
    ],
  ])('%s', (_, overrides, expected) => {
    expect(getAdminTransferAction(actionInput(overrides))).toEqual(expected);
  });

  it('a mode outside the union fails closed as unsupported, never enabled', () => {
    const input = JSON.parse(JSON.stringify(actionInput({}))) as ActionInput;
    Object.assign(input, { mode: 'three-step' });
    expect(getAdminTransferAction(input)).toEqual(disabled('unsupported'));
  });

  it('two blank addresses never match: no wallet is not the admin of a blank admin', () => {
    expect(getAdminTransferAction(actionInput({ adminAddress: '', connectedAddress: '' }))).toEqual(
      { kind: 'hidden' }
    );
  });

  it('every block reason has a non-empty message', () => {
    const reasons: AdminTransferBlockReason[] = [
      'checking',
      'check-failed',
      'unsupported',
      'admin-is-contract',
      'no-wallet',
      'not-admin',
    ];
    expect(Object.keys(ADMIN_TRANSFER_BLOCK_MESSAGES).sort()).toEqual([...reasons].sort());
    for (const reason of reasons) {
      expect(ADMIN_TRANSFER_BLOCK_MESSAGES[reason].trim().length).toBeGreaterThan(0);
    }
    // Distinct, so a user can tell the cases apart
    expect(new Set(Object.values(ADMIN_TRANSFER_BLOCK_MESSAGES)).size).toBe(reasons.length);
  });

  it('NO_ADMIN_TRANSFER is the hidden view', () => {
    expect(NO_ADMIN_TRANSFER).toEqual({ mode: 'none', action: { kind: 'hidden' } });
  });
});

// =============================================================================
// =============================================================================

type GuardInput = Parameters<typeof validateOneStepSubmission>[0];

function guardInput(overrides: Partial<GuardInput> = {}): GuardInput {
  return {
    action: { kind: 'enabled' },
    currentAdmin: ADMIN,
    newAdminAddress: OTHER,
    acknowledgedAddress: OTHER,
    ...overrides,
  };
}

describe('validateOneStepSubmission verdict table', () => {
  it('passes only when enabled, non-blank, not the admin and acknowledged exactly', () => {
    expect(validateOneStepSubmission(guardInput())).toBeNull();
  });

  it.each<[string, Partial<GuardInput>, ReturnType<typeof validateOneStepSubmission>]>([
    ['action hidden', { action: { kind: 'hidden' } }, 'not-available'],
    ['action legacy', { action: { kind: 'legacy' } }, 'not-available'],
    ['action disabled / not-admin', { action: disabled('not-admin') }, 'not-available'],
    ['action disabled / no-wallet', { action: disabled('no-wallet') }, 'not-available'],
    ['action disabled / checking', { action: disabled('checking') }, 'not-available'],
    ['action disabled / unsupported', { action: disabled('unsupported') }, 'not-available'],
    [
      'action disabled / admin-is-contract',
      { action: disabled('admin-is-contract') },
      'not-available',
    ],
    ['blank address', { newAdminAddress: '', acknowledgedAddress: '' }, 'address-required'],
    [
      'whitespace address, acknowledged as typed',
      { newAdminAddress: '   ', acknowledgedAddress: '   ' },
      'address-required',
    ],
    [
      'the current admin, acknowledged',
      { newAdminAddress: ADMIN, acknowledgedAddress: ADMIN },
      'self-transfer',
    ],
    [
      'the current admin in another case with spaces (self-transfer ignores both)',
      {
        newAdminAddress: ` ${ADMIN.toLowerCase()} `,
        acknowledgedAddress: ` ${ADMIN.toLowerCase()} `,
      },
      'self-transfer',
    ],
    ['not acknowledged', { acknowledgedAddress: '' }, 'not-acknowledged'],
    ['acknowledged for another address', { acknowledgedAddress: THIRD }, 'not-acknowledged'],
    [
      'acknowledgment differs in case only',
      { acknowledgedAddress: OTHER.toLowerCase() },
      'not-acknowledged',
    ],
    [
      'acknowledgment has a trailing space',
      { acknowledgedAddress: `${OTHER} ` },
      'not-acknowledged',
    ],
    [
      'address has a trailing space the acknowledgment lacks',
      { newAdminAddress: `${OTHER} ` },
      'not-acknowledged',
    ],
  ])('%s → %s', (_, overrides, expected) => {
    expect(validateOneStepSubmission(guardInput(overrides))).toBe(expected);
  });

  it('reports the first failing check, in the stated order', () => {
    // all four fail
    expect(
      validateOneStepSubmission({
        action: { kind: 'hidden' },
        currentAdmin: ADMIN,
        newAdminAddress: '',
        acknowledgedAddress: 'x',
      })
    ).toBe('not-available');
    // address-required before self-transfer and not-acknowledged
    expect(
      validateOneStepSubmission(
        guardInput({ currentAdmin: '', newAdminAddress: '', acknowledgedAddress: 'x' })
      )
    ).toBe('address-required');
    // self-transfer before not-acknowledged
    expect(
      validateOneStepSubmission(guardInput({ newAdminAddress: ADMIN, acknowledgedAddress: '' }))
    ).toBe('self-transfer');
    // not-available before self-transfer
    expect(
      validateOneStepSubmission(
        guardInput({ action: disabled('not-admin'), newAdminAddress: ADMIN })
      )
    ).toBe('not-available');
  });

  it('a missing action never passes', () => {
    const input = guardInput();
    Reflect.deleteProperty(input, 'action');
    expect(validateOneStepSubmission(input)).toBe('not-available');
  });
});

// =============================================================================
// =============================================================================

type ReadBackInput = Parameters<typeof evaluateAdminReadBack>[0];

function readBack(overrides: Partial<ReadBackInput> = {}): ReadBackInput {
  return {
    submittedAdmin: OTHER,
    previousAdmin: ADMIN,
    currentAdmin: ADMIN,
    deadlineReached: false,
    ...overrides,
  };
}

describe('evaluateAdminReadBack verdict table', () => {
  it.each<[string, Partial<ReadBackInput>, ReturnType<typeof evaluateAdminReadBack>]>([
    ['admin is the submitted address', { currentAdmin: OTHER }, 'confirmed'],
    [
      'admin is the submitted address, after the deadline',
      { currentAdmin: OTHER, deadlineReached: true },
      'confirmed',
    ],
    [
      'admin is the submitted address in another case with spaces',
      { currentAdmin: ` ${OTHER.toLowerCase()} ` },
      'confirmed',
    ],
    ['admin unchanged before the deadline', {}, 'waiting'],
    ['admin null before the deadline', { currentAdmin: null }, 'waiting'],
    ['admin undefined before the deadline', { currentAdmin: undefined }, 'waiting'],
    ['admin blank before the deadline', { currentAdmin: '  ' }, 'waiting'],
    [
      'admin unchanged in another case before the deadline',
      { currentAdmin: ADMIN.toLowerCase() },
      'waiting',
    ],
    ['admin moved to a third address', { currentAdmin: THIRD }, 'unconfirmed'],
    ['admin unchanged at the deadline', { deadlineReached: true }, 'unconfirmed'],
    ['admin null at the deadline', { currentAdmin: null, deadlineReached: true }, 'unconfirmed'],
    [
      'admin moved to a third address at the deadline',
      { currentAdmin: THIRD, deadlineReached: true },
      'unconfirmed',
    ],
    [
      'blank submitted address never confirms, even against a blank admin',
      { submittedAdmin: '', currentAdmin: '' },
      'waiting',
    ],
    [
      'blank submitted address at the deadline',
      { submittedAdmin: '', currentAdmin: '', deadlineReached: true },
      'unconfirmed',
    ],
  ])('%s → %s', (_, overrides, expected) => {
    expect(evaluateAdminReadBack(readBack(overrides))).toBe(expected);
  });
});

// =============================================================================
// =============================================================================

describe('the rule functions are total, pure and do not mutate', () => {
  it('isSameAddress: trimmed, case-insensitive, never true for a missing side', () => {
    expect(isSameAddress(ADMIN, ADMIN)).toBe(true);
    expect(isSameAddress(` ${ADMIN} `, ADMIN.toLowerCase())).toBe(true);
    expect(isSameAddress(ADMIN, OTHER)).toBe(false);
    for (const missing of [null, undefined, '', '   ']) {
      expect(isSameAddress(missing, missing)).toBe(false);
      expect(isSameAddress(missing, ADMIN)).toBe(false);
      expect(isSameAddress(ADMIN, missing)).toBe(false);
    }
  });

  it('isSameAddress: non-strings on either side are false, not a throw', () => {
    const junk: unknown[] = [
      0,
      1,
      {},
      [],
      true,
      () => ADMIN,
      Symbol('a'),
      { toString: () => ADMIN },
    ];
    for (const value of junk) {
      const asAddress = value as string;
      expect(isSameAddress(asAddress, ADMIN)).toBe(false);
      expect(isSameAddress(ADMIN, asAddress)).toBe(false);
      expect(isSameAddress(asAddress, asAddress)).toBe(false);
    }
  });

  it('getAdminTransferMode does not throw on values of the wrong shape', () => {
    const junk: unknown[] = [0, 1, '', 'caps', [], true, { hasTwoStepAdmin: { nested: true } }];
    for (const value of junk) {
      expect(() => getAdminTransferMode(value as AccessControlCapabilities)).not.toThrow();
    }
    const falsy: unknown[] = [0, '', false];
    for (const value of falsy) {
      expect(getAdminTransferMode(value as AccessControlCapabilities)).toBe('none');
    }
  });

  it('getAdminTransferAction, validateOneStepSubmission and evaluateAdminReadBack do not throw on wrong-typed fields', () => {
    const junk: unknown[] = [null, undefined, 0, 7, {}, [], true];
    for (const value of junk) {
      const s = value as string;
      expect(() =>
        getAdminTransferAction(actionInput({ adminAddress: s, connectedAddress: s }))
      ).not.toThrow();
      expect(
        getAdminTransferAction(actionInput({ adminAddress: s, connectedAddress: s })).kind
      ).toBe('hidden');
      expect(() =>
        validateOneStepSubmission(
          guardInput({ currentAdmin: s, newAdminAddress: s, acknowledgedAddress: s })
        )
      ).not.toThrow();
      expect(
        validateOneStepSubmission(
          guardInput({ currentAdmin: s, newAdminAddress: s, acknowledgedAddress: s })
        )
      ).not.toBeNull();
      expect(() =>
        evaluateAdminReadBack(readBack({ submittedAdmin: s, previousAdmin: s, currentAdmin: s }))
      ).not.toThrow();
      expect(
        evaluateAdminReadBack(readBack({ submittedAdmin: s, previousAdmin: s, currentAdmin: s }))
      ).not.toBe('confirmed');
    }
  });

  it('no function mutates a deep-frozen argument, and equal input gives equal output', () => {
    const capabilities = deepFreeze(
      caps({ hasOneStepAdminTransfer: true, labels: { features: ['x'] }, notes: ['n'] })
    );
    expect(getAdminTransferMode(capabilities)).toBe('one-step');
    expect(getAdminTransferMode(capabilities)).toBe('one-step');

    const action = deepFreeze(actionInput({ connectedAddress: OTHER }));
    expect(getAdminTransferAction(action)).toEqual(getAdminTransferAction(action));

    const guard = deepFreeze(guardInput());
    expect(validateOneStepSubmission(guard)).toBeNull();
    expect(validateOneStepSubmission(guard)).toBeNull();

    const read = deepFreeze(readBack({ currentAdmin: OTHER }));
    expect(evaluateAdminReadBack(read)).toBe('confirmed');
    expect(evaluateAdminReadBack(read)).toBe('confirmed');
  });
});

// =============================================================================
// =============================================================================

describe('the rules take no network, ecosystem or address-format input', () => {
  const HEX_ADMIN = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
  const HEX_OTHER = '0x1111111111111111111111111111111111111111';

  it('equal answers for addresses of another shape', () => {
    expect(
      getAdminTransferAction(actionInput({ adminAddress: HEX_ADMIN, connectedAddress: HEX_ADMIN }))
    ).toEqual({ kind: 'enabled' });
    expect(
      getAdminTransferAction(
        actionInput({ adminAddress: HEX_ADMIN, connectedAddress: HEX_ADMIN.toLowerCase() })
      )
    ).toEqual({ kind: 'enabled' });
    expect(
      getAdminTransferAction(actionInput({ adminAddress: HEX_ADMIN, connectedAddress: HEX_OTHER }))
    ).toEqual(disabled('not-admin'));
    expect(
      validateOneStepSubmission({
        action: { kind: 'enabled' },
        currentAdmin: HEX_ADMIN,
        newAdminAddress: HEX_OTHER,
        acknowledgedAddress: HEX_OTHER,
      })
    ).toBeNull();
    expect(
      evaluateAdminReadBack({
        submittedAdmin: HEX_OTHER,
        previousAdmin: HEX_ADMIN,
        currentAdmin: HEX_OTHER,
        deadlineReached: false,
      })
    ).toBe('confirmed');
  });

  it('the function signatures hold exactly the documented inputs', () => {
    expect(getAdminTransferMode.length).toBe(1);
    expect(getAdminTransferAction.length).toBe(1);
    expect(Object.keys(actionInput()).sort()).toEqual([
      'adminAddress',
      'adminAddressKind',
      'connectedAddress',
      'expirationMode',
      'hasExpirationError',
      'isExpirationLoading',
      'mode',
    ]);
    // A network or ecosystem smuggled into the input changes nothing
    const withNetwork = { ...actionInput(), ecosystem: 'evm', networkId: 'ethereum-sepolia' };
    expect(getAdminTransferAction(withNetwork)).toEqual(getAdminTransferAction(actionInput()));
  });
});
