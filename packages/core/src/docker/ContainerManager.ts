/**
 * ContainerManager — dockerode lifecycle manager for Airlock
 *
 * Runtime isolation model (cap-drop, seccomp, read-only root, network policy):
 * - Internal bridge network when VNC is published (no external egress)
 * - NetworkMode: 'none' when no VNC port is needed
 * - CapDrop: ['ALL'] (drop all capabilities)
 * - SecurityOpt: ['no-new-privileges', 'seccomp=<profile>']
 * - Read-only bind mounts for input files
 * - Non-root container user
 *
 * Violent garbage collection: if the main process crashes, all containers
 * in the session registry are synchronously force-killed.
 */

import { execFile, execSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

import Dockerode from 'dockerode';

const execFileAsync = promisify(execFile);
import { getSharedDockerClient } from './engineClient.js';
import { log } from '../debug/logger.js';
import {
  MANAGED_LABEL,
  OWNER_PID_LABEL,
  forceDestroyContainerId,
  reclaimStaleManagedContainers,
  destroyManagedContainersForOwner,
  listManagedAirlockContainers,
  MAX_MANAGED_CLEANUP,
} from './containerLifecycle.js';
import { buildAirlockHostConfig } from './containerHostConfig.js';
import { createSessionInternalNetwork, removeSessionInternalNetwork } from './sessionNetwork.js';
import { isUserBridgeIccSupported } from './dockerIcc.js';
import { startHostVncProxy, type HostVncProxy } from './hostVncProxy.js';
import { createVncRelay } from './vncRelay.js';

const VNC_CONTAINER_PORT = '6901/tcp';

function getDocker(): Dockerode {
  return getSharedDockerClient();
}

async function ensureImageExists(docker: Dockerode, image: string): Promise<void> {
  try {
    await docker.getImage(image).inspect();
  } catch {
    throw new Error(`Sandbox image "${image}" not found. Build it with: pnpm sandbox:build`);
  }
}

/**
 * Container configuration with security hardening.
 */
export interface AirlockContainerConfig {
  /** Container image to run (e.g., "airlock/sandbox:latest") */
  image: string;
  /** Human-readable name for this container instance */
  name: string;
  /** Command override — omit to use image default (supervisord entrypoint) */
  cmd?: string[];
  /** Environment variables */
  env?: Record<string, string>;
  /** Read-only file mounts: hostPath -> containerPath */
  mounts?: Array<{
    hostPath: string;
    containerPath: string;
    readOnly: boolean;
  }>;
  /** Writable tmpfs directories for /tmp, /var/tmp, etc. */
  tmpfs?: Record<string, string>;
  /** Working directory inside container */
  workingDir?: string;
  /** User to run as (default: non-root) */
  user?: string;
  /** Enable debug mode for gVisor/runsc */
  debug?: boolean;
  /** Publish KasmVNC port to a random host port on 127.0.0.1 */
  publishVnc?: boolean;
  /** Network access mode — isolated (default) or enabled (bridge with egress) */
  networkMode?: 'isolated' | 'enabled';
}

/**
 * Active container session record.
 */
export interface ContainerSession {
  id: string;
  name: string;
  createdAt: Date;
  config: AirlockContainerConfig;
  sandboxImageRef: string;
  sandboxImageDigest: string;
  /** Base VNC URL on the host, e.g. http://127.0.0.1:32784 */
  vncUrl?: string;
  /** Full KasmVNC client page URL */
  vncPageUrl?: string;
  /** socat relay container id (file / isolated VNC sessions) */
  vncRelayContainerId?: string;
  /** Host docker-exec TCP proxy when bridge ICC is unavailable */
  vncHostProxy?: HostVncProxy;
  /** How VNC reaches the host (for audits / hardening) */
  vncProxyMode?: 'relay' | 'host-exec';
  /** Per-session internal Docker network name */
  sessionNetworkName?: string;
}

/**
 * Registry of all active container sessions.
 * Used for violent garbage collection on crash.
 */
class ContainerRegistry {
  private sessions: Map<string, ContainerSession> = new Map();

  register(session: ContainerSession): void {
    this.sessions.set(session.id, session);
  }

  unregister(id: string): void {
    this.sessions.delete(id);
  }

  getAll(): ContainerSession[] {
    return Array.from(this.sessions.values());
  }

  get(id: string): ContainerSession | undefined {
    return this.sessions.get(id);
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  size(): number {
    return this.sessions.size;
  }
}

// Global registry for tracking active containers
const registry = new ContainerRegistry();

// Track if crash trap is already installed to avoid duplicate handlers
let crashTrapInstalled = false;

/**
 * Install the violent garbage collection crash trap.
 *
 * If the Electron main process crashes, exits, or is force-quit,
 * this trap fires and issues synchronous docker kill + rm against
 * all containers in the registry.
 *
 * Must be called once at application startup.
 */
export function installCrashTrap(): void {
  if (crashTrapInstalled) {
    return;
  }
  crashTrapInstalled = true;

  process.on('uncaughtException', (err: Error) => {
    console.error('[airlock] Uncaught exception — initiating violent GC');
    console.error(err);
    violentGarbageCollect();
    throw err;
  });

  process.on('unhandledRejection', (reason: unknown) => {
    console.error('[airlock] Unhandled rejection — initiating violent GC');
    console.error(reason);
    violentGarbageCollect();
    throw reason;
  });

  process.on('beforeExit', () => {
    console.error('[airlock] beforeExit — initiating violent GC');
    violentGarbageCollect();
  });

  process.on('SIGTERM', () => {
    console.error('[airlock] SIGTERM received — initiating violent GC');
    violentGarbageCollect();
    process.exit(0);
  });

  process.on('SIGINT', () => {
    console.error('[airlock] SIGINT received — initiating violent GC');
    violentGarbageCollect();
    process.exit(0);
  });
}

/**
 * Violent garbage collection: synchronously kill and remove all
 * containers in the session registry.
 */
function violentGarbageCollectManagedSync(ownerPid: number): void {
  try {
    const output = execSync(
      `docker ps -aq --filter label=${MANAGED_LABEL}=true --filter label=${OWNER_PID_LABEL}=${ownerPid}`,
      { encoding: 'utf8', timeout: 5000 },
    )
      .trim()
      .split('\n')
      .filter(Boolean);

    for (const id of output.slice(0, MAX_MANAGED_CLEANUP)) {
      try {
        execSync(`docker rm -f ${id} 2>/dev/null`, { timeout: 5000 });
        registry.unregister(id);
      } catch {
        // ignore per-container failures
      }
    }
  } catch {
    // Docker unavailable or CLI error — registry-only GC still ran below
  }
}

export function violentGarbageCollect(): void {
  const sessions = registry.getAll();

  log('ERROR', 'Violent garbage collection triggered', {
    eventName: 'container.gc.triggered',
    phase: 'destroy',
    containerCount: sessions.length,
  });

  for (const session of sessions) {
    try {
      try {
        execSync(`docker kill ${session.id} 2>/dev/null`, { timeout: 5000 });
      } catch {
        // Ignore errors — container may already be dead
      }

      try {
        execSync(`docker rm -f ${session.id} 2>/dev/null`, { timeout: 5000 });
      } catch {
        // Ignore errors — container may already be removed
      }

      registry.unregister(session.id);
      log('INFO', 'Violent GC destroyed container', {
        eventName: 'container.gc.removed',
        phase: 'destroy',
        sessionId: session.id,
        containerId: session.id,
        port: parseHostPort(session.vncUrl),
      });
    } catch (e) {
      log('ERROR', 'Violent GC failed to destroy container', {
        eventName: 'container.gc.failed',
        phase: 'destroy',
        sessionId: session.id,
        containerId: session.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  violentGarbageCollectManagedSync(process.pid);
}

function usesInternalSessionNetwork(config: AirlockContainerConfig): boolean {
  return config.publishVnc === true && config.networkMode !== 'enabled';
}

function parseHostPort(vncUrl?: string): number | undefined {
  if (!vncUrl) {
    return undefined;
  }

  try {
    const port = Number(new URL(vncUrl).port);
    return Number.isFinite(port) ? port : undefined;
  } catch {
    return undefined;
  }
}

function resolveVncUrls(info: Dockerode.ContainerInspectInfo): {
  vncUrl?: string;
  vncPageUrl?: string;
} {
  const bindings = info.NetworkSettings.Ports?.[VNC_CONTAINER_PORT];
  const hostPort = bindings?.[0]?.HostPort;
  if (!hostPort) {
    return {};
  }

  const vncUrl = `http://127.0.0.1:${hostPort}`;
  const vncPageUrl = `${vncUrl}/vnc.html?autoconnect=true&resize=scale`;
  return { vncUrl, vncPageUrl };
}

function probeLocalHttpOk(url: string, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      const code = res.statusCode ?? 0;
      resolve(code >= 200 && code < 400);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

async function waitForSandboxVncListen(
  container: Dockerode.Container,
  timeoutMs = 90_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const containerId = container.id;
  while (Date.now() < deadline) {
    try {
      await execFileAsync('docker', [
        'exec',
        containerId,
        'wget',
        '-q',
        '-O',
        '/dev/null',
        '--timeout=2',
        'http://127.0.0.1:6901/',
      ]);
      return;
    } catch {
      // container may still be starting
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Sandbox KasmVNC did not listen on :6901 within ${timeoutMs}ms`);
}

async function waitForVncReady(
  container: Dockerode.Container,
  timeoutMs = 15000,
): Promise<{ vncUrl?: string; vncPageUrl?: string }> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const info = await container.inspect();
    const urls = resolveVncUrls(info);

    if (urls.vncUrl) {
      const ready = await probeLocalHttpOk(urls.vncUrl);
      if (ready) {
        return urls;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const info = await container.inspect();
  const urls = resolveVncUrls(info);
  if (urls.vncUrl) {
    const ready = await probeLocalHttpOk(urls.vncUrl, 3000);
    if (ready) {
      return urls;
    }
  }

  throw new Error(`VNC did not become ready within ${timeoutMs}ms`);
}

function buildBinds(config: AirlockContainerConfig): string[] {
  return (config.mounts ?? []).map((m) => {
    const roFlag = m.readOnly ? ':ro' : '';
    return `${m.hostPath}:${m.containerPath}${roFlag}`;
  });
}

/**
 * Create and start a hardened Airlock container.
 *
 * Uses the image default CMD (supervisord) unless cmd is explicitly provided.
 * Registers the session for violent GC on main-process crash.
 */
export async function createContainer(config: AirlockContainerConfig): Promise<ContainerSession> {
  const docker = getDocker();

  log('INFO', 'createContainer start', {
    eventName: 'container.create.start',
    phase: 'create',
    sessionId: config.name,
    containerName: config.name,
  });

  await ensureImageExists(docker, config.image);

  const imageInspect = await docker.getImage(config.image).inspect();
  const sandboxImageDigest =
    imageInspect.RepoDigests?.[0] ??
    (typeof imageInspect.Id === 'string' && imageInspect.Id.startsWith('sha256:')
      ? imageInspect.Id
      : `sha256:${imageInspect.Id}`);

  const envArray = Object.entries(config.env ?? {}).map(([key, value]) => `${key}=${value}`);

  if (config.debug) {
    envArray.push('RUNSC_DEBUG=1');
  }

  const internalSessionNet = usesInternalSessionNetwork(config);
  let sessionNetworkName: string | undefined;
  let networkMode: string;

  if (config.networkMode === 'enabled') {
    networkMode = 'bridge';
  } else if (internalSessionNet) {
    sessionNetworkName = await createSessionInternalNetwork(docker, config.name);
    networkMode = sessionNetworkName;
  } else {
    networkMode = 'none';
  }

  const hostConfig = buildAirlockHostConfig({
    networkMode,
    binds: buildBinds(config),
    tmpfs: config.tmpfs,
  });

  if (internalSessionNet) {
    hostConfig.Dns = [];
    hostConfig.DnsSearch = [];
  }

  const createOptions: Dockerode.ContainerCreateOptions = {
    Image: config.image,
    name: config.name,
    Env: envArray,
    WorkingDir: config.workingDir ?? '/home/airlock',
    User: config.user ?? '1000:1000',
    HostConfig: hostConfig,
    AttachStdin: false,
    AttachStdout: true,
    AttachStderr: true,
    OpenStdin: false,
    StdinOnce: false,
    Labels: {
      [MANAGED_LABEL]: 'true',
      airlock_session: 'true',
      'app.airlock.session': config.name,
      'app.airlock.created': new Date().toISOString(),
      [OWNER_PID_LABEL]: String(process.pid),
    },
  };

  if (config.cmd && config.cmd.length > 0) {
    createOptions.Cmd = config.cmd;
  }

  if (config.publishVnc && !internalSessionNet) {
    createOptions.ExposedPorts = { [VNC_CONTAINER_PORT]: {} };
    hostConfig.PortBindings = {
      [VNC_CONTAINER_PORT]: [{ HostIp: '127.0.0.1', HostPort: '0' }],
    };
  }

  const container = await docker.createContainer(createOptions);

  log('INFO', 'Container created', {
    eventName: 'container.create.created',
    phase: 'create',
    sessionId: container.id,
    containerId: container.id,
  });

  await container.start();

  log('INFO', 'Container started', {
    eventName: 'container.start.started',
    phase: 'start',
    sessionId: container.id,
    containerId: container.id,
  });

  log('DEBUG', 'Container environment configured', {
    eventName: 'container.start.env',
    phase: 'start',
    sessionId: container.id,
    containerId: container.id,
    targetFile: config.env?.TARGET_FILE ?? '',
    targetUrl: config.env?.TARGET_URL ?? '',
  });

  let vncProbeTarget: Dockerode.Container = container;
  let vncRelayContainerId: string | undefined;
  let vncHostProxy: HostVncProxy | undefined;
  let vncProxyMode: ContainerSession['vncProxyMode'];
  const vncReadyTimeoutMs = internalSessionNet ? 90_000 : 15_000;

  let vncUrl: string | undefined;
  let vncPageUrl: string | undefined;

  if (internalSessionNet && sessionNetworkName) {
    await waitForSandboxVncListen(container, vncReadyTimeoutMs);

    const bridgeIcc = await isUserBridgeIccSupported(docker);
    if (bridgeIcc) {
      const relay = await createVncRelay(docker, {
        sessionName: config.name,
        sessionNetworkName,
        targetHost: config.name,
      });
      vncRelayContainerId = relay.id;
      vncProxyMode = 'relay';
      vncProbeTarget = relay;
      log('INFO', 'VNC relay started', {
        eventName: 'container.vnc.relay',
        phase: 'vnc',
        sessionId: container.id,
        containerId: container.id,
        relayContainerId: relay.id,
        targetHost: config.name,
      });

      const relayUrls = await waitForVncReady(vncProbeTarget, vncReadyTimeoutMs);
      vncUrl = relayUrls.vncUrl;
      vncPageUrl = relayUrls.vncPageUrl;
    } else {
      vncHostProxy = await startHostVncProxy(container.id);
      vncProxyMode = 'host-exec';
      vncUrl = vncHostProxy.vncUrl;
      vncPageUrl = vncHostProxy.vncPageUrl;
      log('INFO', 'VNC host proxy started (bridge ICC unavailable)', {
        eventName: 'container.vnc.host_proxy',
        phase: 'vnc',
        sessionId: container.id,
        containerId: container.id,
        port: vncHostProxy.port,
      });

      const deadline = Date.now() + vncReadyTimeoutMs;
      let ready = false;
      while (Date.now() < deadline) {
        if (await probeLocalHttpOk(vncUrl)) {
          ready = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!ready) {
        vncHostProxy.stop();
        throw new Error(`VNC host proxy did not become ready within ${vncReadyTimeoutMs}ms`);
      }
    }
  } else if (config.publishVnc) {
    const relayUrls = await waitForVncReady(vncProbeTarget, vncReadyTimeoutMs);
    vncUrl = relayUrls.vncUrl;
    vncPageUrl = relayUrls.vncPageUrl;
  } else {
    const inspectAfterStart = await vncProbeTarget.inspect();
    const initialUrls = resolveVncUrls(inspectAfterStart);
    vncUrl = initialUrls.vncUrl;
    vncPageUrl = initialUrls.vncPageUrl;
  }

  log('INFO', 'VNC URL generated', {
    eventName: 'container.vnc.ready',
    phase: 'vnc',
    sessionId: container.id,
    containerId: container.id,
    port: parseHostPort(vncUrl),
    vncUrl,
    vncPageUrl,
  });

  const info = await container.inspect();

  log('INFO', 'Port binding resolved', {
    eventName: 'container.start.port',
    phase: 'start',
    sessionId: container.id,
    containerId: container.id,
    port: parseHostPort(vncUrl),
    hostPort: parseHostPort(vncUrl),
  });

  const session: ContainerSession = {
    id: info.Id,
    name: config.name,
    createdAt: new Date(),
    config,
    sandboxImageRef: config.image,
    sandboxImageDigest,
    vncUrl,
    vncPageUrl,
    vncRelayContainerId,
    vncHostProxy,
    vncProxyMode,
    sessionNetworkName,
  };
  registry.register(session);

  log('INFO', 'Container session registered', {
    eventName: 'container.create.complete',
    phase: 'create',
    sessionId: session.id,
    containerId: session.id,
    port: parseHostPort(vncUrl),
  });

  return session;
}

export async function destroyContainer(sessionId: string): Promise<void> {
  if (!registry.has(sessionId)) {
    log('WARN', 'Container not in registry — destroying managed container by id', {
      eventName: 'container.destroy.missing',
      phase: 'destroy',
      sessionId,
      containerId: sessionId,
    });
  }

  log('INFO', 'Destroy requested', {
    eventName: 'container.destroy.requested',
    phase: 'destroy',
    sessionId,
    containerId: sessionId,
  });

  const docker = getDocker();
  const session = registry.get(sessionId);

  session?.vncHostProxy?.stop();

  if (session?.vncRelayContainerId) {
    await forceDestroyContainerId(docker, session.vncRelayContainerId);
  }

  const removed = await forceDestroyContainerId(docker, sessionId);
  log(removed ? 'INFO' : 'WARN', removed ? 'Container removed' : 'Container removal incomplete', {
    eventName: removed ? 'container.destroy.removed' : 'container.destroy.remove_failed',
    phase: 'destroy',
    sessionId,
    containerId: sessionId,
  });

  if (session?.sessionNetworkName) {
    await removeSessionInternalNetwork(docker, session.sessionNetworkName);
  }

  registry.unregister(sessionId);
}

export async function shutdownManagedContainers(): Promise<void> {
  const docker = getDocker();
  for (const session of registry.getAll()) {
    session.vncHostProxy?.stop();
  }
  const registryIds = registry
    .getAll()
    .flatMap((session) =>
      [session.id, session.vncRelayContainerId].filter((id): id is string => Boolean(id)),
    );
  try {
    await destroyManagedContainersForOwner(docker, process.pid, { extraIds: registryIds });
  } catch (error) {
    log('WARN', 'Managed container shutdown failed', {
      eventName: 'container.shutdown.failed',
      phase: 'destroy',
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    for (const id of registryIds) {
      registry.unregister(id);
    }
  }
}

export async function recoverStaleManagedContainers(): Promise<number> {
  const docker = getDocker();
  try {
    const result = await reclaimStaleManagedContainers(docker, process.pid);
    for (const id of result.destroyed) {
      registry.unregister(id);
    }
    return result.destroyed.length;
  } catch (error) {
    log('WARN', 'Stale managed container recovery skipped', {
      eventName: 'container.recover.failed',
      phase: 'destroy',
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}

export { listManagedAirlockContainers };

export async function killContainer(sessionId: string): Promise<void> {
  const docker = getDocker();
  const container = docker.getContainer(sessionId);

  try {
    await container.kill();
  } catch {
    // Ignore — container may already be dead
  }

  try {
    await container.remove({ force: true, v: true });
  } catch {
    // Ignore — container may already be removed
  }

  const session = registry.get(sessionId);
  if (session?.vncRelayContainerId) {
    try {
      await docker.getContainer(session.vncRelayContainerId).remove({ force: true, v: true });
    } catch {
      // ignore
    }
  }
  if (session?.sessionNetworkName) {
    await removeSessionInternalNetwork(docker, session.sessionNetworkName);
  }

  registry.unregister(sessionId);

  console.log(`[airlock] Force-killed container ${sessionId.slice(0, 12)}`);
}

export function getActiveSessions(): ContainerSession[] {
  return registry.getAll();
}

export async function isContainerRunning(sessionId: string): Promise<boolean> {
  const docker = getDocker();
  const container = docker.getContainer(sessionId);

  try {
    const info = await container.inspect();
    return info.State.Running;
  } catch {
    return false;
  }
}

const INPUT_MOUNT_DIR = '/home/airlock/workspace/input';

/**
 * Create a container for opening a file in the sandbox.
 *
 * Mounts the file read-only and passes TARGET_FILE to launch-target.sh
 * via the supervisord startup path (image default CMD).
 */
export async function createFileContainer(
  filePath: string,
  options?: {
    name?: string;
    image?: string;
    debug?: boolean;
    networkMode?: 'isolated' | 'enabled';
  },
): Promise<ContainerSession> {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const ext = path.extname(filePath).toLowerCase() || '';
  const containerTargetPath = `${INPUT_MOUNT_DIR}/target${ext}`;

  const timestamp = Date.now();
  const basename = path.basename(filePath, ext);
  const safeName = basename.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 20);
  const containerName = options?.name ?? `airlock-${safeName}-${timestamp}`;

  return createContainer({
    image: options?.image ?? 'airlock/sandbox:latest',
    name: containerName,
    mounts: [
      {
        hostPath: filePath,
        containerPath: containerTargetPath,
        readOnly: true,
      },
    ],
    env: {
      TARGET_FILE: containerTargetPath,
      TARGET_URL: '',
      DISPLAY: ':1',
      VNC_RESOLUTION: '1920x1080',
    },
    publishVnc: true,
    debug: options?.debug ?? false,
    networkMode: options?.networkMode ?? 'isolated',
  });
}

/**
 * Create a container for opening a URL in the sandbox.
 *
 * Passes TARGET_URL to launch-target.sh. Requires networkMode 'enabled'.
 */
export async function createUrlContainer(
  url: string,
  options?: {
    name?: string;
    image?: string;
    debug?: boolean;
    networkMode?: 'isolated' | 'enabled';
  },
): Promise<ContainerSession> {
  const validProtocols = ['http:', 'https:'];
  const urlObj = new URL(url);
  if (!validProtocols.includes(urlObj.protocol)) {
    throw new Error(`Invalid URL protocol: ${urlObj.protocol}`);
  }

  const timestamp = Date.now();
  const host = urlObj.hostname.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 20);
  const containerName = options?.name ?? `airlock-url-${host}-${timestamp}`;

  return createContainer({
    image: options?.image ?? 'airlock/sandbox:latest',
    name: containerName,
    env: {
      TARGET_FILE: '',
      TARGET_URL: url,
      DISPLAY: ':1',
      VNC_RESOLUTION: '1920x1080',
    },
    publishVnc: true,
    debug: options?.debug ?? false,
    networkMode: options?.networkMode ?? 'enabled',
  });
}
