/**
 * Ecosystem-agnostic source check (SAC support, SF-1 INV-15; spec "Ecosystem-Agnostic Rule").
 *
 * App source must hold no contract-kind or ecosystem-specific text for this feature: the adapter
 * supplies it. This is the one copy of the word list. SF-2 and SF-3 extend BANNED_TERMS here
 * rather than adding a second check.
 * (artifacts/001-sac-support/sf-1-sac-recognition/03-invariants.md)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface BannedTerm {
  /** What the failure message names. */
  readonly name: string;
  /** Matched case-insensitively against each source file. */
  readonly pattern: RegExp;
  /** Which sub-feature added the term, for whoever extends the list. */
  readonly addedBy: string;
}

const BANNED_TERMS: readonly BannedTerm[] = [
  { name: 'Stellar Asset Contract', pattern: /stellar\s+asset\s+contract/i, addedBy: 'SF-1' },
  { name: 'Asset Admin', pattern: /asset\s+admin/i, addedBy: 'SF-1' },
  { name: 'native XLM', pattern: /native\s+xlm/i, addedBy: 'SF-1' },
  { name: 'native asset', pattern: /native\s+asset/i, addedBy: 'SF-1' },
  { name: 'set_admin', pattern: /set_admin/i, addedBy: 'SF-1' },
  { name: 'clawback', pattern: /clawback/i, addedBy: 'SF-1' },
  { name: 'SAC (whole word)', pattern: /\bsac\b/i, addedBy: 'SF-1' },
  {
    name: "declare module '@openzeppelin/ui-types' (type bridge, design D8)",
    pattern: /declare\s+module\s+['"]@openzeppelin\/ui-types['"]/,
    addedBy: 'SF-1',
  },
];

// A string, not `new URL(...)`: the DOM test environment replaces the global URL class.
const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|html)$/;

/** Tests and test fixtures may name the contract kinds they exercise. */
function isExcluded(relPath: string): boolean {
  const parts = relPath.split(sep);
  return parts.includes('__tests__') || /\.(test|spec)\.[^.]+$/.test(relPath);
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(full);
    return SOURCE_EXTENSIONS.test(entry.name) ? [full] : [];
  });
}

function findBannedTerms(text: string): string[] {
  return BANNED_TERMS.filter((term) => term.pattern.test(text)).map((term) => term.name);
}

describe('INV-15: app source holds no contract-specific text for this feature', () => {
  it('no banned term appears in apps/role-manager/src outside tests', () => {
    const files = listSourceFiles(SRC_DIR).filter((f) => !isExcluded(relative(SRC_DIR, f)));
    expect(files.length).toBeGreaterThan(50); // the walk really found the source tree

    const violations = files.flatMap((file) =>
      findBannedTerms(readFileSync(file, 'utf8')).map(
        (term) => `${relative(SRC_DIR, file)}: ${term}`
      )
    );
    expect(violations).toEqual([]);
  });

  describe('the matcher', () => {
    it('catches each banned term in any case', () => {
      expect(findBannedTerms('const t = "stellar ASSET contract";')).toEqual([
        'Stellar Asset Contract',
      ]);
      expect(findBannedTerms('// the SAC admin')).toEqual(['SAC (whole word)']);
      expect(findBannedTerms("declare module '@openzeppelin/ui-types' {}")).toHaveLength(1);
      expect(findBannedTerms('call set_admin then clawback')).toEqual(['set_admin', 'clawback']);
    });

    it('allows the generic fallbacks, a bare "Stellar" and words containing "sac"', () => {
      expect(
        findBannedTerms(
          "'Single Admin' 'One-Step Admin Transfer' ecosystem: 'stellar' sack isac transaction"
        )
      ).toEqual([]);
    });

    it('excludes tests and fixtures, not source', () => {
      expect(isExcluded(join('components', '__tests__', 'X.test.tsx'))).toBe(true);
      expect(isExcluded(join('__tests__', 'fixtures', 'capabilities.ts'))).toBe(true);
      expect(isExcluded(join('hooks', 'foo.spec.ts'))).toBe(true);
      expect(isExcluded(join('constants', 'capabilities.ts'))).toBe(false);
    });
  });
});
