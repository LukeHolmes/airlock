import type { BrowserWindow } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SIGNAL_FILE = '/tmp/airlock-demo-capture-out';

export function isDemoCaptureEnabled(): boolean {
  return process.env.AIRLOCK_DEMO_CAPTURE === '1';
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

async function writeCapture(window: BrowserWindow, outPath: string): Promise<void> {
  await mkdir(path.dirname(outPath), { recursive: true });
  const image = await window.webContents.capturePage();
  const png = image.toPNG();
  await writeFile(outPath, png);
  const { size } = await import('node:fs/promises').then((fs) => fs.stat(outPath));
  console.log(`[demo-capture] Wrote ${outPath} (${size} bytes)`);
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

  process.on('SIGUSR1', captureFromSignalFile);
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
