/**
 * SF-3 (sac-admin-transfer): ImmediateTransferAcknowledgment.
 * INV-1 (warning and checkbox always present), INV-2 (the address in full), INV-9 (stateless:
 * the tick is a prop), INV-15 (text only), INV-31 (label, announced warning, disabled state).
 * (artifacts/001-sac-support/sf-3-sac-admin-transfer/03-invariants.md)
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  ImmediateTransferAcknowledgment,
  type ImmediateTransferAcknowledgmentProps,
} from '../ImmediateTransferAcknowledgment';

const LONG = 'GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37';
const HEX = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const LABEL = 'I have checked this address.';

function renderBlock(overrides: Partial<ImmediateTransferAcknowledgmentProps> = {}) {
  const onAcknowledgedChange = vi.fn();
  const props: ImmediateTransferAcknowledgmentProps = {
    title: 'This cannot be undone',
    description: 'The new address takes over at once.',
    addressLabel: 'New admin',
    address: LONG,
    acknowledgmentLabel: LABEL,
    acknowledged: false,
    onAcknowledgedChange,
    ...overrides,
  };
  const view = render(<ImmediateTransferAcknowledgment {...props} />);
  return { ...view, onAcknowledgedChange, props };
}

describe('INV-2: the address to acknowledge is shown in full', () => {
  it.each([
    ['56 characters', LONG],
    ['42 characters, mixed case', HEX],
    ['300 characters', 'K'.repeat(300)],
    ['with surrounding spaces, as typed', `  ${HEX} `],
  ])('%s: one element holds the exact string, wrapped and not truncated', (_, address) => {
    renderBlock({ address });
    const shown = screen.getByText((_content, element) => element?.textContent === address);
    expect(shown.textContent).toBe(address);
    expect(shown.childNodes).toHaveLength(1);
    expect(shown.className).toMatch(/break-all/);
    expect(shown.className).not.toMatch(/truncate|line-clamp|text-ellipsis|overflow-hidden/);
    expect(shown.getAttribute('title')).toBeNull();
  });

  it('no address: no address block, and the checkbox is disabled and unticked', () => {
    renderBlock({ address: null, acknowledged: true });
    expect(screen.queryByText('New admin')).toBeNull();
    const box = screen.getByRole('checkbox', { name: LABEL });
    expect(box).toBeDisabled();
    expect(box).not.toBeChecked();
  });

  it('the address block follows the prop in the same render', () => {
    const { rerender, props } = renderBlock({ address: LONG });
    expect(screen.getByText(LONG)).toBeInTheDocument();
    rerender(<ImmediateTransferAcknowledgment {...props} address={HEX} />);
    expect(screen.queryByText(LONG)).toBeNull();
    expect(screen.getByText(HEX)).toBeInTheDocument();
    rerender(<ImmediateTransferAcknowledgment {...props} address={null} />);
    expect(screen.queryByText(HEX)).toBeNull();
  });
});

describe('INV-1, INV-31: the warning and the acknowledgment reach every user', () => {
  it('the warning is announced, and its title and body are text', () => {
    renderBlock({ address: null });
    const warning = screen.getByText('This cannot be undone').closest('[aria-live]');
    expect(warning).not.toBeNull();
    expect(warning?.getAttribute('aria-live')).toBe('polite');
    expect(warning).toHaveTextContent('The new address takes over at once.');
    expect(warning?.querySelector('img')).toBeNull();
  });

  it('the warning and the checkbox are present before any address exists', () => {
    renderBlock({ address: null });
    expect(screen.getByText('This cannot be undone')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeInTheDocument();
  });

  it('the checkbox is named by its label, and clicking the label toggles it', () => {
    const { onAcknowledgedChange } = renderBlock();
    const box = screen.getByRole('checkbox', { name: LABEL });
    expect(box).not.toBeDisabled();
    fireEvent.click(screen.getByText(LABEL));
    expect(onAcknowledgedChange).toHaveBeenCalledTimes(1);
    expect(onAcknowledgedChange).toHaveBeenCalledWith(true);
  });

  it('clicking the ticked checkbox asks to untick', () => {
    const { onAcknowledgedChange } = renderBlock({ acknowledged: true });
    const box = screen.getByRole('checkbox', { name: LABEL });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(onAcknowledgedChange).toHaveBeenCalledWith(false);
  });

  it('the disabled checkbox does not report a change when clicked', () => {
    const { onAcknowledgedChange } = renderBlock({ address: null });
    fireEvent.click(screen.getByRole('checkbox', { name: LABEL }));
    fireEvent.click(screen.getByText(LABEL));
    expect(onAcknowledgedChange).not.toHaveBeenCalled();
  });
});

describe('INV-9: the component holds no state of its own', () => {
  it('a click does not tick it; only the prop does', () => {
    const { rerender, props } = renderBlock();
    const box = screen.getByRole('checkbox', { name: LABEL });
    fireEvent.click(box);
    expect(box).not.toBeChecked();
    rerender(<ImmediateTransferAcknowledgment {...props} acknowledged />);
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeChecked();
    rerender(<ImmediateTransferAcknowledgment {...props} acknowledged={false} />);
    expect(screen.getByRole('checkbox', { name: LABEL })).not.toBeChecked();
  });

  it('a tick does not survive the address going away', () => {
    const { rerender, props } = renderBlock({ acknowledged: true });
    expect(screen.getByRole('checkbox', { name: LABEL })).toBeChecked();
    rerender(<ImmediateTransferAcknowledgment {...props} acknowledged address={null} />);
    expect(screen.getByRole('checkbox', { name: LABEL })).not.toBeChecked();
  });
});

describe('INV-15: every string is rendered as text', () => {
  it('markup-looking title, description, labels and address stay literal', () => {
    const markup = '<img src=x onerror=alert(1)>';
    const { container } = renderBlock({
      title: `${markup} title`,
      description: `${markup} body`,
      addressLabel: `${markup} label`,
      address: `${markup} address`,
      acknowledgmentLabel: `${markup} ack`,
    });
    for (const suffix of ['title', 'body', 'label', 'address', 'ack']) {
      expect(screen.getByText(`${markup} ${suffix}`)).toBeInTheDocument();
    }
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
  });
});
