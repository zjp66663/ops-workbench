// 本机终端：通过本地 WebSocket 连接 node-pty 驱动的 PowerShell/bash，提供真正 PTY 交互。
import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api } from '../../api';

interface Props {
  visible?: boolean;
  fullscreen?: boolean;
  theme?: 'dark' | 'light';
  fontSize?: number;
  onToggleFullscreen?: () => void;
  onClose: () => void;
}

const LOCAL_THEME_DARK = {
  background: '#0b0c0e',
  foreground: '#eceae5',
  cursor: '#d9b36c',
  selectionBackground: 'rgba(217, 179, 108, 0.25)',
};
const LOCAL_THEME_LIGHT = {
  background: '#f4f2ee',
  foreground: '#1b1a18',
  cursor: '#8c6a2e',
  selectionBackground: 'rgba(140, 106, 46, 0.22)',
};

type Status = 'connecting' | 'ready' | 'closed' | 'error';

export function LocalTerminal({ visible = true, fullscreen = false, theme = 'dark', fontSize = 13, onToggleFullscreen, onClose }: Props) {
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const hostElRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const readyRef = useRef(false);

  const sendResize = () => {
    const term = termRef.current;
    const ws = wsRef.current;
    if (!term || !ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      fitRef.current?.fit();
      if (term.cols > 0 && term.rows > 0) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    } catch {
      /* ignore */
    }
  };

  // 挂载 xterm
  useEffect(() => {
    const el = hostElRef.current;
    if (!el) return;
    const term = new Terminal({
      fontSize,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      cursorBlink: true,
      theme: theme === 'light' ? LOCAL_THEME_LIGHT : LOCAL_THEME_DARK,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      /* ignore */
    }
    termRef.current = term;
    fitRef.current = fit;
    const sub = term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && readyRef.current) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return;
      try {
        fit.fit();
      } catch {
        /* ignore */
      }
      sendResize();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      sub.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 建立/重建 PTY WebSocket
  useEffect(() => {
    let disposed = false;
    setStatus('connecting');
    setError('');
    readyRef.current = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${api.localTerminalWsUrl()}`);
    wsRef.current = ws;

    ws.onopen = () => {
      /* 等待服务端 ready */
    };
    ws.onmessage = (event) => {
      if (disposed) return;
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const term = termRef.current;
      if (!term) return;
      if (message?.type === 'output' && typeof message.data === 'string') {
        term.write(message.data);
      } else if (message?.type === 'ready') {
        readyRef.current = true;
        setStatus('ready');
        sendResize();
        term.focus();
      } else if (message?.type === 'exit') {
        readyRef.current = false;
        setStatus('closed');
        term.write(`\r\n\x1b[90m[本地终端已退出，退出码 ${message.code ?? '未知'}]\x1b[0m\r\n`);
      }
    };
    ws.onerror = () => {
      if (disposed) return;
      setError('本地终端连接失败');
      setStatus('error');
    };
    ws.onclose = () => {
      if (disposed) return;
      readyRef.current = false;
      setStatus((prev) => (prev === 'error' ? prev : 'closed'));
    };
    return () => {
      disposed = true;
      readyRef.current = false;
      try {
        ws.send(JSON.stringify({ type: 'disconnect' }));
      } catch {
        /* ignore */
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = theme === 'light' ? LOCAL_THEME_LIGHT : LOCAL_THEME_DARK;
  }, [theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = fontSize;
    try {
      fitRef.current?.fit();
    } catch {
      /* ignore */
    }
    sendResize();
  }, [fontSize]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
      } catch {
        /* ignore */
      }
      sendResize();
      termRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const clearScreen = () => {
    const term = termRef.current;
    if (!term) return;
    term.clear();
    term.focus();
  };

  const restart = () => {
    setError('');
    termRef.current?.write('\r\n\x1b[90m正在重新连接本地终端…\x1b[0m\r\n');
    setAttempt((value) => value + 1);
  };

  const close = () => {
    try {
      wsRef.current?.send(JSON.stringify({ type: 'disconnect' }));
      wsRef.current?.close();
    } catch {
      /* ignore */
    }
    onClose();
  };

  return (
    <div className="ssh-view local-term-view">
      <header className="ssh-head">
        <div>
          <div className="eyebrow">本地终端</div>
          <h2>
            PowerShell / 本机 shell <span className="muted mono-sm">PTY</span>
          </h2>
        </div>
        <div className="ssh-head-actions">
          <span className={`pill ${status === 'ready' ? 'ok' : status === 'error' ? 'bad' : 'muted'}`}>
            {status === 'ready' ? '已连接' : status === 'error' ? '失败' : status === 'closed' ? '已断开' : '连接中'}
          </span>
          <button
            className="btn tiny"
            title="清屏"
            onClick={() => {
              clearScreen();
              termRef.current?.focus();
            }}
          >
            清屏
          </button>
          <button
            className="btn tiny"
            title="重新连接"
            onClick={() => {
              restart();
              termRef.current?.focus();
            }}
          >
            重启
          </button>
          {onToggleFullscreen && (
            <button className="btn tiny" onClick={onToggleFullscreen} title={fullscreen ? '退出全屏' : '全屏终端'}>
              {fullscreen ? '退出全屏' : '全屏'}
            </button>
          )}
          <button className="btn tiny" onClick={close} title="关闭本地终端">
            关闭
          </button>
        </div>
      </header>
      {error && <div className="ssh-error error-text">{error}</div>}
      <div className="ssh-body">
        <div className="ssh-term-host" ref={hostElRef} />
      </div>
    </div>
  );
}
