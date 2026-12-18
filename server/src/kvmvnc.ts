// KVM 虚拟机 VNC 控制台：通过已保存 SSH 主机转发到 KVM 主机本地 VNC 端口。
import type { WebSocket } from 'ws';
import { getKvmVncPort } from './kvm.ts';
import { openSshHostForward, type SshForwardConnection } from './ssh.ts';

export async function handleKvmVncWebSocket(ws: WebSocket, hostId: string, name: string): Promise<void> {
  let forward: SshForwardConnection | null = null;
  let disposed = false;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      forward?.close();
    } catch {
      /* ignore */
    }
    forward = null;
  };

  ws.on('close', cleanup);
  ws.on('error', cleanup);

  try {
    if (!hostId || !name) throw new Error('缺少 hostId 或虚拟机名称。');
    const { port } = await getKvmVncPort(hostId, name);
    if (disposed) return;
    forward = await openSshHostForward(hostId, '127.0.0.1', port);
    if (disposed) {
      forward.close();
      return;
    }
    const stream = forward.stream;
    stream.on('data', (chunk: Buffer) => {
      if (!disposed && ws.readyState === 1) ws.send(chunk);
    });
    stream.on('error', () => {
      if (disposed) return;
      try {
        ws.close(1011, 'VNC 转发错误');
      } catch {
        /* ignore */
      }
    });
    stream.on('close', () => {
      if (disposed) return;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });
    ws.on('message', (data) => {
      if (disposed || !forward) return;
      try {
        forward.stream.write(Buffer.isBuffer(data) ? data : Buffer.from(data as any));
      } catch {
        /* ignore */
      }
    });
  } catch (err: any) {
    cleanup();
    if (ws.readyState === 1) {
      try {
        ws.close(1011, String(err?.message ?? err).slice(0, 120));
      } catch {
        /* ignore */
      }
    }
  }
}
