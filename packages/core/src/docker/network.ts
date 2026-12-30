/**
 * Legacy shared bridge name (pre–per-session internal networks).
 * New isolated file sessions use {@link sessionNetwork.ts} + VNC relay instead.
 */

import type Dockerode from 'dockerode';

export const AIRLOCK_ISOLATED_NETWORK = 'airlock-isolated';

/**
 * @deprecated File sessions no longer attach to this network. Kept for migrations/tools.
 */
export async function ensureIsolatedNetwork(docker: Dockerode): Promise<string> {
  try {
    const network = docker.getNetwork(AIRLOCK_ISOLATED_NETWORK);
    await network.inspect();
    return AIRLOCK_ISOLATED_NETWORK;
  } catch {
    await docker.createNetwork({
      Name: AIRLOCK_ISOLATED_NETWORK,
      Driver: 'bridge',
      Internal: false,
      Labels: {
        'app.airlock.managed': 'true',
      },
    });
    return AIRLOCK_ISOLATED_NETWORK;
  }
}
