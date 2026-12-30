import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

describe('demoWindowCapture production guard', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = env;
    vi.restoreAllMocks();
  });

  test('isDemoCaptureEnabled is false unless AIRLOCK_DEMO_CAPTURE=1', async () => {
    delete process.env.AIRLOCK_DEMO_CAPTURE;
    const mod = await import('./demoWindowCapture.js');
    expect(mod.isDemoCaptureEnabled()).toBe(false);

    process.env.AIRLOCK_DEMO_CAPTURE = '0';
    vi.resetModules();
    const mod2 = await import('./demoWindowCapture.js');
    expect(mod2.isDemoCaptureEnabled()).toBe(false);

    process.env.AIRLOCK_DEMO_CAPTURE = '1';
    vi.resetModules();
    const mod3 = await import('./demoWindowCapture.js');
    expect(mod3.isDemoCaptureEnabled()).toBe(true);
  });

  test('installDemoCaptureSignalHandler does not register SIGUSR handlers when disabled', async () => {
    delete process.env.AIRLOCK_DEMO_CAPTURE;
    vi.resetModules();
    const on = vi.spyOn(process, 'on');
    const mod = await import('./demoWindowCapture.js');
    mod.installDemoCaptureSignalHandler(() => null);
    const signals = on.mock.calls.map((call) => call[0]);
    expect(signals).not.toContain('SIGUSR1');
    expect(signals).not.toContain('SIGUSR2');
  });

  test('registerDemoCaptureHost is only meaningful when demo capture is enabled at runtime', async () => {
    delete process.env.AIRLOCK_DEMO_CAPTURE;
    vi.resetModules();
    const mod = await import('./demoWindowCapture.js');
    expect(mod.isDemoCaptureEnabled()).toBe(false);
    mod.registerDemoCaptureHost({ openFile: () => {} });
    mod.registerDemoCaptureHost(null);
  });
});
