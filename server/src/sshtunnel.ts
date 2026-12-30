import { createConnection, createServer as createNetServer, isIPv6, type Server as NetServer, type Socket } from 'node:net';
import * as ssh2 from 'ssh2';
import type { WebSocket } from 'ws';
import { acquireSharedSshClient, getSshHost } from './ssh.ts';

const SshClient: typeof import('ssh2').Client = ((ssh2 as any).default ?? ssh2).Client;

export function handleSshTunnelWebSocket(ws: WebSocket): void {
  let conn: any = null;
  let server: NetServer | null = null;
  const sockets = new Set<Socket>();
  let disposed = false;
  let sharedConnection = false;
  let remoteForwardPort = 0;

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
    if (sharedConnection) {
      if (remoteForwardPort) {
        try {
          conn?.unforwardIn?.('127.0.0.1', remoteForwardPort);
        } catch {
          /* ignore */
        }
      }
    } else {
      try {
        conn?.end();
      } catch {
        /* ignore */
      }
    }
    conn = null;
  };

  const trackSocket = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  };

  const startSocks5 = (localPort: number) => {
    const socksServer = createNetServer((socket) => {
      trackSocket(socket);
      let stage: 'greeting' | 'request' = 'greeting';
      let buffer = Buffer.alloc(0);
      let forwarding = false;
      const onData = (chunk: Buffer) => {
        if (forwarding) return;
        buffer = Buffer.concat([buffer, chunk]);
        if (stage === 'greeting') {
          if (buffer.length < 2) return;
          const version = buffer[0];
          const methodCount = buffer[1];
          if (version !== 5) {
            socket.destroy();
            return;
          }
          if (buffer.length < 2 + methodCount) return;
          const methods = buffer.subarray(2, 2 + methodCount);
          if (!methods.includes(0x00)) {
            socket.end(Buffer.from([0x05, 0xff]));
            return;
          }
          socket.write(Buffer.from([0x05, 0x00]));
          buffer = buffer.subarray(2 + methodCount);
          stage = 'request';
        }
        if (stage === 'request') {
          if (buffer.length < 4) return;
          const version = buffer[0];
          const command = buffer[1];
          const addressType = buffer[3];
          let host = '';
          let offset = 4;
          if (addressType === 0x01) {
            if (buffer.length < 4 + 4 + 2) return;
            host = `${buffer[4]}.${buffer[5]}.${buffer[6]}.${buffer[7]}`;
            offset = 8;
          } else if (addressType === 0x03) {
            if (buffer.length < 5) return;
            const length = buffer[4];
            if (buffer.length < 5 + length + 2) return;
            host = buffer.subarray(5, 5 + length).toString('utf8');
            offset = 5 + length;
          } else if (addressType === 0x04) {
            if (buffer.length < 4 + 16 + 2) return;
            const parts: string[] = [];
            for (let index = 0; index < 16; index += 2) {
              parts.push(buffer.readUInt16BE(4 + index).toString(16));
            }
            host = parts.join(':');
            offset = 20;
          } else {
            socket.end(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          const port = buffer.readUInt16BE(offset);
          if (version !== 5 || command !== 0x01 || !host || !port) {
            socket.end(Buffer.from([0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            return;
          }
          forwarding = true;
          socket.pause();
          const targetHost = isIPv6(host) ? host : host;
          conn.forwardOut('127.0.0.1', 0, targetHost, port, (error: any, stream: any) => {
            if (error) {
              socket.end(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
              return;
            }
            socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            socket.pipe(stream).pipe(socket);
            stream.on('error', () => socket.destroy());
            socket.on('error', () => stream.destroy());
            socket.resume();
          });
        }
      };
      socket.on('data', onData);
      socket.on('error', () => socket.destroy());
    });
    socksServer.on('error', (error: any) => {
      send({ type: 'error', message: error?.message ?? String(error) });
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });
    socksServer.listen(localPort, '127.0.0.1', () => {
      const address = socksServer.address();
      const boundPort = address && typeof address === 'object' ? address.port : localPort;
      send({ type: 'ready', mode: 'dynamic', localPort: boundPort });
    });
    return socksServer;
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
    const savedHostId = String(message.hostId ?? '').trim();
    const mode = message.mode === 'remote' || message.mode === 'dynamic' ? message.mode : 'local';
    const localPortRaw = Number(message.localPort);
    const localPort = Number.isInteger(localPortRaw) && localPortRaw >= 0 && localPortRaw <= 65535 ? localPortRaw : 0;
    const remoteHost = String(message.remoteHost ?? '127.0.0.1');
    const remotePort = Number(message.remotePort) || 80;
    const remoteListenPort = Number(message.remoteListenPort) || 0;
    if (!savedHostId && (!host || !username)) {
      send({ type: 'error', message: 'SSH 隧道缺少主机或用户名。' });
      return;
    }
    if (mode === 'remote' && (!Number.isInteger(remoteListenPort) || remoteListenPort < 1 || remoteListenPort > 65535)) {
      send({ type: 'error', message: '远程监听端口必须是 1-65535 的整数。' });
      return;
    }
    const setupForwarding = (client: any) => {
      conn = client;
      if (mode === 'dynamic') {
        server = startSocks5(localPort);
        return;
      }
      if (mode === 'remote') {
        conn.on('tcp connection', (info: any, accept: () => any, reject: () => void) => {
          const stream = accept();
          const local = createConnection({ host: remoteHost, port: remotePort });
          trackSocket(local);
          stream.on('error', () => local.destroy());
          local.on('error', () => {
            try {
              stream.destroy();
            } catch {
              /* ignore */
            }
          });
          local.on('connect', () => {
            stream.pipe(local).pipe(stream);
          });
          local.on('close', () => {
            try {
              stream.end();
            } catch {
              /* ignore */
            }
          });
        });
        remoteForwardPort = remoteListenPort;
        conn.forwardIn('127.0.0.1', remoteListenPort, (error: any) => {
          if (error) {
            send({ type: 'error', message: `远程端口转发失败：${error.message}` });
            return;
          }
          send({
            type: 'ready',
            mode: 'remote',
            remoteListenPort,
            remoteHost,
            remotePort,
          });
        });
        return;
      }
      server = createNetServer((socket) => {
        trackSocket(socket);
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
        send({ type: 'ready', mode: 'local', localPort: boundPort, remoteHost, remotePort });
      });
    };
    const bindConnectionEvents = (client: any) => {
      client.on('error', (err: any) => send({ type: 'error', message: err?.message ?? String(err) }));
      client.on('close', () => {
        send({ type: 'exit' });
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      });
    };
    if (savedHostId) {
      void (async () => {
        try {
          const savedHost = getSshHost(savedHostId);
          if (!savedHost) throw new Error('已保存的 SSH 主机不存在。');
          sharedConnection = true;
          const client = await acquireSharedSshClient(savedHostId);
          bindConnectionEvents(client);
          setupForwarding(client);
        } catch (err: any) {
          send({ type: 'error', message: err?.message ?? String(err) });
          cleanup();
        }
      })();
      return;
    }
    conn = new SshClient();
    bindConnectionEvents(conn);
    conn.on('ready', () => setupForwarding(conn));
    try {
      conn.connect({
        host,
        port,
        username,
        password,
        readyTimeout: 15_000,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 3,
      });
    } catch (err: any) {
      send({ type: 'error', message: err?.message ?? String(err) });
      cleanup();
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
