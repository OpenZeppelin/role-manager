/**
 * SF-3 (sac-admin-transfer): source checks that no runtime test can make.
 * INV-8 (the mode and the action are derived in one place), INV-13 (no SF-3 code reads the
 * ecosystem or an address format), INV-15 (no outside string reaches the DOM as markup).
 * The word lists for the copy live in ecosystem-agnostic-source.test.ts (INV-14).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A string, not `new URL(...)`: the DOM test environment replaces the global URL class.
const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file SF-3 added or edited (04-code-draft.md, Modules). */
const SF3_FILES = [
  'utils/admin-transfer.ts',
  'constants/admin-transfer.ts',
  'components/Shared/ImmediateTransferAcknowledgment.tsx',
  'components/Shared/TransferRoleButton.tsx',
  'components/Admin/TransferAdminDialog.tsx',
  'components/Roles/AccountRow.tsx',
  'components/Roles/RoleDetails.tsx',
  'hooks/useAdminTransferDialog.ts',
  'hooks/useRolesPageData.ts',
  'pages/Roles.tsx',
] as const;

function read(relPath: string): string {
  return readFileSync(join(SRC_DIR, ...relPath.split('/')), 'utf8');
}

/** Source without comments, so a doc comment that names a rule is not a use of it. */
function code(relPath: string): string {
  return read(relPath)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : listSourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [full] : [];
  });
}

function filesCalling(functionName: string): string[] {
  const call = new RegExp(`\\b${functionName}\\s*\\(`);
  return listSourceFiles(SRC_DIR)
    .map((file) => relative(SRC_DIR, file).split(sep).join('/'))
    .filter((rel) => call.test(code(rel)))
    .sort();
}

describe('INV-8: one derivation of the transfer mode and the action', () => {
  it.each(['getAdminTransferMode', 'getAdminTransferAction'])(
    '%s is called from useRolesPageData.ts only',
    (name) => {
      // The defining module matches too: `export function name(`
      expect(filesCalling(name)).toEqual(['hooks/useRolesPageData.ts', 'utils/admin-transfer.ts']);
      const calls = code('hooks/useRolesPageData.ts').match(new RegExp(`\\b${name}\\s*\\(`, 'g'));
      expect(calls).toHaveLength(1);
    }
  );

  it('the row, the role panel and the dialog do not read capabilities to decide again', () => {
    for (const file of [
      'components/Roles/AccountRow.tsx',
      'components/Shared/TransferRoleButton.tsx',
      'components/Shared/ImmediateTransferAcknowledgment.tsx',
      'components/Admin/TransferAdminDialog.tsx',
      'hooks/useAdminTransferDialog.ts',
    ]) {
      expect(code(file), file).not.toMatch(
        /hasOneStepAdminTransfer|hasTwoStepAdmin|hasSingleAdmin/
      );
    }
  });

  it('the submission guard and the read-back verdict are used by the dialog hook only', () => {
    expect(filesCalling('validateOneStepSubmission')).toEqual([
      'hooks/useAdminTransferDialog.ts',
      'utils/admin-transfer.ts',
    ]);
    expect(filesCalling('evaluateAdminReadBack')).toEqual([
      'hooks/useAdminTransferDialog.ts',
      'utils/admin-transfer.ts',
    ]);
  });
});

describe('INV-13: no SF-3 code decides by ecosystem or address format', () => {
  const ECOSYSTEM_READ = /\.ecosystem\b|\becosystem\s*[=!]==/g;

  it('the rules, the copy, the acknowledgment, the button, the row, the hook and the page hook never read the ecosystem', () => {
    for (const file of SF3_FILES) {
      if (file === 'components/Admin/TransferAdminDialog.tsx') continue;
      expect(code(file).match(ECOSYSTEM_READ), file).toBeNull();
    }
  });

  it('the dialog reads the ecosystem only to look up the address field’s placeholder', () => {
    // Known and reported (05-tests.md, Dev Notes): the one-step form copies the two-step form's
    // placeholder lookup. It picks an example string for an empty input; it does not decide
    // whether or how a transfer is offered. Any other read fails this test.
    const lines = code('components/Admin/TransferAdminDialog.tsx')
      .split('\n')
      .filter((line) => ECOSYSTEM_READ.test(line) || /\.ecosystem\b/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toMatch(
        /getEcosystemMetadata\(runtime\.networkConfig\.ecosystem\)\?\.addressExample/
      );
    }
  });

  it('no SF-3 file tests an address prefix or length, or compares a label’s content', () => {
    for (const file of SF3_FILES) {
      const source = code(file);
      expect(source, file).not.toMatch(/startsWith\(\s*['"](0x|G|C)['"]/);
      expect(source, file).not.toMatch(/\.length\s*[=!]==?\s*(40|42|56)\b/);
      expect(source, file).not.toMatch(/labels\??\.(contractType|features)/);
      expect(source, file).not.toMatch(/(?<!typeof )(contractType|adminName)\s*[=!]==?\s*['"`]/);
    }
  });

  it('the rule module imports nothing but types and the app’s copy', () => {
    const imports = read('utils/admin-transfer.ts').match(/^import .*$/gm) ?? [];
    expect(imports).toEqual([
      "import type { AccessControlCapabilities, ExpirationMetadata } from '@openzeppelin/ui-types';",
      "import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../constants/admin-transfer';",
    ]);
  });
});

describe('INV-15: outside strings reach the DOM as text only', () => {
  it('no SF-3 file uses dangerouslySetInnerHTML or innerHTML', () => {
    for (const file of SF3_FILES) {
      expect(code(file), file).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    }
  });

  it('the dialog’s only href comes from createGetTransactionUrl', () => {
    const dialog = code('components/Admin/TransferAdminDialog.tsx');
    expect(dialog.match(/href=/g)).toHaveLength(1);
    expect(dialog).toMatch(/href=\{transactionUrl\}/);
    expect(dialog).toMatch(/createGetTransactionUrl\(runtime\)\(transactionId\)/);
  });
});
