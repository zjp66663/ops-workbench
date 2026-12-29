// 本机终端：通过本地 WebSocket 连接 node-pty 驱动的 PowerShell/bash，提供真正 PTY 交互。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api } from '../../api';
import { fallbackTerminalAppearance, resolveTerminalTheme } from './appearance';
import type { TerminalAppearance } from '../../settings';
import { matchCommandHistory, TerminalCommandCapture, useCommandHistory } from './commandHistory';
import { TerminalHistoryPopup } from './TerminalHistoryPopup';
import { TerminalHighlighter } from './highlight';

interface Props {
  visible?: boolean;
  fullscreen?: boolean;
  theme?: 'dark' | 'light';
  fontSize?: number;
  appearance?: TerminalAppearance;
  onToggleFullscreen?: () => void;
  onClose: () => void;
}

type Status = 'connecting' | 'ready' | 'closed' | 'error';

export function LocalTerminal({ visible = true, fullscreen = false, theme = 'dark', fontSize = 13, appearance: appearanceProp, onToggleFullscreen, onClose }: Props) {
  const appearance = appearanceProp ?? fallbackTerminalAppearance(fontSize);
  const terminalVisualTheme = resolveTerminalTheme(appearance.theme, theme);
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [terminalInput, setTerminalInput] = useState('');
  const hostElRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const highlighterRef = useRef<TerminalHighlighter | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const readyRef = useRef(false);
  const captureRef = useRef(new TerminalCommandCapture());
  const { history: commandHistory, record: recordCommand } = useCommandHistory('local');
  const suggestions = useMemo(() => matchCommandHistory(commandHistory, terminalInput), [commandHistory, terminalInput]);
  const suggestionsRef = useRef<string[]>([]);
  suggestionsRef.current = suggestions;
  const acceptHistoryRef = useRef<(command: string) => void>(() => {});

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

  const acceptHistoryCommand = (command: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !readyRef.current) return;
    const pending = captureRef.current.value;
    ws.send(JSON.stringify({ type: 'input', data: `${'\x7f'.repeat(Array.from(pending).length)}${command}` }));
    captureRef.current.value = command;
    setTerminalInput(command);
    termRef.current?.focus();
  };
  acceptHistoryRef.current = acceptHistoryCommand;

  // 挂载 xterm
  useEffect(() => {
    const el = hostElRef.current;
    if (!el) return;
    captureRef.current.clear();
    setTerminalInput('');
    const term = new Terminal({
      fontSize: appearance.fontSize,
      fontFamily: appearance.fontFamily,
      lineHeight: appearance.lineHeight,
      letterSpacing: appearance.letterSpacing,
      cursorStyle: appearance.cursorStyle,
      cursorBlink: appearance.cursorBlink,
      theme: resolveTerminalTheme(appearance.theme, theme),
      scrollback: appearance.scrollback,
      allowProposedApi: true,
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
    const terminalTheme = resolveTerminalTheme(appearance.theme, theme);
    const highlighter = new TerminalHighlighter(term);
    highlighterRef.current = highlighter;
    highlighter.update(appearance.highlight, terminalTheme.background ?? '#000000');
    const sub = term.onData((data) => {
      if (data === '\t' && suggestionsRef.current.length) {
        const choice = suggestionsRef.current[0];
        if (choice) {
          acceptHistoryRef.current(choice);
          return;
        }
      }
      const completed = captureRef.current.consume(data);
      for (const command of completed) recordCommand(command);
      setTerminalInput(captureRef.current.value);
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
      highlighter.dispose();
      highlighterRef.current = null;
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
    if (termRef.current) termRef.current.options.theme = resolveTerminalTheme(appearance.theme, theme);
    highlighterRef.current?.update(
      appearance.highlight,
      resolveTerminalTheme(appearance.theme, theme).background ?? '#000000',
    );
  }, [appearance.theme, appearance.highlight, theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = appearance.fontSize;
    term.options.fontFamily = appearance.fontFamily;
    term.options.lineHeight = appearance.lineHeight;
    term.options.letterSpacing = appearance.letterSpacing;
    term.options.cursorStyle = appearance.cursorStyle;
    term.options.cursorBlink = appearance.cursorBlink;
    term.options.scrollback = appearance.scrollback;
    try {
      fitRef.current?.fit();
    } catch {
      /* ignore */
    }
    sendResize();
  }, [
    appearance.fontSize,
    appearance.fontFamily,
    appearance.lineHeight,
    appearance.letterSpacing,
    appearance.cursorStyle,
    appearance.cursorBlink,
    appearance.scrollback,
  ]);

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
        <div className="ssh-term-host" ref={hostElRef} style={{ backgroundColor: terminalVisualTheme.background }} />
      </div>
      <TerminalHistoryPopup suggestions={suggestions} onPick={acceptHistoryCommand} />
    </div>
  );
}
