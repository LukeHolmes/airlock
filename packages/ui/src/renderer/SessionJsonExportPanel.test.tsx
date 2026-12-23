/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import SessionJsonExportPanel from './SessionJsonExportPanel.js';

describe('SessionJsonExportPanel', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  test('calls export handler and shows saved path message', async () => {
    const onExport = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <SessionJsonExportPanel isExporting={false} exportMessage={null} onExport={onExport} />,
    );

    fireEvent.click(screen.getByTestId('export-session-json'));
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1));

    rerender(
      <SessionJsonExportPanel
        isExporting={false}
        exportMessage="Saved to /tmp/airlock-session.json"
        onExport={onExport}
      />,
    );
    expect(screen.getByTestId('session-json-export-message').textContent).toContain(
      '/tmp/airlock-session.json',
    );
  });

  test('disables export while busy', () => {
    render(<SessionJsonExportPanel isExporting exportMessage={null} onExport={() => {}} />);
    expect(screen.getByTestId('export-session-json').hasAttribute('disabled')).toBe(true);
  });
});
