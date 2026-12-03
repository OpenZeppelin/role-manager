/**
 * SF-3 (sac-admin-transfer): TransferRoleButton's disabled reason.
 * INV-3 (the reason is visible text), INV-15 (text only), INV-16 (without a reason the markup
 * is the single button it was before SF-3), INV-31 (aria-describedby, exposed disabled state).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TransferRoleButton } from '../TransferRoleButton';

const REASON = 'Only the current admin can transfer.';

describe('INV-3, INV-31: a disabled button says why, without hover or focus', () => {
  it('the reason is visible text, linked to the button as its description', () => {
    const onClick = vi.fn();
    render(
      <TransferRoleButton
        roleType="admin"
        roleLabel="Admin"
        onClick={onClick}
        disabled
        disabledReason={REASON}
      />
    );
    const button = screen.getByRole('button', { name: 'Transfer Admin' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(REASON);
    const text = screen.getByText(REASON);
    expect(text.tagName).toBe('P');
    expect(text.getAttribute('role')).not.toBe('tooltip');
    expect(text).toBeVisible();
    expect(button.getAttribute('title')).toBeNull();
  });

  it('activating the disabled button by mouse or keyboard does nothing', () => {
    const onClick = vi.fn();
    render(
      <TransferRoleButton roleType="admin" onClick={onClick} disabled disabledReason={REASON} />
    );
    const button = screen.getByRole('button');
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyUp(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyUp(button, { key: ' ' });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('two buttons on one page get different description ids', () => {
    render(
      <>
        <TransferRoleButton
          roleType="admin"
          onClick={() => undefined}
          disabled
          disabledReason="A"
        />
        <TransferRoleButton
          roleType="admin"
          onClick={() => undefined}
          disabled
          disabledReason="B"
        />
      </>
    );
    const [first, second] = screen.getAllByRole('button');
    expect(first).toHaveAccessibleDescription('A');
    expect(second).toHaveAccessibleDescription('B');
    expect(first.getAttribute('aria-describedby')).not.toBe(
      second.getAttribute('aria-describedby')
    );
  });

  it('the reason is ignored while the button is enabled', () => {
    render(
      <TransferRoleButton roleType="admin" onClick={() => undefined} disabledReason={REASON} />
    );
    expect(screen.queryByText(REASON)).toBeNull();
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-describedby');
  });

  it('INV-15: a markup-looking reason is text', () => {
    const reason = '<img src=x onerror=alert(1)>';
    const { container } = render(
      <TransferRoleButton
        roleType="admin"
        onClick={() => undefined}
        disabled
        disabledReason={reason}
      />
    );
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('INV-16: without a reason the button is what it was before SF-3', () => {
  it.each([
    ['enabled', false, undefined],
    ['disabled, no reason', true, undefined],
    ['disabled, blank reason', true, ''],
  ])('%s: a single button with no wrapper and no reason text', (_, disabled, disabledReason) => {
    const { container } = render(
      <TransferRoleButton
        roleType="admin"
        onClick={() => undefined}
        disabled={disabled}
        disabledReason={disabledReason}
      />
    );
    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild?.tagName).toBe('BUTTON');
    expect(container.querySelector('p')).toBeNull();
    expect(container.firstElementChild).not.toHaveAttribute('aria-describedby');
  });

  it('the two-step admin button keeps its name, label and click', () => {
    const onClick = vi.fn();
    render(<TransferRoleButton roleType="admin" onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Transfer Admin Role' });
    expect(button).toHaveTextContent('Transfer Admin Role');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('the ownership button keeps its name', () => {
    render(<TransferRoleButton onClick={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Transfer Ownership' })).toBeInTheDocument();
  });
});
