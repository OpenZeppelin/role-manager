/**
 * Property-based tests for hash detection
 *
 * isHash decides whether a role identifier is shown as a truncated hash or as a
 * readable name, so it must accept every bytes32 value and reject every readable
 * role constant, whatever their contents.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { isHash } from '../hash';

const HEX_CHARS = '0123456789abcdefABCDEF'.split('');

/** Hex strings of a given length range, mixed case. */
const hexString = (minLength: number, maxLength: number): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...HEX_CHARS), { minLength, maxLength }).map((chars) => chars.join(''));

/** bytes32 values as 64 hex characters, mixed case. */
const bytes32Hex = hexString(64, 64);

/** Readable role constants such as MINTER_ROLE or adminRole: always contain a non-hex letter. */
const roleConstant = fc
  .tuple(
    fc.constantFrom(...'ghijklmnopqrstuvwxyzGHIJKLMNOPQRSTUVWXYZ'.split('')),
    fc.stringMatching(/^[A-Za-z0-9_]{0,40}$/)
  )
  .chain(([nonHex, rest]) =>
    fc
      .integer({ min: 0, max: rest.length })
      .map((at) => rest.slice(0, at) + nonHex + rest.slice(at))
  )
  .filter((value) => !value.startsWith('0x'));

describe('isHash (property-based)', () => {
  it('accepts every 0x-prefixed bytes32 value', () => {
    fc.assert(
      fc.property(bytes32Hex, (hex) => {
        expect(isHash(`0x${hex}`)).toBe(true);
      })
    );
  });

  it('accepts every bytes32 value without the 0x prefix', () => {
    fc.assert(
      fc.property(bytes32Hex, (hex) => {
        expect(isHash(hex)).toBe(true);
      })
    );
  });

  it('accepts any string that starts with 0x', () => {
    fc.assert(
      fc.property(fc.string(), (rest) => {
        expect(isHash(`0x${rest}`)).toBe(true);
      })
    );
  });

  it('rejects short unprefixed hex strings (under 32 characters)', () => {
    fc.assert(
      fc.property(hexString(0, 31), (hex) => {
        expect(isHash(hex)).toBe(false);
      })
    );
  });

  it('rejects readable role constants of any length', () => {
    fc.assert(
      fc.property(roleConstant, (name) => {
        expect(isHash(name)).toBe(false);
      })
    );
  });
});
