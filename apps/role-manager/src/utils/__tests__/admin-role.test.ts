/**
 * SF-2 (sac-admin-views): unit tests for utils/admin-role.ts.
 * INV-2, INV-9, INV-10, INV-11, INV-14, INV-15, INV-16, INV-27, and the settle-poll helper.
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import type { AccessControlCapabilities, AdminInfo } from '@openzeppelin/ui-types';

import { caps, deepFreeze, untrusted } from '../../__tests__/fixtures/capabilities';
import {
  ADMIN_ROLE_DESCRIPTION,
  ADMIN_ROLE_ID,
  ADMIN_ROLE_NAME,
  SINGLE_ADMIN_ROLE_DESCRIPTION,
} from '../../constants/roles';
import {
  buildAdminRole,
  deriveNoAdminState,
  getAccessModel,
  getSingleAdminAccount,
  hasAdminRole,
  hasNoEnumeratedRolesByDesign,
  resolveAdminRoleText,
  type AccessModel,
} from '../admin-role';

const ADMIN = 'GAdminMixedCaseAddress0000000000000000000000000000000000';

function adminInfo(value: object): AdminInfo {
  return JSON.parse(JSON.stringify(value));
}

const ACCESS_FLAGS = [
  'hasAccessControl',
  'hasOwnable',
  'hasTwoStepAdmin',
  'hasSingleAdmin',
] as const;

function flagCombination(mask: number): AccessControlCapabilities {
  const c = caps();
  ACCESS_FLAGS.forEach((flag, bit) => {
    c[flag] = (mask & (1 << bit)) !== 0;
  });
  return c;
}

// =============================================================================
// INV-9: access-model truth table
// =============================================================================

describe('INV-9: getAccessModel truth table', () => {
  it('holds over all 16 combinations of the four access flags', () => {
    for (let mask = 0; mask < 16; mask++) {
      const c = flagCombination(mask);
      const expected: AccessModel =
        c.hasAccessControl || c.hasOwnable || c.hasTwoStepAdmin
          ? 'standard'
          : c.hasSingleAdmin === true
            ? 'single-admin'
            : 'none';
      expect(getAccessModel(c), `mask ${mask}`).toBe(expected);
    }
  });

  it('null and undefined give null', () => {
    expect(getAccessModel(null)).toBeNull();
    expect(getAccessModel(undefined)).toBeNull();
  });

  it.each([
    ['labels', { labels: { contractType: 'X', adminName: 'Y' } }],
    ['notes', { notes: ['a note'] }],
    ['hasOneStepAdminTransfer', { hasOneStepAdminTransfer: true }],
    ['hasEnumerableRoles', { hasEnumerableRoles: true }],
    ['hasTwoStepOwnable', { hasTwoStepOwnable: true }],
    ['supportsHistory', { supportsHistory: true }],
    ['verifiedAgainstOZInterfaces', { verifiedAgainstOZInterfaces: true }],
  ])('%s alone changes nothing: none stays none, single-admin stays single-admin', (_, extra) => {
    expect(getAccessModel(caps(extra))).toBe('none');
    expect(getAccessModel(caps({ ...extra, hasSingleAdmin: true }))).toBe('single-admin');
  });

  it.each([['true'], [1], ['yes']])('a truthy non-boolean hasSingleAdmin (%s) is not true', (v) => {
    const c = untrusted({ ...caps(), hasSingleAdmin: v });
    expect(getAccessModel(c)).toBe('none');
    expect(hasAdminRole(c)).toBe(false);
    expect(getSingleAdminAccount(c, { admin: ADMIN })).toBeNull();
  });

  it('a single admin beside AccessControl is standard (INV-14)', () => {
    expect(getAccessModel(caps({ hasAccessControl: true, hasSingleAdmin: true }))).toBe('standard');
  });
});

describe('hasNoEnumeratedRolesByDesign (settle poll, code OQ-5)', () => {
  it('is true only for single-admin and none', () => {
    expect(hasNoEnumeratedRolesByDesign('single-admin')).toBe(true);
    expect(hasNoEnumeratedRolesByDesign('none')).toBe(true);
    expect(hasNoEnumeratedRolesByDesign('standard')).toBe(false);
    expect(hasNoEnumeratedRolesByDesign(null)).toBe(false);
  });
});

// =============================================================================
// INV-10: hasAdminRole
// =============================================================================

describe('INV-10: hasAdminRole', () => {
  it('equals Boolean(hasTwoStepAdmin) || hasSingleAdmin === true over all 16 combinations', () => {
    for (let mask = 0; mask < 16; mask++) {
      const c = flagCombination(mask);
      expect(hasAdminRole(c), `mask ${mask}`).toBe(
        Boolean(c.hasTwoStepAdmin) || c.hasSingleAdmin === true
      );
    }
    expect(hasAdminRole(null)).toBe(false);
    expect(hasAdminRole(undefined)).toBe(false);
  });

  it('getSingleAdminAccount ignores admin data for a two-step contract (shared cache)', () => {
    expect(getSingleAdminAccount(caps({ hasTwoStepAdmin: true }), { admin: ADMIN })).toBeNull();
  });
});

// =============================================================================
// INV-2: admin role text
// =============================================================================

describe('INV-2: resolveAdminRoleText priority and source tags', () => {
  const names: Array<[string, unknown, string | null]> = [
    ['absent', undefined, null],
    ['blank', '   ', null],
    ['non-string', 42, null],
    ['present', '  Vault Keeper ', 'Vault Keeper'],
  ];
  const descriptions: Array<[string, unknown, string | null]> = [
    ['absent', undefined, null],
    ['blank', '', null],
    ['present', 'Keeps the keys.', 'Keeps the keys.'],
  ];

  for (const [nameCase, name, expectedName] of names) {
    for (const [descCase, description, expectedDescription] of descriptions) {
      for (const twoStep of [true, false]) {
        it(`name ${nameCase}, description ${descCase}, hasTwoStepAdmin ${twoStep}`, () => {
          const c = untrusted({
            ...caps({ hasTwoStepAdmin: twoStep, hasSingleAdmin: !twoStep }),
            labels: { adminName: name, adminDescription: description },
          });
          const text = resolveAdminRoleText(c);
          expect(text.name).toBe(expectedName ?? ADMIN_ROLE_NAME);
          expect(text.nameSource).toBe(expectedName ? 'adapter' : 'app');
          expect(text.description).toBe(
            expectedDescription ??
              (twoStep ? ADMIN_ROLE_DESCRIPTION : SINGLE_ADMIN_ROLE_DESCRIPTION)
          );
          expect(text.descriptionSource).toBe(expectedDescription ? 'adapter' : 'app');
        });
      }
    }
  }

  it('the user’s custom description wins over the adapter’s and is the only custom case', () => {
    const c = caps({ hasSingleAdmin: true, labels: { adminDescription: 'Adapter text' } });
    const custom = buildAdminRole({
      capabilities: c,
      adminInfo: { admin: ADMIN },
      customDescription: 'Mine',
    });
    expect(custom).toMatchObject({ description: 'Mine', isCustomDescription: true });
    const plain = buildAdminRole({ capabilities: c, adminInfo: { admin: ADMIN } });
    expect(plain).toMatchObject({ description: 'Adapter text', isCustomDescription: false });
  });

  it('keeps the adapter’s case and full length', () => {
    const long = 'x'.repeat(300);
    const c = caps({
      hasSingleAdmin: true,
      labels: { adminName: 'aSSet ADMIN', adminDescription: long },
    });
    expect(resolveAdminRoleText(c)).toMatchObject({ name: 'aSSet ADMIN', description: long });
  });

  it('INV-13: two-step with no labels equals today’s constants', () => {
    expect(resolveAdminRoleText(caps({ hasTwoStepAdmin: true }))).toEqual({
      name: ADMIN_ROLE_NAME,
      description: ADMIN_ROLE_DESCRIPTION,
      nameSource: 'app',
      descriptionSource: 'app',
    });
  });
});

// =============================================================================
// INV-11: shape of the synthetic admin role
// =============================================================================

describe('INV-11: buildAdminRole', () => {
  const single = caps({ hasSingleAdmin: true });
  const twoStep = caps({ hasTwoStepAdmin: true });

  it('null without an admin flag or without adminInfo', () => {
    expect(
      buildAdminRole({
        capabilities: caps({ hasAccessControl: true }),
        adminInfo: { admin: ADMIN },
      })
    ).toBeNull();
    expect(buildAdminRole({ capabilities: single, adminInfo: null })).toBeNull();
    expect(buildAdminRole({ capabilities: single, adminInfo: undefined })).toBeNull();
    expect(buildAdminRole({ capabilities: null, adminInfo: { admin: ADMIN } })).toBeNull();
  });

  it('with an admin: the role shape, one member equal to the admin', () => {
    expect(buildAdminRole({ capabilities: single, adminInfo: { admin: ADMIN } })).toEqual({
      roleId: ADMIN_ROLE_ID,
      roleName: ADMIN_ROLE_NAME,
      description: SINGLE_ADMIN_ROLE_DESCRIPTION,
      isCustomDescription: false,
      members: [ADMIN],
      isOwnerRole: false,
      isAdminRole: true,
      isHashDisplay: false,
    });
  });

  it('A3: without an admin, an empty role only for two-step contracts', () => {
    expect(
      buildAdminRole({ capabilities: twoStep, adminInfo: { admin: null, state: 'renounced' } })
        ?.members
    ).toEqual([]);
    expect(buildAdminRole({ capabilities: single, adminInfo: { admin: null } })).toBeNull();
    expect(
      buildAdminRole({
        capabilities: caps({ hasAccessControl: true, hasSingleAdmin: true }),
        adminInfo: { admin: null },
      })
    ).toBeNull();
  });

  it('both flags true still give one role', () => {
    const role = buildAdminRole({
      capabilities: caps({ hasTwoStepAdmin: true, hasSingleAdmin: true }),
      adminInfo: { admin: ADMIN },
    });
    expect(role?.members).toEqual([ADMIN]);
  });
});

// =============================================================================
// INV-12: getSingleAdminAccount
// =============================================================================

describe('INV-12: getSingleAdminAccount', () => {
  it('the admin with the resolved name, address unchanged', () => {
    const c = caps({ hasSingleAdmin: true, labels: { adminName: 'Vault Keeper' } });
    expect(getSingleAdminAccount(c, { admin: ADMIN })).toEqual({
      address: ADMIN,
      roleName: 'Vault Keeper',
    });
  });

  it.each([[null], [''], ['  ']])('null for an admin of %j', (admin) => {
    expect(getSingleAdminAccount(caps({ hasSingleAdmin: true }), { admin })).toBeNull();
  });
});

// =============================================================================
// INV-15: total, pure, no mutation
// =============================================================================

describe('INV-15: malformed input counts as absent; nothing throws or mutates', () => {
  const single = caps({ hasSingleAdmin: true });

  it.each([
    ['labels: null', { labels: null }],
    ['labels: a string', { labels: 'x' }],
    ['labels: an array', { labels: ['x'] }],
    ['adminName: 42', { labels: { adminName: 42 } }],
    ['adminName: blank', { labels: { adminName: '   ' } }],
  ])('%s gives the fallback name', (_, extra) => {
    const c = untrusted({ ...single, ...extra });
    expect(resolveAdminRoleText(c).name).toBe(ADMIN_ROLE_NAME);
  });

  it.each([
    ['{}', {}],
    ['{ admin: 42 }', { admin: 42 }],
    ['{ admin: true }', { admin: true }],
  ])('adminInfo %s is "no admin" in all three admin functions (A1)', (_, raw) => {
    const info = adminInfo(raw);
    expect(buildAdminRole({ capabilities: single, adminInfo: info })).toBeNull();
    expect(getSingleAdminAccount(single, info)).toBeNull();
    expect(
      deriveNoAdminState({
        isSupported: true,
        accessModel: 'single-admin',
        adminInfo: info,
        isAdminPending: false,
        hasAdminError: false,
      })
    ).toBe(true);
  });

  it('deep-frozen inputs are not mutated and give deep-equal results on repeat', () => {
    const c = deepFreeze(
      caps({
        hasSingleAdmin: true,
        labels: { adminName: 'K', adminDescription: 'D' },
        notes: ['n'],
      })
    );
    const info = deepFreeze<AdminInfo>({ admin: ADMIN, state: 'active' });
    const run = () => ({
      model: getAccessModel(c),
      has: hasAdminRole(c),
      text: resolveAdminRoleText(c),
      role: buildAdminRole({ capabilities: c, adminInfo: info, customDescription: 'x' }),
      account: getSingleAdminAccount(c, info),
      none: deriveNoAdminState({
        isSupported: true,
        accessModel: 'single-admin',
        adminInfo: info,
        isAdminPending: false,
        hasAdminError: false,
      }),
    });
    expect(run).not.toThrow();
    expect(run()).toEqual(run());
  });
});

// =============================================================================
// INV-27, INV-14: deriveNoAdminState
// =============================================================================

describe('INV-27: deriveNoAdminState', () => {
  const base = {
    isSupported: true,
    accessModel: 'single-admin' as AccessModel | null,
    adminInfo: { admin: null } as AdminInfo | null,
    isAdminPending: false,
    hasAdminError: false,
  };

  it('true for none, and for single-admin settled to no admin', () => {
    expect(deriveNoAdminState({ ...base, accessModel: 'none', adminInfo: null })).toBe(true);
    expect(deriveNoAdminState(base)).toBe(true);
  });

  it('false when unsupported, pending, failed or unreadable', () => {
    expect(deriveNoAdminState({ ...base, isSupported: false })).toBe(false);
    expect(deriveNoAdminState({ ...base, isSupported: false, accessModel: 'none' })).toBe(false);
    expect(deriveNoAdminState({ ...base, isAdminPending: true })).toBe(false);
    expect(deriveNoAdminState({ ...base, hasAdminError: true })).toBe(false);
    expect(deriveNoAdminState({ ...base, adminInfo: null })).toBe(false);
    expect(deriveNoAdminState({ ...base, accessModel: null })).toBe(false);
  });

  it('INV-14: never true for standard', () => {
    expect(deriveNoAdminState({ ...base, accessModel: 'standard' })).toBe(false);
  });

  it('false when there is an admin', () => {
    expect(deriveNoAdminState({ ...base, adminInfo: { admin: ADMIN } })).toBe(false);
  });
});

// =============================================================================
// INV-16: signatures carry no network, ecosystem or address format
// =============================================================================

describe('INV-16: the pure functions take capabilities, AdminInfo and a description only', () => {
  it('parameter lists', () => {
    expectTypeOf(getAccessModel).parameters.toEqualTypeOf<
      [AccessControlCapabilities | null | undefined]
    >();
    expectTypeOf(hasAdminRole).parameters.toEqualTypeOf<
      [AccessControlCapabilities | null | undefined]
    >();
    expectTypeOf(resolveAdminRoleText).parameters.toEqualTypeOf<
      [AccessControlCapabilities | null | undefined]
    >();
    expectTypeOf(getSingleAdminAccount).parameters.toEqualTypeOf<
      [AccessControlCapabilities | null | undefined, AdminInfo | null | undefined]
    >();
    expectTypeOf(buildAdminRole).parameter(0).toEqualTypeOf<{
      capabilities: AccessControlCapabilities | null | undefined;
      adminInfo: AdminInfo | null | undefined;
      customDescription?: string;
    }>();
    expect([getAccessModel.length, hasAdminRole.length, resolveAdminRoleText.length]).toEqual([
      1, 1, 1,
    ]);
    expect(getSingleAdminAccount.length).toBe(2);
  });
});
