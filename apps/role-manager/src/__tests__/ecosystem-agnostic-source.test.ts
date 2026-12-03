/**
 * Ecosystem-agnostic source check (SAC support, SF-1 INV-15; spec "Ecosystem-Agnostic Rule").
 *
 * App source must hold no contract-kind or ecosystem-specific text for this feature: the adapter
 * supplies it. This is the one copy of the word lists. SF-2 and SF-3 extend BANNED_TERMS (the
 * whole tree) and GENERIC_COPY_TERMS (the app's own generic sentences, SF-2 INV-17) here rather
 * than adding a second check. SF-3 INV-14 runs GENERIC_COPY_TERMS over every string of
 * constants/admin-transfer.ts (the one-step admin transfer copy).
 * (artifacts/001-sac-support/sf-1-sac-recognition/03-invariants.md,
 * artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AccountsEmptyState } from '../components/AuthorizedAccounts/AccountsEmptyState';
import { ChangesEmptyState } from '../components/RoleChanges/ChangesEmptyState';
import { RolesEmptyState } from '../components/Roles/RolesEmptyState';
import * as adminTransferCopy from '../constants/admin-transfer';
import {
  ADMIN_ROLE_NAME,
  ADMIN_UNREADABLE_MESSAGE,
  NO_ADMIN_DESCRIPTION,
  NO_ADMIN_TITLE,
  SINGLE_ADMIN_ROLE_DESCRIPTION,
} from '../constants/roles';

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
  { name: 'XLM (whole word)', pattern: /\bxlm\b/i, addedBy: 'SF-2' },
  { name: 'issuer', pattern: /issuer/i, addedBy: 'SF-2' },
  { name: 'trustline', pattern: /trust\s*line/i, addedBy: 'SF-2' },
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

// =============================================================================
// SF-2 INV-17: the app's own generic copy for single-admin and no-admin views
// =============================================================================

/**
 * Words the app's generic sentences must not contain. Stricter than BANNED_TERMS: "asset",
 * "native" and "mint" are legitimate elsewhere in the tree, but not in copy that any adapter's
 * contract may be shown with. The admin's powers come only from the adapter's adminDescription.
 */
const GENERIC_COPY_TERMS: readonly BannedTerm[] = [
  { name: 'stellar', pattern: /stellar/i, addedBy: 'SF-2' },
  { name: 'asset', pattern: /asset/i, addedBy: 'SF-2' },
  { name: 'SAC (whole word)', pattern: /\bsac\b/i, addedBy: 'SF-2' },
  { name: 'XLM', pattern: /xlm/i, addedBy: 'SF-2' },
  { name: 'native', pattern: /native/i, addedBy: 'SF-2' },
  { name: 'issuer', pattern: /issuer/i, addedBy: 'SF-2' },
  { name: 'mint', pattern: /mint/i, addedBy: 'SF-2' },
  { name: 'clawback', pattern: /claw\s*back/i, addedBy: 'SF-2' },
  { name: 'trustline', pattern: /trust\s*line/i, addedBy: 'SF-2' },
  { name: 'OpenZeppelin', pattern: /openzeppelin/i, addedBy: 'SF-2' },
  { name: 'AccessControl', pattern: /accesscontrol/i, addedBy: 'SF-2' },
  { name: 'Ownable', pattern: /ownable/i, addedBy: 'SF-2' },
  { name: 'soroban', pattern: /soroban/i, addedBy: 'SF-3' },
  { name: 'set_admin', pattern: /set_admin/i, addedBy: 'SF-3' },
  { name: 'ledger', pattern: /ledger/i, addedBy: 'SF-3' },
  { name: 'EVM (whole word)', pattern: /\bevm\b/i, addedBy: 'SF-3' },
  { name: 'ethereum', pattern: /ethereum/i, addedBy: 'SF-3' },
];

function findGenericCopyTerms(text: string): string[] {
  return GENERIC_COPY_TERMS.filter((term) => term.pattern.test(text)).map((term) => term.name);
}

