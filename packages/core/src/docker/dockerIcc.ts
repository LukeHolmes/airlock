/**
 * Probe whether container-to-container TCP works on a user-defined internal bridge.
 * Some Linux + iptables-nft Docker setups drop veth→bridge traffic (ICC appears broken).
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type Dockerode from 'dockerode';

const execFileAsync = promisify(execFile);

let cachedIcc: boolean | undefined;

export async function isUserBridgeIccSupported(docker: Dockerode): Promise<boolean> {
  if (cachedIcc !== undefined) {
    return cachedIcc;
  }

  const netName = `airlock-icc-probe-${process.pid}-${Date.now()}`;
  let containerAId: string | undefined;
  let containerBId: string | undefined;

  try {
    await docker.createNetwork({
      Name: netName,
      Driver: 'bridge',
      Internal: true,
      EnableIPv6: false,
    });

    const createOne = async (name: string) => {
      const c = await docker.createContainer({
        Image: 'alpine:3.21',
        name,
        Cmd: ['sleep', '15'],
        HostConfig: { NetworkMode: netName },
      });
      await c.start();
      return c.id;
    };

    containerAId = await createOne(`${netName}-a`);
    containerBId = await createOne(`${netName}-b`);

    const { stdout: ipLine } = await execFileAsync('docker', [
      'inspect',
      '--format',
      `{{(index .NetworkSettings.Networks "${netName}").IPAddress}}`,
      containerAId,
    ]);
    const ip = ipLine.trim();
    if (!ip) {
      cachedIcc = false;
      return false;
    }

    await execFileAsync('docker', ['exec', containerBId, 'nc', '-z', '-w', '2', ip, '22']);
    cachedIcc = true;
  } catch {
    cachedIcc = false;
  } finally {
    for (const id of [containerBId, containerAId]) {
      if (id) {
        try {
          await execFileAsync('docker', ['rm', '-f', id]);
        } catch {
          // ignore
        }
      }
    }
    try {
      await docker.getNetwork(netName).remove();
    } catch {
      // ignore
    }
  }

  return cachedIcc;
}

/** Test hook: reset cached ICC probe result. */
export function resetDockerIccCacheForTests(): void {
  cachedIcc = undefined;
}
