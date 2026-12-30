/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import ReceiptKeyWarningBar from './ReceiptKeyWarningBar.js';

describe('ReceiptKeyWarningBar', () => {
  afterEach(() => cleanup());

  test('renders full message and dismiss hides the bar via callback', () => {
    const onDismiss = vi.fn();
    const message =
      'OS secret storage is unavailable. The receipt signing key is stored on disk with mode 600 only.';

    const { container } = render(<ReceiptKeyWarningBar message={message} onDismiss={onDismiss} />);

    expect(screen.getByTestId('receipt-key-warning-bar')).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    const bar = screen.getByTestId('receipt-key-warning-bar');
    expect(bar.querySelector('p')?.className).toContain('flex-1');
    expect(container.querySelector('[data-testid="receipt-verify"]')).toBeNull();

    fireEvent.click(screen.getByTestId('receipt-key-warning-dismiss'));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