/** The D11 "not supported" sentences as each component renders them, without its title. */
function unsupportedSentences(): Record<string, string> {
  const text = (html: string) => html.replace(/<[^>]+>/g, ' ');
  return {
    RolesEmptyState: text(
      renderToStaticMarkup(createElement(RolesEmptyState, { contractName: 'X' }))
    ),
    AccountsEmptyState: text(
      renderToStaticMarkup(createElement(AccountsEmptyState, { contractName: 'X' }))
    ),
    ChangesEmptyState: text(
      renderToStaticMarkup(createElement(ChangesEmptyState, { contractName: 'X' }))
    ),
  };
}

describe('SF-2 INV-17: the app\u2019s generic copy holds no contract-specific word', () => {
  it('the single-admin and no-admin constants', () => {
    const constants = {
      SINGLE_ADMIN_ROLE_DESCRIPTION,
      NO_ADMIN_TITLE,
      NO_ADMIN_DESCRIPTION,
      ADMIN_UNREADABLE_MESSAGE,
    };
    const violations = Object.entries(constants).flatMap(([name, value]) =>
      findGenericCopyTerms(value).map((term) => `${name}: ${term}`)
    );
    expect(violations).toEqual([]);
  });

  it('the three "not supported" sentences (design D11)', () => {
    const violations = Object.entries(unsupportedSentences()).flatMap(([name, value]) =>
      findGenericCopyTerms(value).map((term) => `${name}: ${term}`)
    );
    expect(violations).toEqual([]);
  });

  it('the matcher catches each word and passes the real generic sentences', () => {
    expect(findGenericCopyTerms('The asset admin can mint and claw back.')).toEqual([
      'asset',
      'mint',
      'clawback',
    ]);
    expect(findGenericCopyTerms('The native XLM issuer')).toEqual(['XLM', 'native', 'issuer']);
    expect(
      findGenericCopyTerms('Does not implement OpenZeppelin AccessControl or Ownable')
    ).toEqual(['OpenZeppelin', 'AccessControl', 'Ownable']);
    expect(findGenericCopyTerms('This contract has no admin. There is nothing to manage.')).toEqual(
      []
    );
  });

  it('the tree-wide list catches the SF-2 additions', () => {
    expect(findBannedTerms('the XLM issuer and its trust line')).toEqual([
      'XLM (whole word)',
      'issuer',
      'trustline',
    ]);
    expect(findBannedTerms('const xlmBalance = 1; // flexlm')).toEqual([]);
  });
});

// =============================================================================
// SF-3 INV-14: the one-step admin transfer copy
// =============================================================================

const SAMPLE_ADMIN_NAMES = ['Admin', 'Vault Keeper', 'Keeper of the Keys', '', '   '];

/** Every string constants/admin-transfer.ts can put on screen, by export name. */
function adminTransferStrings(): Record<string, string> {
  const strings: Record<string, string> = {};
  for (const [name, value] of Object.entries(adminTransferCopy)) {
    if (typeof value === 'string') {
      strings[name] = value;
    } else if (typeof value === 'function') {
      const render = value as (adminName: string) => string;
      SAMPLE_ADMIN_NAMES.forEach((sample) => {
        strings[`${name}(${JSON.stringify(sample)})`] = render(sample);
      });
    } else if (value !== null && typeof value === 'object') {
      for (const [key, text] of Object.entries(value)) {
        if (typeof text === 'string') strings[`${name}.${key}`] = text;
      }
    }
  }
  return strings;
}

