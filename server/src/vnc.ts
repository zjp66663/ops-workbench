import { createConnection, type Socket } from 'node:net';
import type { WebSocket } from 'ws';

export function handleVncWebSocket(ws: WebSocket, host: string, port: number): void {
  let socket: Socket | null = null;
  let disposed = false;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      socket?.destroy();
    } catch {
      /* ignore */
    }
    socket = null;
  };

  try {
    socket = createConnection({ host, port });
  } catch (err: any) {
    try {
      ws.close(1011, err?.message ?? 'VNC 连接失败');
    } catch {
      /* ignore */
    }
    return;
  }

  socket.on('data', (chunk: Buffer) => {
    if (!disposed && ws.readyState === 1) ws.send(chunk);
  });
  socket.on('error', () => {
    try {
      ws.close(1011, 'VNC 连接错误');
    } catch {
      /* ignore */
    }
  });
  socket.on('close', () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  });

  ws.on('message', (data) => {
    if (!socket || socket.destroyed) return;
    try {
      socket.write(Buffer.isBuffer(data) ? data : Buffer.from(data as any));
    } catch {
      /* ignore */
    }
  });
  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
