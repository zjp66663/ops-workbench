import { createConnection, type Socket } from 'node:net';
import type { WebSocket } from 'ws';

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;
const OPT_ECHO = 1;
const OPT_SGA = 3;
const OPT_TTYPE = 24;
const OPT_NAWS = 31;

export function handleTelnetWebSocket(ws: WebSocket, host: string, port: number): void {
  let socket: Socket | null = null;
  let disposed = false;
  let state = 0; // 0 normal, 1 IAC, 2 option, 3 SB, 4 SB IAC
  let command = 0;
  let option = 0;
  let output: number[] = [];

  const send = (message: any) => {
    if (!disposed && ws.readyState === 1) ws.send(JSON.stringify(message));
  };
  const telnetWrite = (bytes: number[]) => {
    if (socket && !socket.destroyed) socket.write(Buffer.from(bytes));
  };
  const negotiate = (cmd: number, opt: number) => {
    if (cmd === DO) telnetWrite([IAC, [OPT_ECHO, OPT_SGA, OPT_TTYPE, OPT_NAWS].includes(opt) ? WILL : WONT, opt]);
    else if (cmd === WILL) telnetWrite([IAC, [OPT_ECHO, OPT_SGA].includes(opt) ? DO : DONT, opt]);
  };
  const flushOutput = () => {
    if (output.length) {
      send({ type: 'output', data: Buffer.from(output).toString('utf8') });
      output = [];
    }
  };

  try {
    socket = createConnection({ host, port });
  } catch (err: any) {
    send({ type: 'error', message: err?.message ?? String(err) });
    ws.close();
    return;
  }

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    try {
      socket?.destroy();
    } catch {
      /* ignore */
    }
  };

  socket.on('connect', () => {
    send({ type: 'ready' });
    // 客户端声明基础 Telnet 能力，方便服务端协商终端类型与窗口大小
    telnetWrite([IAC, WILL, OPT_TTYPE, IAC, WILL, OPT_NAWS, IAC, WILL, OPT_SGA]);
  });

  socket.on('data', (chunk: Buffer) => {
    for (const byte of chunk) {
      if (state === 0) {
        if (byte === IAC) state = 1;
        else output.push(byte);
      } else if (state === 1) {
        if (byte === IAC) {
          output.push(IAC);
          state = 0;
        } else if (byte === DO || byte === DONT || byte === WILL || byte === WONT) {
          command = byte;
          state = 2;
        } else if (byte === SB) {
          state = 3;
        } else {
          state = 0;
        }
      } else if (state === 2) {
        option = byte;
        negotiate(command, option);
        state = 0;
      } else if (state === 3) {
        if (byte === IAC) state = 4;
      } else if (state === 4) {
        state = byte === SE ? 0 : 3;
      }
    }
    flushOutput();
  });

  socket.on('error', (err) => {
    send({ type: 'error', message: err?.message ?? String(err) });
  });
  socket.on('close', () => {
    send({ type: 'exit' });
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  });

  ws.on('message', (raw) => {
    let message: any;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!socket || socket.destroyed) return;
    if (message?.type === 'input' && typeof message.data === 'string') {
      socket.write(Buffer.from(message.data, 'utf8'));
    } else if (message?.type === 'resize') {
      const cols = Math.max(1, Math.min(500, Number(message.cols) || 80));
      const rows = Math.max(1, Math.min(200, Number(message.rows) || 24));
      telnetWrite([IAC, SB, OPT_NAWS, (cols >> 8) & 0xff, cols & 0xff, (rows >> 8) & 0xff, rows & 0xff, IAC, SE]);
    } else if (message?.type === 'disconnect') {
      cleanup();
      ws.close();
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
