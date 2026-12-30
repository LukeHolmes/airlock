import type { BrowserWindow } from 'electron';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SIGNAL_FILE = '/tmp/airlock-demo-capture-out';
const CTL_FILE = '/tmp/airlock-demo-ctl.json';
const CTL_RESULT = '/tmp/airlock-demo-ctl.result';

const TEST_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export type DemoCaptureHost = {
  openFile(filePath: string): void;
};

export function isDemoCaptureEnabled(): boolean {
  return process.env.AIRLOCK_DEMO_CAPTURE === '1';
}

let demoHost: DemoCaptureHost | null = null;

export function registerDemoCaptureHost(host: DemoCaptureHost | null): void {
  demoHost = host;
}

export function attachDemoCaptureDiagnostics(window: BrowserWindow): void {
  if (!isDemoCaptureEnabled()) return;

  const wc = window.webContents;
  wc.on('console-message', (_event, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(
      `[renderer] did-fail-load code=${errorCode} desc=${errorDescription} url=${validatedURL}`,
    );
  });
  wc.on('render-process-gone', (_event, details) => {
    console.error(
      `[renderer] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`,
    );
  });
  wc.on('did-finish-load', () => {
    console.log(`[renderer] did-finish-load url=${wc.getURL()}`);
  });
}

function assertTestId(testId: string): void {
  if (!TEST_ID_PATTERN.test(testId)) {
    throw new Error(`Invalid demo testId: ${testId}`);
  }
}

async function isTestIdVisible(window: BrowserWindow, testId: string): Promise<boolean> {
  assertTestId(testId);
  const idLiteral = JSON.stringify(testId);
  return window.webContents.executeJavaScript(
    `(function (testId) {
      const el = document.querySelector('[data-testid="' + testId + '"]');
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return false;
      return true;
    })(${idLiteral})`,
    true,
  );
}

async function clickTestId(window: BrowserWindow, testId: string): Promise<void> {
  assertTestId(testId);
  const idLiteral = JSON.stringify(testId);
  const ok = await window.webContents.executeJavaScript(
    `(function (testId) {
      const el = document.querySelector('[data-testid="' + testId + '"]');
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    })(${idLiteral})`,
    true,
  );
  if (!ok) {
    throw new Error(`demo click: element not found [data-testid="${testId}"]`);
  }
}

async function writeCapture(window: BrowserWindow, outPath: string): Promise<void> {
  await mkdir(path.dirname(outPath), { recursive: true });
  const image = await window.webContents.capturePage();
  const png = image.toPNG();
  await writeFile(outPath, png);
  const { size } = await import('node:fs/promises').then((fs) => fs.stat(outPath));
  console.log(`[demo-capture] Wrote ${outPath} (${size} bytes)`);
}

type DemoCtlCommand =
  | { cmd: 'capture'; path: string }
  | { cmd: 'click'; testId: string }
  | { cmd: 'waitFor'; testId: string; timeoutMs?: number }
  | { cmd: 'openFile'; path: string }
  | { cmd: 'isVisible'; testId: string };

async function runCtlCommand(
  window: BrowserWindow,
  command: DemoCtlCommand,
): Promise<Record<string, unknown>> {
  switch (command.cmd) {
    case 'capture':
      await writeCapture(window, command.path);
      return { ok: true };
    case 'click':
      await clickTestId(window, command.testId);
      return { ok: true };
    case 'isVisible': {
      const visible = await isTestIdVisible(window, command.testId);
      return { ok: true, visible };
    }
    case 'openFile': {
      if (!demoHost) throw new Error('demo openFile: host not registered');
      demoHost.openFile(command.path);
      return { ok: true };
    }
    case 'waitFor': {
      const timeoutMs = command.timeoutMs ?? 120_000;
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        if (await isTestIdVisible(window, command.testId)) {
          return { ok: true, elapsedMs: Date.now() - started };
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(
        `demo waitFor timed out (${timeoutMs}ms) for [data-testid="${command.testId}"]`,
      );
    }
    default:
      throw new Error('Unknown demo command');
  }
}

async function writeCtlResult(payload: Record<string, unknown>): Promise<void> {
  await writeFile(CTL_RESULT, `${JSON.stringify(payload)}\n`, 'utf8');
}

export function installDemoCaptureSignalHandler(getWindow: () => BrowserWindow | null): void {
  if (!isDemoCaptureEnabled()) return;

  const captureFromSignalFile = (): void => {
    void (async () => {
      const window = getWindow();
      if (!window) {
        console.error('[demo-capture] SIGUSR1: no main window');
        return;
      }
      let outPath: string;
      try {
        outPath = (await readFile(SIGNAL_FILE, 'utf8')).trim();
      } catch {
        console.error('[demo-capture] SIGUSR1: missing signal file', SIGNAL_FILE);
        return;
      }
      if (!outPath) return;
      await writeCapture(window, outPath);
    })().catch((err) => {
      console.error('[demo-capture] SIGUSR1 capture failed', err);
    });
  };

  const runCtlFromFile = (): void => {
    void (async () => {
      const window = getWindow();
      if (!window) {
        await writeCtlResult({ ok: false, error: 'no main window' });
        return;
      }
      let raw: string;
      try {
        raw = (await readFile(CTL_FILE, 'utf8')).trim();
      } catch {
        await writeCtlResult({ ok: false, error: 'missing ctl file' });
        return;
      }
      try {
        await unlink(CTL_RESULT).catch(() => undefined);
        const command = JSON.parse(raw) as DemoCtlCommand;
        const result = await runCtlCommand(window, command);
        await writeCtlResult(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[demo-capture] SIGUSR2 command failed', message);
        await writeCtlResult({ ok: false, error: message });
      }
    })();
  };

  process.on('SIGUSR1', captureFromSignalFile);
  process.on('SIGUSR2', runCtlFromFile);
}

export function scheduleDemoCapture(
  getWindow: () => BrowserWindow | null,
  outPath: string,
  delayMs: number,
): void {
  if (!isDemoCaptureEnabled()) return;
  setTimeout(() => {
    const window = getWindow();
    if (!window) return;
    void writeCapture(window, outPath).catch((err) => {
      console.error(`[demo-capture] scheduled capture failed for ${outPath}`, err);
    });
  }, delayMs);
}

export function demoCaptureDir(): string | undefined {
  return process.env.AIRLOCK_DEMO_CAPTURE_DIR;
}

/** Exported for unit tests (paths are fixed demo-runner contract). */
export const demoCapturePaths = {
  signalFile: SIGNAL_FILE,
  ctlFile: CTL_FILE,
  ctlResult: CTL_RESULT,
} as const;
