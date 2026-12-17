import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

interface Props {
  url: string;
  title: string;
  subtitle: string;
  visible?: boolean;
  theme?: 'dark' | 'light';
  fontSize?: number;
  onClose: () => void;
}

const THEME_DARK = { background: '#0b0c0e', foreground: '#eceae5', cursor: '#d9b36c', selectionBackground: 'rgba(217, 179, 108, 0.25)' };
const THEME_LIGHT = { background: '#f4f2ee', foreground: '#1b1a18', cursor: '#8c6a2e', selectionBackground: 'rgba(140, 106, 46, 0.22)' };

type Status = 'connecting' | 'ready' | 'closed' | 'error';

export function SocketTerminal({ url, title, subtitle, visible = true, theme = 'dark', fontSize = 13, onClose }: Props) {
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const hostRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const term = new Terminal({
      fontSize,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      cursorBlink: true,
      theme: theme === 'light' ? THEME_LIGHT : THEME_DARK,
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
    const observer = new ResizeObserver(() => {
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

  useEffect(() => {
    let disposed = false;
    setStatus('connecting');
    setError('');
    readyRef.current = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err: any) {
      setError(err?.message ?? String(err));
      setStatus('error');
      return;
    }
    wsRef.current = ws;
    ws.onopen = () => {
      /* wait ready */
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
      } else if (message?.type === 'error') {
        setError(String(message.message ?? '连接错误'));
        setStatus('error');
      } else if (message?.type === 'exit') {
        readyRef.current = false;
        setStatus('closed');
        term.write('\r\n\x1b[90m[连接已关闭]\x1b[0m\r\n');
      }
    };
    ws.onerror = () => {
      if (!disposed) {
        setError('连接失败');
        setStatus('error');
      }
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
  }, [url, attempt]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = theme === 'light' ? THEME_LIGHT : THEME_DARK;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  return (
    <div className="ssh-view socket-term-view">
      <header className="ssh-head">
        <div>
          <div className="eyebrow">{title}</div>
          <h2>
            {subtitle} <span className="muted mono-sm">{status === 'ready' ? '已连接' : status === 'connecting' ? '连接中' : status === 'error' ? '失败' : '已断开'}</span>
          </h2>
        </div>
        <div className="ssh-head-actions">
          <span className={`pill ${status === 'ready' ? 'ok' : status === 'error' ? 'bad' : 'muted'}`}>
            {status === 'ready' ? '已连接' : status === 'error' ? '失败' : status === 'closed' ? '已断开' : '连接中'}
          </span>
          <button className="btn tiny" title="清屏" onClick={() => termRef.current?.clear()}>清屏</button>
          <button className="btn tiny" title="重新连接" onClick={() => setAttempt((value) => value + 1)}>重启</button>
          <button className="btn tiny" title="关闭" onClick={onClose}>关闭</button>
        </div>
      </header>
      {error && <div className="ssh-error error-text">{error}</div>}
      <div className="ssh-body">
        <div className="ssh-term-host" ref={hostRef} />
      </div>
    </div>
  );
}
