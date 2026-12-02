/**
 * Property-based tests for role name resolution
 *
 * getRoleName and isRoleDisplayHash are called side by side to choose between a
 * readable role name and a truncated hash with copy-to-clipboard, so they must
 * agree for every combination of alias, label and role ID.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { truncateMiddle } from '@openzeppelin/ui-utils';

import { isHash } from '../hash';
import { capitalizeRoleName, getRoleName, isRoleDisplayHash } from '../role-name';

/** ASCII identifiers in snake_case, SCREAMING_SNAKE_CASE, camelCase or with spaces. */
const identifier = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_ ]{0,30}$/);

/** bytes32 role IDs as produced by keccak256, 0x-prefixed. */
const bytes32RoleId = fc
  .uint8Array({ minLength: 32, maxLength: 32 })
  .map((bytes) => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`);

/** Role IDs as adapters return them: hashes, readable constants or anything else. */
const roleId = fc.oneof(bytes32RoleId, identifier, fc.string());

/** Optional label or alias, including the empty string (treated as absent). */
const optionalName = fc.option(fc.oneof(identifier, bytes32RoleId, fc.string()), {
  nil: undefined,
});

describe('capitalizeRoleName (property-based)', () => {
  it('never leaves underscores or surrounding whitespace', () => {
    fc.assert(
      fc.property(identifier, (name) => {
        const result = capitalizeRoleName(name);
        expect(result).not.toContain('_');
        expect(result).toBe(result.trim());
      })
    );
  });

  it('capitalizes the first letter of each word and lowercases the rest', () => {
    fc.assert(
      fc.property(identifier, (name) => {
        for (const word of capitalizeRoleName(name).split(' ')) {
          expect(word.charAt(0)).toBe(word.charAt(0).toUpperCase());
          expect(word.slice(1)).toBe(word.slice(1).toLowerCase());
        }
      })
    );
  });

  it('gives the same result for SCREAMING_SNAKE_CASE and snake_case spellings', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z][a-z0-9_]{0,30}$/), (name) => {
        expect(capitalizeRoleName(name.toUpperCase())).toBe(capitalizeRoleName(name));
      })
    );
  });

  it('drops a trailing _ROLE suffix', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][A-Z0-9]{0,20}$/).filter((base) => !/ROLE$/.test(base)),
        (base) => {
          expect(capitalizeRoleName(`${base}_ROLE`)).toBe(capitalizeRoleName(base));
        }
      )
    );
  });
});

describe('getRoleName and isRoleDisplayHash (property-based)', () => {
  it('agree: a hash display is the truncated role ID, otherwise a capitalized name', () => {
    fc.assert(
      fc.property(optionalName, roleId, optionalName, (label, id, alias) => {
        const name = getRoleName(label, id, alias);

        if (isRoleDisplayHash(label, id, alias)) {
          expect(name).toBe(truncateMiddle(id, 6, 4));
        } else {
          const source = alias || (label && !isHash(label) ? label : id);
          expect(name).toBe(capitalizeRoleName(source));
        }
      })
    );
  });

  it('uses a non-empty alias over any label or role ID', () => {
    fc.assert(
      fc.property(optionalName, roleId, fc.string({ minLength: 1 }), (label, id, alias) => {
        expect(isRoleDisplayHash(label, id, alias)).toBe(false);
        expect(getRoleName(label, id, alias)).toBe(capitalizeRoleName(alias));
      })
    );
  });

  it('shows a bytes32 role ID as a hash when there is no alias or readable label', () => {
    fc.assert(
      fc.property(fc.option(bytes32RoleId, { nil: undefined }), bytes32RoleId, (hashLabel, id) => {
        expect(isRoleDisplayHash(hashLabel, id)).toBe(true);
        expect(getRoleName(hashLabel, id)).toBe(truncateMiddle(id, 6, 4));
      })
    );
  });
});
