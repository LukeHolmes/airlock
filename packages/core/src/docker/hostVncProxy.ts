/**
 * Host-side VNC TCP proxy when a separate relay container cannot reach the session
 * (ICC broken on some Docker bridge networks). Uses docker exec into the sandbox.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';

export type HostVncProxy = {
  port: number;
  vncUrl: string;
  vncPageUrl: string;
  stop: () => void;
};

export function startHostVncProxy(containerId: string): Promise<HostVncProxy> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      const child: ChildProcess = spawn(
        'docker',
        ['exec', '-i', containerId, 'nc', '127.0.0.1', '6901'],
        { stdio: ['pipe', 'pipe', 'ignore'] },
      );

      child.stdin?.on('error', () => undefined);
      child.stdout?.on('error', () => undefined);
      socket.on('error', () => {
        child.kill('SIGTERM');
      });
      child.on('error', () => {
        socket.destroy();
      });

      if (child.stdin && child.stdout) {
        socket.pipe(child.stdin);
        child.stdout.pipe(socket);
      } else {
        socket.destroy();
        child.kill('SIGTERM');
      }
    });

    server.on('error', reject);

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr && 'port' in addr ? addr.port : 0;
      if (!port) {
        server.close();
        reject(new Error('Host VNC proxy failed to bind'));
        return;
      }

      const vncUrl = `http://127.0.0.1:${port}`;
      resolve({
        port,
        vncUrl,
        vncPageUrl: `${vncUrl}/vnc.html?autoconnect=true&resize=scale`,
        stop: () => {
          server.close();
        },
      });
    });
  });
}
