import { createServer as createNetServer, type Server as NetServer, type Socket } from 'node:net';
import * as ssh2 from 'ssh2';
import type { WebSocket } from 'ws';

const SshClient: typeof import('ssh2').Client = ((ssh2 as any).default ?? ssh2).Client;

export function handleSshTunnelWebSocket(ws: WebSocket): void {
  let conn: any = null;
  let server: NetServer | null = null;
  const sockets = new Set<Socket>();
  let disposed = false;

  const send = (message: any) => {
    if (!disposed && ws.readyState === 1) ws.send(JSON.stringify(message));
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    for (const socket of sockets) {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
    sockets.clear();
    try {
      server?.close();
    } catch {
      /* ignore */
    }
    server = null;
    try {
      conn?.end();
    } catch {
      /* ignore */
    }
    conn = null;
  };

  ws.on('message', (raw) => {
    let message: any;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (message?.type === 'stop') {
      cleanup();
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      return;
    }
    if (message?.type !== 'start' || conn) return;
    const host = String(message.host ?? '');
    const port = Number(message.port) || 22;
    const username = String(message.username ?? '');
    const password = String(message.password ?? '');
    const localPort = Math.max(0, Number(message.localPort) || 0);
    const remoteHost = String(message.remoteHost ?? '127.0.0.1');
    const remotePort = Number(message.remotePort) || 80;
    if (!host || !username) {
      send({ type: 'error', message: 'SSH 隧道缺少主机或用户名。' });
      return;
    }
    conn = new SshClient();
    conn.on('ready', () => {
      server = createNetServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        conn.forwardOut('127.0.0.1', socket.remotePort ?? 0, remoteHost, remotePort, (err: any, stream: any) => {
          if (err) {
            socket.destroy();
            return;
          }
          socket.pipe(stream).pipe(socket);
          stream.on('error', () => socket.destroy());
          socket.on('error', () => stream.destroy());
        });
      });
      server.on('error', (err: any) => {
        send({ type: 'error', message: err?.message ?? String(err) });
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      });
      server.listen(localPort, '127.0.0.1', () => {
        const address = server?.address();
        const boundPort = address && typeof address === 'object' ? address.port : localPort;
        send({ type: 'ready', localPort: boundPort, remoteHost, remotePort });
      });
    });
    conn.on('error', (err: any) => send({ type: 'error', message: err?.message ?? String(err) }));
    conn.on('close', () => {
      send({ type: 'exit' });
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });
    try {
      conn.connect({
        host,
        port,
        username,
        password,
        readyTimeout: 15_000,
      });
    } catch (err: any) {
      send({ type: 'error', message: err?.message ?? String(err) });
      cleanup();
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