describe('SF-3 INV-14: the one-step transfer copy is the app\u2019s, generic, and names no ecosystem', () => {
  it('no string of constants/admin-transfer.ts holds a contract-specific word', () => {
    const strings = adminTransferStrings();
    // The walk really found the copy: titles, messages, both sentence builders
    expect(Object.keys(strings).length).toBeGreaterThan(20);
    expect(Object.keys(strings)).toEqual(
      expect.arrayContaining([
        'IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE',
        'IMMEDIATE_TRANSFER_ACKNOWLEDGMENT_LABEL',
        'ADMIN_TRANSFER_BLOCK_MESSAGES.not-admin',
        'ADMIN_TRANSFER_UNCONFIRMED_MESSAGE',
        'immediateAdminTransferWarning("Admin")',
        'adminTransferSuccessDescription("Admin")',
      ])
    );
    const violations = Object.entries(strings).flatMap(([name, value]) =>
      findGenericCopyTerms(value).map((term) => `${name}: ${term}`)
    );
    expect(violations).toEqual([]);
  });

  it('no string is empty', () => {
    for (const [name, value] of Object.entries(adminTransferStrings())) {
      expect(value.trim().length, name).toBeGreaterThan(0);
    }
  });

  it.each([
    ['an adapter name', 'Vault Keeper', 'Vault Keeper'],
    ['a name with spaces around it', '  Asset Admin  ', 'Asset Admin'],
    ['a blank name', '', ADMIN_ROLE_NAME],
    ['a whitespace name', '   ', ADMIN_ROLE_NAME],
    ['a very long name', 'K'.repeat(300), 'K'.repeat(300)],
    ['a markup-looking name', '<b>Admin</b>', '<b>Admin</b>'],
  ])(
    'the warning says immediate, nobody accepts, cannot be cancelled or reversed, for %s',
    (_, adminName, shown) => {
      const title = adminTransferCopy.IMMEDIATE_ADMIN_TRANSFER_WARNING_TITLE;
      const body = adminTransferCopy.immediateAdminTransferWarning(adminName);
      expect(title).toMatch(/immediate/i);
      expect(title).toMatch(/cannot be undone/i);
      expect(body).toContain(`becomes the ${shown} as soon as`);
      expect(body).toMatch(/nobody has to accept/i);
      expect(body).toMatch(/cannot be cancelled or reversed/i);
      expect(body).toMatch(/lost for good/i);
      expect(adminTransferCopy.adminTransferSuccessDescription(adminName)).toContain(shown);
    }
  );

  it('a non-string admin name falls back to the app\u2019s generic name and cannot remove the warning', () => {
    const notStrings: unknown[] = [null, undefined, 0, {}, [], () => 'x'];
    for (const value of notStrings) {
      const body = adminTransferCopy.immediateAdminTransferWarning(value as string);
      expect(body).toContain(`becomes the ${ADMIN_ROLE_NAME} as soon as`);
      expect(body).toMatch(/cannot be cancelled or reversed/i);
      expect(adminTransferCopy.adminTransferSuccessDescription(value as string)).toContain(
        ADMIN_ROLE_NAME
      );
    }
  });

  it('the unconfirmed copy says neither failed nor transferred', () => {
    const text = `${adminTransferCopy.ADMIN_TRANSFER_UNCONFIRMED_TITLE} ${adminTransferCopy.ADMIN_TRANSFER_UNCONFIRMED_MESSAGE}`;
    expect(text).toMatch(/submitted/i);
    expect(text).toMatch(/not confirm|could not confirm/i);
    expect(text).not.toMatch(/failed/i);
    expect(text).not.toMatch(/admin transferred|was transferred|succe/i);
  });

  it('the confirming copy does not say the admin was transferred', () => {
    const text = `${adminTransferCopy.ADMIN_TRANSFER_CONFIRMING_TITLE} ${adminTransferCopy.ADMIN_TRANSFER_CONFIRMING_DESCRIPTION}`;
    expect(text).toMatch(/submitted/i);
    expect(text).not.toMatch(/transferred|succe/i);
  });

  it('the matcher catches the SF-3 additions', () => {
    expect(findGenericCopyTerms('Enter the expiration ledger for set_admin on Soroban')).toEqual([
      'soroban',
      'set_admin',
      'ledger',
    ]);
    expect(findGenericCopyTerms('an EVM or Ethereum contract')).toEqual([
      'EVM (whole word)',
      'ethereum',
    ]);
    expect(findGenericCopyTerms('This transfer is immediate and cannot be undone')).toEqual([]);
  });
});
