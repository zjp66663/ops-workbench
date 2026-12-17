// 本机终端：通过 WebSocket + node-pty 驱动本机 PowerShell（Windows）或 bash（其他平台），
// 提供真正的 PTY 交互能力（vim/top、Tab 补全、Ctrl+C 等）。
import { homedir } from 'node:os';
import * as pty from 'node-pty';
import type { WebSocket } from 'ws';

export function handleLocalTerminalWebSocket(ws: WebSocket): void {
  let proc: pty.IPty | null = null;
  let disposed = false;

  const send = (message: any) => {
    if (!disposed && ws.readyState === 1) ws.send(JSON.stringify(message));
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    const current = proc;
    proc = null;
    try {
      current?.kill();
    } catch {
      /* ignore */
    }
  };

  try {
    const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/bash';
    const args = process.platform === 'win32' ? ['-NoLogo', '-NoProfile'] : [];
    const cwd = process.env.USERPROFILE || homedir();
    proc = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd,
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
      },
    });
    send({ type: 'ready' });
  } catch (err: any) {
    send({ type: 'output', data: `\r\n无法启动本地终端：${err?.message ?? err}\r\n` });
    send({ type: 'exit', code: -1 });
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    return;
  }

  proc.onData((data: string) => send({ type: 'output', data }));
  proc.onExit(({ exitCode, signal }) => {
    send({ type: 'exit', code: exitCode, signal });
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
    if (!proc) return;
    if (message?.type === 'input' && typeof message.data === 'string') {
      try {
        proc.write(message.data);
      } catch (err: any) {
        send({ type: 'output', data: `\r\n写入输入失败：${err?.message ?? err}\r\n` });
      }
    } else if (message?.type === 'resize') {
      const cols = Math.max(2, Math.min(500, Number(message.cols) || 120));
      const rows = Math.max(1, Math.min(200, Number(message.rows) || 30));
      try {
        proc.resize(cols, rows);
      } catch {
        /* ignore */
      }
    } else if (message?.type === 'disconnect') {
      cleanup();
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
}
