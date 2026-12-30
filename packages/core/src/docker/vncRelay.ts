/**
 * Ephemeral socat relay: host 127.0.0.1 → session KasmVNC on internal network.
 */

import type Dockerode from 'dockerode';

import { MANAGED_LABEL, OWNER_PID_LABEL } from './containerLifecycle.js';
import { buildAirlockHostConfig } from './containerHostConfig.js';
import { DEFAULT_CONTAINER_TMPFS } from './containerDefaults.js';

export const VNC_RELAY_CONTAINER_PORT = '6901/tcp';
export const VNC_RELAY_IMAGE =
  process.env.AIRLOCK_VNC_RELAY_IMAGE?.trim() || 'airlock/vnc-relay:latest';

export async function ensureVncRelayImage(docker: Dockerode): Promise<void> {
  try {
    await docker.getImage(VNC_RELAY_IMAGE).inspect();
  } catch {
    throw new Error(
      `VNC relay image "${VNC_RELAY_IMAGE}" not found. Build with: pnpm vnc-relay:build`,
    );
  }
}

export type CreateVncRelayInput = {
  sessionName: string;
  sessionNetworkName: string;
  /** Docker DNS name of the sandbox container on the internal network */
  targetHost: string;
};

export async function createVncRelay(
  docker: Dockerode,
  input: CreateVncRelayInput,
): Promise<Dockerode.Container> {
  await ensureVncRelayImage(docker);

  const relayName = `airlock-relay-${input.sessionName}`.slice(0, 63);
  const hostConfig = buildAirlockHostConfig({
    networkMode: 'bridge',
    binds: [],
    tmpfs: { '/tmp': DEFAULT_CONTAINER_TMPFS['/tmp'] },
  });

  // Docker default seccomp (not Airlock's viewer profile) — socat needs a broader syscall set.
  hostConfig.SecurityOpt = ['no-new-privileges'];

  hostConfig.PortBindings = {
    [VNC_RELAY_CONTAINER_PORT]: [{ HostIp: '127.0.0.1', HostPort: '0' }],
  };

  const container = await docker.createContainer({
    Image: VNC_RELAY_IMAGE,
    name: relayName,
    User: '1000:1000',
    ExposedPorts: { [VNC_RELAY_CONTAINER_PORT]: {} },
    HostConfig: hostConfig,
    Cmd: [`TCP-LISTEN:6901,fork,reuseaddr,bind=0.0.0.0`, `TCP:${input.targetHost}:6901`],
    Labels: {
      [MANAGED_LABEL]: 'true',
      'app.airlock.role': 'vnc-relay',
      'app.airlock.session': input.sessionName,
      'app.airlock.session-network': input.sessionNetworkName,
      [OWNER_PID_LABEL]: String(process.pid),
    },
  });

  await container.start();

  const network = docker.getNetwork(input.sessionNetworkName);
  await network.connect({ Container: container.id });

  return container;
}
