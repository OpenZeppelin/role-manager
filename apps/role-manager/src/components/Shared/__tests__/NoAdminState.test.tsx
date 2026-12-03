/**
 * SF-2 (sac-admin-views): NoAdminState.
 * INV-4 (one true sentence, then the adapter's notes, nothing to press), INV-15 (malformed
 * notes), INV-18 (adapter text rendered as text).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NATIVE_ASSET_NOTE } from '../../../__tests__/fixtures/capabilities';
import { NO_ADMIN_DESCRIPTION, NO_ADMIN_TITLE } from '../../../constants/roles';
import { NoAdminState } from '../NoAdminState';

function paragraphs(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('p')).map((p) => p.textContent ?? '');
}

afterEach(() => vi.restoreAllMocks());

describe('INV-4: NoAdminState', () => {
  it('with no notes: the title and the app sentence only, and nothing to press', () => {
    const { container } = render(<NoAdminState />);
    expect(screen.getByRole('heading', { name: NO_ADMIN_TITLE })).toBeInTheDocument();
    expect(paragraphs(container)).toEqual([NO_ADMIN_DESCRIPTION]);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('one note follows the app sentence', () => {
    const { container } = render(<NoAdminState notes={[NATIVE_ASSET_NOTE]} />);
    expect(paragraphs(container)).toEqual([NO_ADMIN_DESCRIPTION, NATIVE_ASSET_NOTE]);
  });

  it('several notes keep the adapter’s order and text', () => {
    const { container } = render(<NoAdminState notes={['Second  spaced ', 'first', 'THIRD']} />);
    expect(paragraphs(container)).toEqual([
      NO_ADMIN_DESCRIPTION,
      'Second  spaced ',
      'first',
      'THIRD',
    ]);
  });

  it('blank entries are dropped', () => {
    const { container } = render(<NoAdminState notes={['', '   ', 'kept']} />);
    expect(paragraphs(container)).toEqual([NO_ADMIN_DESCRIPTION, 'kept']);
  });

  it('two equal notes both render, with no duplicate-key warning', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { container } = render(<NoAdminState notes={['same', 'same']} />);
    expect(paragraphs(container)).toEqual([NO_ADMIN_DESCRIPTION, 'same', 'same']);
    expect(errorSpy.mock.calls.flat().join(' ')).not.toMatch(/same key/i);
  });
});

describe('INV-15: malformed notes', () => {
  it.each([
    ['a string', 'not an array'],
    ['an object', { 0: 'x' }],
    ['null', null],
    ['an array with non-strings', [42, null, { a: 1 }, 'kept']],
  ])('notes as %s render without throwing', (_, notes) => {
    const raw: readonly string[] = JSON.parse(JSON.stringify(notes ?? null)) ?? undefined;
    const { container } = render(<NoAdminState notes={raw} />);
    const expected = Array.isArray(notes) ? [NO_ADMIN_DESCRIPTION, 'kept'] : [NO_ADMIN_DESCRIPTION];
    expect(paragraphs(container)).toEqual(expected);
  });
});

describe('INV-18: adapter text is rendered as text', () => {
  it('a markup-looking note shows its characters and creates no element', () => {
    const note = '<img src=x onerror="alert(1)"><b>bold</b>';
    const { container } = render(<NoAdminState notes={[note]} />);
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });
});
