import { SerialPort } from 'serialport';
import type { WebSocket } from 'ws';

export async function listSerialPorts(): Promise<any[]> {
  try {
    const ports = await SerialPort.list();
    return (ports ?? []).map((item: any) => ({
      path: item.path,
      manufacturer: item.manufacturer ?? '',
      serialNumber: item.serialNumber ?? '',
      vendorId: item.vendorId ?? '',
      productId: item.productId ?? '',
    }));
  } catch {
    return [];
  }
}

export function handleSerialWebSocket(ws: WebSocket, url: URL): void {
  const path = url.searchParams.get('path') ?? '';
  const baudRate = Number(url.searchParams.get('baudRate')) || 115200;
  const dataBits = [5, 6, 7, 8].includes(Number(url.searchParams.get('dataBits'))) ? Number(url.searchParams.get('dataBits')) : 8;
  const stopBits = [1, 1.5, 2].includes(Number(url.searchParams.get('stopBits'))) ? Number(url.searchParams.get('stopBits')) : 1;
  const parityParam = url.searchParams.get('parity');
  const parity = parityParam === 'even' || parityParam === 'odd' || parityParam === 'mark' || parityParam === 'space' ? parityParam : 'none';
  let port: SerialPort | null = null;
  let disposed = false;

  const send = (message: any) => {
    if (!disposed && ws.readyState === 1) ws.send(JSON.stringify(message));
  };
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      if (port?.isOpen) port.close();
    } catch {
      /* ignore */
    }
    port = null;
  };

  if (!path) {
    send({ type: 'error', message: '缺少串口路径。' });
    ws.close();
    return;
  }

  try {
    port = new SerialPort({
      path,
      baudRate,
      dataBits: dataBits as 5 | 6 | 7 | 8,
      stopBits: stopBits as 1 | 1.5 | 2,
      parity: parity as any,
      autoOpen: false,
    });
  } catch (err: any) {
    send({ type: 'error', message: err?.message ?? String(err) });
    ws.close();
    return;
  }

  port.on('data', (data: Buffer) => send({ type: 'output', data: data.toString('utf8') }));
  port.on('error', (err: Error) => send({ type: 'error', message: err.message }));
  port.on('close', () => {
    send({ type: 'exit' });
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  });

  port.open((err?: Error | null) => {
    if (err) {
      send({ type: 'error', message: err.message });
      send({ type: 'exit' });
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      return;
    }
    send({ type: 'ready', path, baudRate });
  });

  ws.on('message', (raw) => {
    let message: any;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!port || !port.isOpen) return;
    if (message?.type === 'input' && typeof message.data === 'string') {
      port.write(Buffer.from(message.data, 'utf8'));
    } else if (message?.type === 'resize') {
      // 串口没有终端窗口尺寸协商，忽略
    } else if (message?.type === 'disconnect') {
      cleanup();
      ws.close();
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
