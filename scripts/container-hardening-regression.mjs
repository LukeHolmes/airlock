#!/usr/bin/env node
/**
 * Runtime hardening regression: start containers via ContainerManager (same path as the app),
 * assert docker inspect + in-container checks. Requires Docker + airlock/sandbox image.
 */
import { execFile } from 'node:child_process';
import http from 'node:http';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { docker } from '@airlock/core';

const {
  CONTAINER_MEMORY_BYTES,
  CONTAINER_NANO_CPUS,
  CONTAINER_PIDS_LIMIT,
  DEFAULT_CONTAINER_TMPFS,
  createContainer,
  createFileContainer,
  destroyContainer,
  getSharedDockerClient,
} = docker;

const execFileAsync = promisify(execFile);

const IMAGE = process.env.AIRLOCK_SANDBOX_IMAGE ?? 'airlock/sandbox:latest';
const results = [];

function probeLocalHttpOk(url, timeoutMs = 5000) {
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

function record(name, pass, detail = '') {
  results.push({ name, pass, detail });
  const mark = pass ? 'PASS' : 'FAIL';
  console.log(`[hardening] ${mark}: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function dockerInspect(containerId, format) {
  const { stdout } = await execFileAsync(
    'docker',
    ['inspect', '--format', format, containerId],
    { encoding: 'utf8' },
  );
  return stdout.trim();
}

async function execInContainer(containerId, shellCommand) {
  const { stdout, stderr } = await execFileAsync(
    'docker',
    ['exec', containerId, 'sh', '-c', shellCommand],
    { encoding: 'utf8' },
  );
  return { stdout, stderr };
}

async function containerGone(containerId) {
  try {
    await execFileAsync('docker', ['inspect', containerId], { encoding: 'utf8' });
    return false;
  } catch {
    return true;
  }
}

const EGRESS_PROBE = `
set +e
TIMEOUT=3
if command -v wget >/dev/null 2>&1; then
  wget -q --spider --timeout=$TIMEOUT https://1.1.1.1 2>/dev/null && exit 0
fi
if command -v curl >/dev/null 2>&1; then
  curl -fsS --max-time $TIMEOUT https://1.1.1.1 >/dev/null 2>&1 && exit 0
fi
if command -v getent >/dev/null 2>&1; then
  getent hosts one.one.one.one >/dev/null 2>&1 && exit 0
fi
exit 1
`;

async function assertCommonHardening(containerId, { expectNetworkMode }) {
  const capDrop = await dockerInspect(containerId, '{{json .HostConfig.CapDrop}}');
  record('cap-drop ALL', capDrop.includes('ALL'), capDrop);

  const securityOpt = await dockerInspect(containerId, '{{json .HostConfig.SecurityOpt}}');
  record(
    'no-new-privileges',
    securityOpt.includes('no-new-privileges'),
    securityOpt.slice(0, 120),
  );

  const seccompUnconfined = securityOpt.includes('seccomp=unconfined');
  const hasSeccompProfile =
    !seccompUnconfined &&
    (securityOpt.includes('seccomp=') || securityOpt.includes('seccomp'));
  record('seccomp profile applied (not unconfined)', hasSeccompProfile && !seccompUnconfined, securityOpt.slice(0, 80));

  const readonlyRoot = await dockerInspect(containerId, '{{.HostConfig.ReadonlyRootfs}}');
  record('read-only rootfs flag', readonlyRoot === 'true', readonlyRoot);

  const privileged = await dockerInspect(containerId, '{{.HostConfig.Privileged}}');
  record('Privileged false', privileged === 'false', privileged);

  const memory = Number(await dockerInspect(containerId, '{{.HostConfig.Memory}}'));
  record('memory limit', memory === CONTAINER_MEMORY_BYTES, String(memory));

  const nano = Number(await dockerInspect(containerId, '{{.HostConfig.NanoCpus}}'));
  record('cpu nano limit', nano === CONTAINER_NANO_CPUS, String(nano));

  const pids = Number(await dockerInspect(containerId, '{{.HostConfig.PidsLimit}}'));
  record('pids limit', pids === CONTAINER_PIDS_LIMIT, String(pids));

  const networkMode = await dockerInspect(containerId, '{{.HostConfig.NetworkMode}}');
  if (expectNetworkMode) {
    record(`network mode (${expectNetworkMode})`, networkMode === expectNetworkMode, networkMode);
  }

  const binds = await dockerInspect(containerId, '{{json .HostConfig.Binds}}');
  record(
    'no docker.sock bind',
    !binds.includes('docker.sock') && !binds.includes('/var/run/docker'),
    binds.slice(0, 160),
  );

  const devices = await dockerInspect(containerId, '{{json .HostConfig.Devices}}');
  record(
    'no extra device binds',
    devices === 'null' || devices === '[]' || devices === '',
    devices || 'none',
  );

  const { stdout: capEffLine } = await execInContainer(
    containerId,
    'grep CapEff /proc/self/status || true',
  );
  const capEff = capEffLine.split(/\s+/)[1] ?? '';
  record('CapEff all zero', capEff === '0000000000000000', capEff || capEffLine.trim());

  const { stdout: uid } = await execInContainer(containerId, 'id -u');
  record('runs as non-root uid 1000', uid.trim() === '1000', uid.trim());

  let rootWriteFailed = false;
  try {
    await execInContainer(containerId, 'touch /airlock-hardening-root-probe 2>/dev/null');
  } catch {
    rootWriteFailed = true;
  }
  record('write to / fails', rootWriteFailed, rootWriteFailed ? 'touch rejected' : 'touch succeeded');

  let tmpWriteOk = false;
  try {
    await execInContainer(containerId, 'touch /tmp/airlock-hardening-ok && rm -f /tmp/airlock-hardening-ok');
    tmpWriteOk = true;
  } catch {
    tmpWriteOk = false;
  }
  record('write to /tmp allowed', tmpWriteOk, tmpWriteOk ? 'ok' : 'failed');

  const tmpfsJson = await dockerInspect(containerId, '{{json .HostConfig.Tmpfs}}');
  const opts = DEFAULT_CONTAINER_TMPFS['/home/airlock/.cache'];
  record(
    'tmpfs .cache noexec,nosuid',
    tmpfsJson.includes('/home/airlock/.cache') &&
      tmpfsJson.includes('noexec') &&
      tmpfsJson.includes('nosuid'),
    tmpfsJson.slice(0, 160) || opts,
  );
}

async function assertNetworkIsolation(containerId, { onlyLoopback }) {
  const { stdout: nonLoIfaces } = await execInContainer(
    containerId,
    "ip -o link show 2>/dev/null | awk '{print $2}' | grep -v '^lo:' | head -5 || true",
  );
  const hasNonLo = nonLoIfaces.trim().length > 0;
  if (onlyLoopback) {
    record('only loopback iface', !hasNonLo, hasNonLo ? nonLoIfaces.trim() : 'lo only');
  } else {
    record('has non-loopback iface (VNC bridge session)', hasNonLo, nonLoIfaces.trim() || 'none');
  }

  let egressOk = false;
  try {
    await execInContainer(containerId, EGRESS_PROBE);
    egressOk = true;
  } catch {
    egressOk = false;
  }
  const egressLabel = onlyLoopback
    ? 'egress/DNS probe fails (network none)'
    : 'egress/DNS probe fails (file session internal network)';
  record(egressLabel, !egressOk, egressOk ? 'PROBE SUCCEEDED (weakness)' : 'blocked');
}

async function assertRelayHardening(relayId) {
  const capDrop = await dockerInspect(relayId, '{{json .HostConfig.CapDrop}}');
  record('relay cap-drop ALL', capDrop.includes('ALL'), capDrop);

  const privileged = await dockerInspect(relayId, '{{.HostConfig.Privileged}}');
  record('relay Privileged false', privileged === 'false', privileged);

  const hostBind = await dockerInspect(relayId, '{{json .HostConfig.PortBindings}}');
  record(
    'relay host port 127.0.0.1 only',
    hostBind.includes('127.0.0.1') && !hostBind.includes('0.0.0.0'),
    hostBind.slice(0, 120),
  );

  const role = await dockerInspect(relayId, '{{index .Config.Labels "app.airlock.role"}}');
  record('relay role label', role === 'vnc-relay', role);
}

async function runNoneNetworkProbe() {
  const session = await createContainer({
    image: IMAGE,
    name: `airlock-hardening-none-${Date.now()}`,
    env: { TARGET_FILE: '', TARGET_URL: '', DISPLAY: ':1' },
    publishVnc: false,
    networkMode: 'isolated',
    cmd: ['sleep', '120'],
  });

  try {
    await assertCommonHardening(session.id, { expectNetworkMode: 'none' });
    await assertNetworkIsolation(session.id, { onlyLoopback: true });
  } finally {
    await destroyContainer(session.id);
    const gone = await containerGone(session.id);
    record('container removed after destroy (none probe)', gone, gone ? 'gone' : 'still exists');
  }
}

async function runFileSessionProbe() {
  const pdfPath = join(tmpdir(), `airlock-hardening-${Date.now()}.pdf`);
  const minimalPdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Contents 4 0 R>>endobj
4 0 obj<</Length 44>>stream
BT /F1 12 Tf 72 700 Td (hardening) Tj ET
endstream
endobj
xref
0 5
trailer<</Size 5/Root 1 0 R>>
startxref
9
%%EOF
`;
  await writeFile(pdfPath, minimalPdf);

  let session;
  try {
    session = await createFileContainer(pdfPath, {
      image: IMAGE,
      name: `airlock-hardening-file-${Date.now()}`,
    });

    const netName = session.sessionNetworkName ?? '';
    record(
      'file session per-session internal network',
      netName.startsWith('airlock-sess-'),
      netName,
    );

    await assertCommonHardening(session.id, { expectNetworkMode: netName });

    if (netName) {
      const { stdout: internalFlag } = await execFileAsync('docker', [
        'network',
        'inspect',
        '--format',
        '{{.Internal}}',
        netName,
      ]);
      record('session network Internal true', internalFlag.trim() === 'true', internalFlag.trim());
    }

    const binds = await dockerInspect(session.id, '{{json .HostConfig.Binds}}');
    record(
      'payload mount read-only',
      binds.includes(':ro') && binds.includes('workspace/input'),
      binds,
    );

    const hostPorts = await dockerInspect(session.id, '{{json .HostConfig.PortBindings}}');
    record(
      'session has no host port publish',
      hostPorts === 'null' || hostPorts === '' || hostPorts === '{}',
      hostPorts,
    );

    await assertNetworkIsolation(session.id, { onlyLoopback: false });

    if (session.vncProxyMode === 'relay' && session.vncRelayContainerId) {
      await assertRelayHardening(session.vncRelayContainerId);
    } else if (session.vncProxyMode === 'host-exec') {
      record('VNC host-exec proxy (ICC-limited engine)', true, 'host-exec');
    } else {
      record('VNC proxy present (relay or host-exec)', false, session.vncProxyMode ?? 'none');
    }

    if (session.vncUrl) {
      let vncOk = false;
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (await probeLocalHttpOk(session.vncUrl)) {
          vncOk = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      record('VNC HTTP via relay on 127.0.0.1', vncOk, session.vncUrl);
    }
  } finally {
    if (session) {
      await destroyContainer(session.id);
      const gone = await containerGone(session.id);
      record('container removed after destroy (file session)', gone, gone ? 'gone' : 'still exists');
    }
    await unlink(pdfPath).catch(() => undefined);
  }
}

async function main() {
  if (!process.env.AIRLOCK_SKIP_ENGINE_PREFLIGHT) {
    const client = getSharedDockerClient();
    await client.ping();
  }

  if (process.env.AIRLOCK_HARDENING_IMAGE_ONLY) {
    await execFileAsync('docker', ['image', 'inspect', IMAGE]);
  }

  console.log(`[hardening] image=${IMAGE}`);
  await runNoneNetworkProbe();
  await runFileSessionProbe();

  const failed = results.filter((r) => !r.pass);
  console.log(
    `\n[hardening] summary: ${results.length - failed.length}/${results.length} passed; ${failed.length} failed`,
  );

  if (failed.length > 0) {
    console.error('[hardening] FAILED assertions:', JSON.stringify(failed, null, 2));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[hardening] fatal', err);
  process.exit(1);
});