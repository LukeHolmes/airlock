/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

import type { AirlockIpcApi } from '../shared/ipc.js';
import type { ComponentType } from 'react';

describe('AirlockApp receipt key notice', () => {
  let AirlockApp: ComponentType;
  afterEach(() => {
    cleanup();
    delete (window as unknown as { airlock?: AirlockIpcApi }).airlock;
  });

  beforeEach(async () => {
    vi.resetModules();
    const ipc = {
      getReadiness: vi.fn().mockResolvedValue({
        canStartSession: true,
        docker: { available: true },
        sandboxImage: { available: true },
      }),
      getReceiptKeyStatus: vi.fn().mockResolvedValue({
        protectionLevel: 'file-0600',
        warning:
          'OS secret storage is unavailable. The receipt signing key is stored on disk with mode 600 only.',
      }),
      installCrashTrap: vi.fn().mockResolvedValue(undefined),
      onSessionStarted: vi.fn(() => () => {}),
      onSessionEnded: vi.fn(() => () => {}),
      onSessionError: vi.fn(() => () => {}),
      onOpenFile: vi.fn(() => () => {}),
      onSandboxSetupProgress: vi.fn(() => () => {}),
      ensureSandboxImage: vi.fn().mockResolvedValue({ outcome: 'already_available' }),
    } as unknown as AirlockIpcApi;

    window.airlock = ipc;
    AirlockApp = (await import('./AirlockApp.js')).default;
  });

  test('shows dismissible warning below header without overlapping receipt toolbar', async () => {
    render(<AirlockApp />);

    await waitFor(() => {
      expect(screen.getByTestId('receipt-key-warning-bar')).toBeTruthy();
    });
    expect(screen.getByTestId('receipt-toolbar')).toBeTruthy();
    expect(screen.queryByTestId('receipt-key-warning')).toBeNull();
  });
});
