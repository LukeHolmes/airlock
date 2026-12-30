/**
 * Per-session internal Docker networks (no gateway / no egress).
 */

import type Dockerode from 'dockerode';

import { MANAGED_LABEL, OWNER_PID_LABEL } from './containerLifecycle.js';

const SESSION_NET_PREFIX = 'airlock-sess-';

export function sessionNetworkNameFor(sessionName: string): string {
  const safe = sessionName.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 48);
  return `${SESSION_NET_PREFIX}${safe}`;
}

export async function createSessionInternalNetwork(
  docker: Dockerode,
  sessionName: string,
): Promise<string> {
  const name = sessionNetworkNameFor(sessionName);
  try {
    const existing = docker.getNetwork(name);
    await existing.inspect();
    return name;
  } catch {
    await docker.createNetwork({
      Name: name,
      Driver: 'bridge',
      Internal: true,
      EnableIPv6: false,
      Labels: {
        [MANAGED_LABEL]: 'true',
        'app.airlock.role': 'session-network',
        'app.airlock.session': sessionName,
        [OWNER_PID_LABEL]: String(process.pid),
      },
    });
    return name;
  }
}

export async function removeSessionInternalNetwork(
  docker: Dockerode,
  networkName: string,
): Promise<void> {
  try {
    const network = docker.getNetwork(networkName);
    await network.remove();
  } catch {
    // already gone or still attached
  }
}

export function readContainerIpOnNetwork(
  info: Dockerode.ContainerInspectInfo,
  networkName: string,
): string | undefined {
  const ip = info.NetworkSettings.Networks?.[networkName]?.IPAddress;
  return ip && ip.length > 0 ? ip : undefined;
}
