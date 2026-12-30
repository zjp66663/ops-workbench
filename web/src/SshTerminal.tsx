import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api, type SshHost } from './api';
import { QuickCommands } from './QuickCommands';
import { ServerDetailPanel, ServerSidePanel, useServerMetrics } from './ServerInfoPanel';
import { copyText } from './clipboard';
import { fallbackTerminalAppearance, resolveTerminalTheme } from './features/terminal/appearance';
import type { TerminalAppearance } from './settings';
import { matchCommandHistory, TerminalCommandCapture, useCommandHistory } from './features/terminal/commandHistory';
import { TerminalHistoryPopup } from './features/terminal/TerminalHistoryPopup';
import { TerminalHighlighter } from './features/terminal/highlight';

const SftpPanel = lazy(() => import('./features/sftp/SftpPanel').then((module) => ({ default: module.SftpPanel })));
const AiPanel = lazy(() => import('./AiPanel').then((module) => ({ default: module.AiPanel })));

interface Props {
  host: SshHost;
  onClose: () => void;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  visible?: boolean;
  theme?: 'dark' | 'light';
  fontSize?: number;
  appearance?: TerminalAppearance;
  onOpenNewTab?: () => void;
  onOpenAppearance?: () => void;
  syncInput?: boolean;
  syncId?: string;
  broadcastEnabled?: boolean;
  broadcastTargets?: string[];
  onSplit?: (direction: 'vertical' | 'horizontal') => void;
  onUnsplit?: () => void;
}

type Phase = 'connecting' | 'auth' | 'connected' | 'closed' | 'error';

interface TermMenuState {
  x: number;
  y: number;
  selection: string;
}

async function writeClipboardText(text: string): Promise<boolean> {
  const desktop = (window as any).desktop as { clipboardWrite?: (value: string) => Promise<void> } | undefined;
  if (desktop?.clipboardWrite) {
    try {
      await desktop.clipboardWrite(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  return copyText(text);
}

async function readClipboardText(): Promise<string> {
  const desktop = (window as any).desktop as { clipboardRead?: () => Promise<string> } | undefined;
  if (desktop?.clipboardRead) {
    try {
      return String((await desktop.clipboardRead()) ?? '');
    } catch {
      /* fall through */
    }
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return '';
  }
}

export function SshTerminal({
  host,
  onClose,
  fullscreen = false,
  onToggleFullscreen,
  visible = true,
  theme = 'dark',
  fontSize = 13,
  appearance: appearanceProp,
  onOpenNewTab,
  onOpenAppearance,
  syncInput = false,
  syncId,
  broadcastEnabled = false,
  broadcastTargets = [],
  onSplit,
  onUnsplit,
}: Props) {
  const appearance = appearanceProp ?? fallbackTerminalAppearance(fontSize);
  const terminalVisualTheme = resolveTerminalTheme(appearance.theme, theme);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [sftpReady, setSftpReady] = useState(false);
  const [dockTab, setDockTab] = useState<'ai' | null>(null);
  const [serverDetailOpen, setServerDetailOpen] = useState(false);
  const [sftpOpen, setSftpOpen] = useState(false);
  const [dockWidth, setDockWidth] = useState<number>(() => {
    const raw = Number(localStorage.getItem('k8s-console-ssh-dock-width'));
    return raw >= 260 && raw <= 560 ? raw : 330;
  });
  const [quickOpen, setQuickOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchStatus, setSearchStatus] = useState('');
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const [termMenu, setTermMenu] = useState<TermMenuState | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdValue, setCmdValue] = useState('');
  const [terminalInput, setTerminalInput] = useState('');
  const syncInputRef = useRef(false);
  syncInputRef.current = syncInput;
  const broadcastEnabledRef = useRef(false);
  broadcastEnabledRef.current = broadcastEnabled;
  const broadcastTargetsRef = useRef<string[]>([]);
  broadcastTargetsRef.current = broadcastTargets;
  const broadcastInput = (data: string) => {
    if (!broadcastEnabledRef.current || !syncId || !broadcastTargetsRef.current.length) return;
    window.dispatchEvent(new CustomEvent('k8s-ssh-broadcast-input', {
      detail: { from: syncId, data, targets: broadcastTargetsRef.current },
    }));
  };
  const cmdInputRef = useRef<HTMLInputElement>(null);
  const cmdHistoryIndexRef = useRef(-1);
  const { history: cmdHistory, record: recordCommand } = useCommandHistory(`ssh:${host.id}`);
  const captureRef = useRef(new TerminalCommandCapture());
  const suggestions = useMemo(() => matchCommandHistory(cmdHistory, terminalInput), [cmdHistory, terminalInput]);
  const cmdSuggestions = useMemo(() => matchCommandHistory(cmdHistory, cmdValue), [cmdHistory, cmdValue]);
  const suggestionsRef = useRef<string[]>([]);
  suggestionsRef.current = suggestions;
  const acceptHistoryRef = useRef<(command: string) => void>(() => {});
  const wsRef = useRef<WebSocket | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const highlighterRef = useRef<TerminalHighlighter | null>(null);
  const searchIndexRef = useRef(-1);
  const fitRef = useRef<FitAddon | null>(null);
  const hostElRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<string[]>([]);
  const reqSeqRef = useRef(0);
  const reqPendingRef = useRef(new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>());
  const aiPendingRef = useRef(new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>());
  const autoSavedTriedRef = useRef(false);
  const intentionalCloseRef = useRef(false);
  const remoteExitRef = useRef(false);
  const connectedOnceRef = useRef(false);
  const authFailedRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const transcriptRef = useRef('');
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setRetryCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryCountdown]);

  const scheduleReconnect = () => {
    if (intentionalCloseRef.current || remoteExitRef.current || authFailedRef.current || !connectedOnceRef.current) return;
    if (retryTimerRef.current !== null) return;
    const delay = Math.min(30_000, 2_000 * (2 ** reconnectAttemptRef.current));
    reconnectAttemptRef.current += 1;
    setRetryCountdown(Math.ceil(delay / 1000));
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      setRetryCountdown(0);
      setError('');
      setAttempt((value) => value + 1);
    }, delay);
  };

  // 建立 WebSocket；服务端发 ready 后等待前端发送凭据
  useEffect(() => {
    intentionalCloseRef.current = false;
    remoteExitRef.current = false;
    authFailedRef.current = false;
    autoSavedTriedRef.current = false;
    setPhase('connecting');
    setError('');
    setSftpReady(false);
    captureRef.current.clear();
    setTerminalInput('');
    transcriptRef.current = '';
    pendingRef.current = [];
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}${api.sshWsUrl(host.id)}`);
    wsRef.current = ws;
    ws.onopen = () => {
      /* 等待服务端 ready */
    };
    ws.onmessage = (event) => {
      if (wsRef.current !== ws) return;
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === 'ready') {
        if (message.hasSavedSecret && !autoSavedTriedRef.current) {
          autoSavedTriedRef.current = true;
          setPhase('connecting');
          ws.send(JSON.stringify({ type: 'auth', useSaved: true }));
        } else {
          setPhase('auth');
        }
      } else if (message.type === 'connected') {
        connectedOnceRef.current = true;
        reconnectAttemptRef.current = 0;
        setRetryCountdown(0);
        setPhase('connected');
      } else if (message.type === 'data') {
        const text = String(message.data ?? '');
        transcriptRef.current = (transcriptRef.current + text).slice(-60000);
        if (termRef.current) termRef.current.write(text);
        else pendingRef.current.push(text);
      } else if (message.type === 'exit') {
        remoteExitRef.current = message.clean !== false;
        setPhase('closed');
      } else if (message.type === 'error') {
        if (/密码|认证|密钥|指纹|auth|fingerprint|private key/i.test(String(message.message ?? ''))) {
          authFailedRef.current = true;
        }
        setError(String(message.message ?? 'SSH 连接失败'));
        setPhase('error');
      } else if (message.type === 'sftp:ready') {
        setSftpReady(true);
      } else if (message.type === 'sftp:result') {
        const pending = reqPendingRef.current.get(message.reqId);
        if (pending) {
          reqPendingRef.current.delete(message.reqId);
          pending.resolve(message.data);
        }
      } else if (message.type === 'sftp:error') {
        const pending = message.reqId != null ? reqPendingRef.current.get(message.reqId) : undefined;
        if (pending) {
          reqPendingRef.current.delete(message.reqId);
          pending.reject(new Error(String(message.message ?? 'SFTP 操作失败')));
          } else if (message.message) {
            setError(String(message.message));
          }
        } else if (message.type === 'sftp:progress') {
          window.dispatchEvent(new CustomEvent('k8s-sftp-progress', { detail: message }));
        } else if (message.type === 'ai:exec:result') {
        const pending = aiPendingRef.current.get(message.reqId);
        if (pending) {
          aiPendingRef.current.delete(message.reqId);
          if (message.ok) {
            pending.resolve({ output: String(message.output ?? ''), exitCode: message.exitCode ?? null, timedOut: Boolean(message.timedOut) });
          } else {
            pending.reject(new Error(String(message.error ?? '命令执行失败')));
          }
        }
      }
    };
    ws.onerror = () => {
      if (wsRef.current !== ws) return;
      if (phaseRef.current !== 'closed' && phaseRef.current !== 'error') {
        setError('WebSocket 连接失败');
        setPhase('error');
      }
    };
      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        for (const pending of reqPendingRef.current.values()) pending.reject(new Error('SSH 会话已关闭'));
        reqPendingRef.current.clear();
        for (const pending of aiPendingRef.current.values()) pending.reject(new Error('SSH 会话已关闭'));
        aiPendingRef.current.clear();
        if (!intentionalCloseRef.current && !remoteExitRef.current && connectedOnceRef.current) {
          setPhase('closed');
          scheduleReconnect();
        } else if (phaseRef.current !== 'error' && phaseRef.current !== 'closed') {
          setPhase('closed');
        }
      };
    return () => {
      intentionalCloseRef.current = true;
      for (const pending of reqPendingRef.current.values()) pending.reject(new Error('SSH 会话已关闭'));
      reqPendingRef.current.clear();
      for (const pending of aiPendingRef.current.values()) pending.reject(new Error('SSH 会话已关闭'));
      aiPendingRef.current.clear();
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }, [host.id, attempt]);

  const sftpRequest = useCallback(
    (type: string, payload: Record<string, any> = {}) =>
      new Promise<any>((resolve, reject) => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          reject(new Error('SSH 连接未就绪'));
          return;
        }
          const reqId = ++reqSeqRef.current;
          reqPendingRef.current.set(reqId, { resolve, reject });
          ws.send(JSON.stringify({ type, reqId, ...payload }));
          // 流式大文件传输耗时不可控，不使用固定 30 秒超时；连接关闭时由 onclose 统一拒绝
          if (type !== 'sftp:push' && type !== 'sftp:pull') {
            window.setTimeout(() => {
              const pending = reqPendingRef.current.get(reqId);
              if (pending) {
                reqPendingRef.current.delete(reqId);
                pending.reject(new Error('SFTP 请求超时'));
              }
            }, 30_000);
          }
      }),
    [],
  );

  // 当前会话可见时（多标签切换/显示 SFTP 面板）重新适配终端尺寸
  useEffect(() => {
    if (phase !== 'connected' || !visible) return;
    const timer = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
        const term = termRef.current;
        const ws = wsRef.current;
        if (term && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        /* ignore */
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [phase, dockTab, dockWidth, visible, sftpOpen]);

  const copySelection = async (explicit?: string) => {
    const text = explicit ?? termRef.current?.getSelection() ?? '';
    if (!text) return;
    await writeClipboardText(text);
    termRef.current?.focus();
  };

  const pasteTerminalText = (text: string) => {
    if (!text || phaseRef.current !== 'connected') return;
    if (text.includes('\n') || text.length > 300) {
      setPendingPaste(text);
      return;
    }
    termRef.current?.paste(text);
    termRef.current?.focus();
  };

  const pasteFromClipboard = async () => {
    if (phaseRef.current !== 'connected') return;
    const text = await readClipboardText();
    if (text) pasteTerminalText(text);
  };

  const searchTerminal = (direction: 1 | -1 = 1) => {
    const term = termRef.current;
    const query = searchQuery.trim().toLowerCase();
    if (!term || !query) return;
    const buffer = term.buffer.active;
    const matches: Array<{ line: number; column: number }> = [];
    for (let line = 0; line < buffer.length; line += 1) {
      const text = buffer.getLine(line)?.translateToString(true) ?? '';
      const column = text.toLowerCase().indexOf(query);
      if (column >= 0) matches.push({ line, column });
    }
    if (!matches.length) {
      searchIndexRef.current = -1;
      setSearchStatus('未找到');
      return;
    }
    let index = searchIndexRef.current + direction;
    if (index < 0) index = matches.length - 1;
    if (index >= matches.length) index = 0;
    searchIndexRef.current = index;
    const match = matches[index];
    term.scrollToLine(Math.max(0, match.line - Math.floor(term.rows / 2)));
    term.select(match.column, match.line, searchQuery.trim().length);
    setSearchStatus(`${index + 1}/${matches.length}`);
  };

  const clearTerminalScreen = () => {
    const term = termRef.current;
    const ws = wsRef.current;
    if (term && ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data: '\x0c' }));
    else term?.clear();
    term?.focus();
  };

  const clearRetryTimer = () => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setRetryCountdown(0);
  };

  const doReconnect = () => {
    clearRetryTimer();
    intentionalCloseRef.current = false;
    remoteExitRef.current = false;
    reconnectAttemptRef.current = 0;
    setPassword('');
    setPassphrase('');
    setError('');
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    if (!termMenu) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('.term-context-menu')) return;
      setTermMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTermMenu(null);
    };
    const closeMenu = () => setTermMenu(null);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('blur', closeMenu);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('blur', closeMenu);
    };
  }, [termMenu]);

  useEffect(() => () => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  // 连接建立后挂载终端
  useEffect(() => {
    if (phase !== 'connected') return;
    const el = hostElRef.current;
    if (!el) return;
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
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true;
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'c') {
        event.preventDefault();
        void copySelection();
        return false;
      }
      if (key === 'v') {
        event.preventDefault();
        void pasteFromClipboard();
        return false;
      }
      if (key === 'l') {
        event.preventDefault();
        clearTerminalScreen();
        return false;
      }
      if (key === 'r') {
        event.preventDefault();
        doReconnect();
        return false;
      }
      if (key === 'f') {
        event.preventDefault();
        setSearchOpen(true);
        return false;
      }
      return true;
    });
    term.open(el);
    fit.fit();
    termRef.current = term;
    const terminalTheme = resolveTerminalTheme(appearance.theme, theme);
    const highlighter = new TerminalHighlighter(term);
    highlighterRef.current = highlighter;
    highlighter.update(appearance.highlight, terminalTheme.background ?? '#000000');
    fitRef.current = fit;
    term.write(`\x1b[90m已连接到 ${host.username}@${host.host}:${host.port}\x1b[0m\r\n`);
    for (const chunk of pendingRef.current) term.write(chunk);
    pendingRef.current = [];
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
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data }));
      if (syncInputRef.current && syncId) {
        window.dispatchEvent(new CustomEvent('k8s-ssh-sync-input', { detail: { from: syncId, data } }));
      }
      broadcastInput(data);
    });
    const sendResize = () => {
      try {
        fit.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      } catch {
        /* ignore */
      }
    };
    sendResize();
    const resizeObserver = new ResizeObserver(() => sendResize());
    resizeObserver.observe(el);
    window.addEventListener('resize', sendResize);
    return () => {
      window.removeEventListener('resize', sendResize);
      resizeObserver.disconnect();
      sub.dispose();
      highlighter.dispose();
      highlighterRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [phase, host.username, host.host, host.port]);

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
    if (!syncInput || !syncId) return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; data: string }>).detail;
      if (!detail || detail.from === syncId || typeof detail.data !== 'string') return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data: detail.data }));
    };
    window.addEventListener('k8s-ssh-sync-input', handler);
    return () => window.removeEventListener('k8s-ssh-sync-input', handler);
  }, [syncInput, syncId]);

  useEffect(() => {
    if (!syncId) return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ from: string; data: string; targets: string[] }>).detail;
      if (!detail || detail.from === syncId || typeof detail.data !== 'string') return;
      if (!Array.isArray(detail.targets) || !detail.targets.includes(syncId)) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data: detail.data }));
    };
    window.addEventListener('k8s-ssh-broadcast-input', handler);
    return () => window.removeEventListener('k8s-ssh-broadcast-input', handler);
  }, [syncId]);

  const submitAuth = () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (host.auth === 'password' && !password) {
      setError('请输入 SSH 密码');
      return;
    }
    setError('');
    setPhase('connecting');
    ws.send(JSON.stringify(host.auth === 'key' ? { type: 'auth', passphrase } : { type: 'auth', password }));
  };

  const disconnect = () => {
    intentionalCloseRef.current = true;
    clearRetryTimer();
    const ws = wsRef.current;
    try {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'disconnect' }));
      ws?.close();
    } catch {
      /* ignore */
    }
    setPhase('closed');
  };

  const reconnect = () => {
    clearRetryTimer();
    intentionalCloseRef.current = false;
    remoteExitRef.current = false;
    reconnectAttemptRef.current = 0;
    setPassword('');
    setPassphrase('');
    setError('');
    setAttempt((n) => n + 1);
  };

  const close = () => {
    disconnect();
    onClose();
  };

  const aiContext = () =>
    transcriptRef.current
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\r/g, '')
      .slice(-10000);

  const execAiCommand = (
    command: string,
    timeoutMs = 60_000,
  ): Promise<{ output: string; exitCode: number | null; timedOut: boolean }> =>
    new Promise((resolve, reject) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error('SSH 连接未就绪'));
        return;
      }
      const reqId = ++reqSeqRef.current;
      aiPendingRef.current.set(reqId, { resolve, reject });
      ws.send(JSON.stringify({ type: 'ai:exec', reqId, command, timeoutMs }));
      window.setTimeout(() => {
        const pending = aiPendingRef.current.get(reqId);
        if (pending) {
          aiPendingRef.current.delete(reqId);
          pending.reject(new Error('命令执行超时'));
        }
      }, timeoutMs + 10_000);
    });

  const serverMetrics = useServerMetrics(execAiCommand, phase === 'connected' && visible);

  const sendTerminalInput = (command: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: command.endsWith('\n') ? command : `${command}\n` }));
    }
    recordCommand(command);
    captureRef.current.clear();
    setTerminalInput('');
  };

  const sendCommandBar = () => {
    const command = cmdValue.trim();
    if (!command) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const data = `${command}\n`;
    ws.send(JSON.stringify({ type: 'input', data }));
    if (syncInputRef.current && syncId) {
      window.dispatchEvent(new CustomEvent('k8s-ssh-sync-input', { detail: { from: syncId, data } }));
    }
    broadcastInput(data);
    recordCommand(command);
    captureRef.current.clear();
    setTerminalInput('');
    cmdHistoryIndexRef.current = -1;
    setCmdValue('');
    termRef.current?.focus();
  };

  const browseCommandHistory = (direction: -1 | 1) => {
    if (!cmdHistory.length) return;
    let index = cmdHistoryIndexRef.current;
    if (direction === -1) {
      index = index < 0 ? cmdHistory.length - 1 : Math.max(0, index - 1);
    } else {
      if (index < 0) return;
      index = Math.min(cmdHistory.length - 1, index + 1);
    }
    cmdHistoryIndexRef.current = index;
    setCmdValue(cmdHistory[index]);
  };

  const acceptHistoryCommand = (command: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const pending = captureRef.current.value;
    const data = `${'\x7f'.repeat(Array.from(pending).length)}${command}`;
    ws.send(JSON.stringify({ type: 'input', data }));
    if (syncInputRef.current && syncId) {
      window.dispatchEvent(new CustomEvent('k8s-ssh-sync-input', { detail: { from: syncId, data } }));
    }
    broadcastInput(data);
    captureRef.current.value = command;
    setTerminalInput(command);
    termRef.current?.focus();
  };
  acceptHistoryRef.current = acceptHistoryCommand;

  const startDockResize = (e: { clientX: number; preventDefault: () => void }) => {
    e.preventDefault();
    let latest = dockWidth;
    const onMove = (ev: MouseEvent) => {
      latest = Math.max(260, Math.min(560, window.innerWidth - ev.clientX));
      setDockWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      try {
        localStorage.setItem('k8s-console-ssh-dock-width', String(latest));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      className="ssh-view"
      onContextMenuCapture={(event) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('.ssh-dock, .ssh-head, .ssh-auth, .ssh-more-menu, .quick-menu, .term-context-menu, .sftp-workspace, .sftp-panel')) return;
        event.preventDefault();
        event.stopPropagation();
        const term = termRef.current;
        const selection = term?.getSelection() ?? '';
        const menuWidth = 230;
        const menuHeight = 430;
        const x = Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8));
        const y = Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8));
        setTermMenu({ x, y, selection });
      }}
    >
        <header className="ssh-head">
          <div>
            <div className="eyebrow">SSH 终端</div>
            <h2>{host.name} <span className="muted mono-sm">{host.username}@{host.host}:{host.port}</span></h2>
          </div>
          <div className="ssh-head-actions">
            <span className={`pill ${phase === 'connected' ? 'ok' : phase === 'error' ? 'bad' : retryCountdown > 0 ? 'warn' : 'muted'}`}>
              {phase === 'connected' ? '已连接' : phase === 'error' ? '失败' : phase === 'closed' ? (retryCountdown > 0 ? `自动重连 ${retryCountdown}s` : '已断开') : phase === 'auth' ? '等待认证' : '连接中'}
            </span>
            {phase === 'connected' && <button className="btn tiny" onClick={disconnect}>断开</button>}
            {phase === 'connected' && (
              <button
                className={`btn tiny ${sftpOpen ? 'primary' : ''}`}
                onClick={() => {
                  const next = !sftpOpen;
                  setSftpOpen(next);
                  if (next) setDockTab(null);
                }}
                title="SFTP 文件管理"
              >
                SFTP
              </button>
            )}
            {phase === 'connected' && (
              <button
                className={`btn tiny ${dockTab === 'ai' ? 'primary' : ''}`}
                onClick={() => {
                  setSftpOpen(false);
                  setDockTab((tab) => (tab === 'ai' ? null : 'ai'));
                }}
                title="AI 助手"
              >
                AI
              </button>
            )}
            <div className="ssh-more-wrap">
              <button className={`btn tiny ${moreOpen ? 'primary' : ''}`} onClick={() => setMoreOpen((v) => !v)} title="更多操作" aria-label="更多操作">
                ⋯
              </button>
              {moreOpen && (
                <div className="ssh-more-menu" role="menu">
                  {phase === 'connected' && (
                    <button
                      className="quick-item"
                      onClick={() => {
                        setSftpOpen(false);
                        setServerDetailOpen(true);
                        setMoreOpen(false);
                      }}
                    >
                      服务器信息
                    </button>
                  )}
                  {phase === 'connected' && (
                    <button
                      className="quick-item"
                      onClick={() => {
                        setQuickOpen(true);
                        setMoreOpen(false);
                      }}
                    >
                      快捷命令
                    </button>
                  )}
                  {phase === 'connected' && (
                    <button
                      className="quick-item"
                      onClick={() => {
                        setSearchOpen(true);
                        setMoreOpen(false);
                      }}
                    >
                      搜索终端
                    </button>
                  )}
                  {onToggleFullscreen && (
                    <button
                      className="quick-item"
                      onClick={() => {
                        onToggleFullscreen();
                        setMoreOpen(false);
                      }}
                    >
                      {fullscreen ? '退出全屏' : '全屏'}
                    </button>
                  )}
                  {onOpenAppearance && (
                    <button
                      className="quick-item"
                      onClick={() => {
                        setMoreOpen(false);
                        onOpenAppearance();
                      }}
                    >
                      终端外观
                    </button>
                  )}
                  <button
                    className="quick-item danger-text"
                    onClick={() => {
                      setMoreOpen(false);
                      close();
                    }}
                  >
                    关闭终端
                  </button>
                </div>
              )}
            </div>
            <div className="ssh-head-pop">
              {quickOpen && (
                <QuickCommands
                  onRun={sendTerminalInput}
                  onClose={() => setQuickOpen(false)}
                  context={{ host: host.host, username: host.username, port: host.port, folder: host.group }}
                />
              )}
            </div>
          </div>
        </header>

        {phase === 'auth' && (
          <div className="ssh-auth">
            <div className="ssh-authTitle">{host.auth === 'key' ? '私钥认证' : `输入 ${host.username}@${host.host} 的密码`}</div>
            {host.auth === 'key' ? (
              <input
                className="field"
                type="password"
                placeholder="私钥口令（私钥没有设置密码时留空）"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitAuth()}
                autoFocus
              />
            ) : (
              <input
                className="field"
                type="password"
                placeholder="SSH 密码（不会保存）"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitAuth()}
                autoFocus
              />
            )}
            <button className="btn primary" onClick={submitAuth}>连接</button>
            <span className="muted ssh-authHint">{host.auth === 'key' ? `使用私钥：${host.keyPath ?? '-'}` : '密码仅本次连接有效，不写入磁盘'}</span>
          </div>
        )}

        {error && <div className="ssh-error error-text">{error}</div>}

        {searchOpen && phase === 'connected' && (
          <div className="ssh-search-bar">
            <input
              className="field"
              autoFocus
              placeholder="搜索终端内容"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                searchIndexRef.current = -1;
                setSearchStatus('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  searchTerminal(event.shiftKey ? -1 : 1);
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setSearchOpen(false);
                  termRef.current?.focus();
                }
              }}
            />
            <button className="btn tiny" type="button" onClick={() => searchTerminal(-1)} title="上一个">↑</button>
            <button className="btn tiny" type="button" onClick={() => searchTerminal(1)} title="下一个">↓</button>
            {searchStatus && <span className="muted">{searchStatus}</span>}
            <button
              className="btn tiny"
              type="button"
              onClick={() => {
                setSearchOpen(false);
                termRef.current?.focus();
              }}
            >
              关闭
            </button>
          </div>
        )}

        {phase === 'closed' && (
          <div className="ssh-closed">
            <span className="muted">
              {retryCountdown > 0 ? `连接已断开，将在 ${retryCountdown} 秒后自动重连` : '连接已断开'}
            </span>
            <button className="btn tiny" onClick={reconnect}>重新连接</button>
          </div>
        )}

        {phase === 'connected' ? (
          <div className="ssh-body">
            {!sftpOpen && (
              <ServerSidePanel
                metrics={serverMetrics.data}
                error={serverMetrics.error}
                loading={serverMetrics.loading}
                onOpen={() => setServerDetailOpen(true)}
              />
            )}
            <div
              className="ssh-term-host"
              ref={hostElRef}
              style={{ backgroundColor: terminalVisualTheme.background, display: sftpOpen ? 'none' : undefined }}
            />
            {sftpOpen ? (
              <div className="sftp-workspace">
                <Suspense fallback={<div className="kvm-loading">正在加载 SFTP…</div>}>
                  <SftpPanel
                    ready={sftpReady}
                    request={sftpRequest}
                    sessionName={host.name}
                    sessionLabel={`${host.username}@${host.host}:${host.port}`}
                  />
                </Suspense>
              </div>
            ) : (
              dockTab && (
                <>
                  <div
                    className="ssh-dock-resizer"
                    title="拖动调整面板宽度"
                    onMouseDown={(e) => startDockResize(e)}
                  />
                  <div className="ssh-dock" style={{ width: dockWidth }}>
                    {dockTab === 'ai' && (
                      <Suspense fallback={<div className="kvm-loading">正在加载 AI 助手…</div>}>
                        <AiPanel
                          getContext={aiContext}
                          execCommand={execAiCommand}
                          hostName={host.name}
                          username={host.username}
                        />
                      </Suspense>
                    )}
                  </div>
                </>
              )
            )}
          </div>
        ) : phase !== 'auth' ? (
          <div className="ssh-placeholder muted">
            {phase === 'error' && <button className="btn" onClick={reconnect}>重试</button>}
            {phase === 'connecting' && '正在连接…'}
          </div>
        ) : null}

        {cmdOpen && (
          <div className="ssh-cmd-wrap">
            {cmdValue.trim() && cmdSuggestions.length > 0 && (
              <div className="ssh-cmd-suggestions" role="listbox" aria-label="历史命令建议">
                {cmdSuggestions.map((command, index) => (
                  <button
                    key={command}
                    className="ssh-cmd-suggestion"
                    onClick={() => {
                      setCmdValue(command);
                      cmdHistoryIndexRef.current = -1;
                      cmdInputRef.current?.focus();
                    }}
                  >
                    <span>{command}</span>
                    {index === 0 && <kbd>Tab</kbd>}
                  </button>
                ))}
              </div>
            )}
            <div className="ssh-cmd-bar">
              <span className="ssh-cmd-prefix">$</span>
              <input
              ref={cmdInputRef}
              className="ssh-cmd-input"
              value={cmdValue}
              onChange={(event) => {
                setCmdValue(event.target.value);
                cmdHistoryIndexRef.current = -1;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  sendCommandBar();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setCmdOpen(false);
                  termRef.current?.focus();
                } else if (event.key === 'Tab' && cmdSuggestions.length) {
                  event.preventDefault();
                  setCmdValue(cmdSuggestions[0]);
                  cmdHistoryIndexRef.current = -1;
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  browseCommandHistory(-1);
                } else if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  browseCommandHistory(1);
                }
              }}
              placeholder={phase === 'connected' ? '输入命令并回车发送（↑↓ 历史）' : '连接后可输入命令'}
              disabled={phase !== 'connected'}
              spellCheck={false}
              autoComplete="off"
              />
              <button className="btn tiny primary" disabled={phase !== 'connected'} onClick={sendCommandBar}>
              发送
              </button>
              <button
              className="btn tiny ghost"
              title="关闭命令输入"
              onClick={() => {
                setCmdOpen(false);
                termRef.current?.focus();
              }}
              >
               ×
              </button>
            </div>
          </div>
        )}

        {!cmdOpen && !sftpOpen && (
      <TerminalHistoryPopup suggestions={suggestions} onPick={acceptHistoryCommand} />
        )}

        {termMenu && (
          <div
            className="term-context-menu"
            style={{ left: termMenu.x, top: termMenu.y }}
            role="menu"
            onContextMenu={(event) => event.preventDefault()}
          >
            <button
              className="ctx-item"
              role="menuitem"
              disabled={!termMenu.selection}
              onClick={() => {
                const selection = termMenu.selection || termRef.current?.getSelection() || '';
                void copySelection(selection);
                setTermMenu(null);
              }}
            >
              <span>复制</span><span className="ctx-shortcut">Ctrl+Shift+C</span>
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              disabled={phase !== 'connected'}
              onClick={() => {
                setTermMenu(null);
                void pasteFromClipboard();
              }}
            >
              <span>粘贴</span><span className="ctx-shortcut">Ctrl+Shift+V</span>
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              disabled={!termMenu.selection || phase !== 'connected'}
              onClick={() => {
                pasteTerminalText(termMenu.selection);
                setTermMenu(null);
              }}
            >
              <span>粘贴选中文本</span>
            </button>
            <div className="ctx-sep" />
            <button
              className="ctx-item"
              role="menuitem"
              disabled={phase !== 'connected'}
              onClick={() => {
                setTermMenu(null);
                termRef.current?.selectAll();
                termRef.current?.focus();
              }}
            >
              <span>全选</span>
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              disabled={phase !== 'connected'}
              onClick={() => {
                setTermMenu(null);
                clearTerminalScreen();
              }}
            >
              <span>清屏</span><span className="ctx-shortcut">Ctrl+Shift+L</span>
            </button>
            <div className="ctx-sep" />
            <button
              className="ctx-item"
              role="menuitem"
              onClick={() => {
                setTermMenu(null);
                doReconnect();
              }}
            >
              <span>重新连接</span><span className="ctx-shortcut">Ctrl+Shift+R</span>
            </button>
            <button
              className="ctx-item danger"
              role="menuitem"
              disabled={phase !== 'connected'}
              onClick={() => {
                setTermMenu(null);
                disconnect();
              }}
            >
              <span>断开连接</span>
            </button>
            <div className="ctx-sep" />
            {onOpenNewTab && (
              <button
                className="ctx-item"
                role="menuitem"
                onClick={() => {
                  setTermMenu(null);
                  onOpenNewTab();
                }}
              >
                <span>新建标签（同主机）</span>
              </button>
            )}
            <button
              className="ctx-item"
              role="menuitem"
              onClick={() => {
                setTermMenu(null);
                setQuickOpen(true);
              }}
            >
              <span>快捷命令</span>
            </button>
            <button
              className="ctx-item"
              role="menuitem"
              disabled={phase !== 'connected'}
              onClick={() => {
                setTermMenu(null);
                setCmdOpen(true);
                window.setTimeout(() => cmdInputRef.current?.focus(), 50);
              }}
            >
              <span>命令输入</span>
            </button>
            {onSplit && (
              <>
                <button
                  className="ctx-item"
                  role="menuitem"
                  onClick={() => {
                    setTermMenu(null);
                    onSplit('vertical');
                  }}
                >
                  <span>垂直分屏</span>
                </button>
                <button
                  className="ctx-item"
                  role="menuitem"
                  onClick={() => {
                    setTermMenu(null);
                    onSplit('horizontal');
                  }}
                >
                  <span>水平分屏</span>
                </button>
              </>
            )}
            {onUnsplit && (
              <button
                className="ctx-item"
                role="menuitem"
                onClick={() => {
                  setTermMenu(null);
                  onUnsplit();
                }}
              >
                <span>关闭分屏</span>
              </button>
            )}
            {onToggleFullscreen && (
              <button
                className="ctx-item"
                role="menuitem"
                onClick={() => {
                  setTermMenu(null);
                  onToggleFullscreen();
                }}
              >
                <span>{fullscreen ? '退出全屏' : '全屏终端'}</span>
              </button>
            )}
            <div className="ctx-sep" />
            <button
              className="ctx-item danger"
              role="menuitem"
              onClick={() => {
                setTermMenu(null);
                close();
              }}
            >
              <span>关闭终端</span>
            </button>
          </div>
        )}
        {phase === 'connected' && (
          <ServerDetailPanel
            open={serverDetailOpen}
            metrics={serverMetrics.data}
            error={serverMetrics.error}
            loading={serverMetrics.loading}
            host={{ name: host.name, username: host.username, host: host.host, port: host.port }}
            onClose={() => setServerDetailOpen(false)}
            onRefresh={() => void serverMetrics.refresh()}
          />
        )}
        {pendingPaste !== null && (
          <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setPendingPaste(null)}>
            <div className="modal paste-confirm-modal" role="dialog" aria-label="确认粘贴">
              <header>
                <h2>确认粘贴多行内容</h2>
                <button className="btn tiny" onClick={() => setPendingPaste(null)}>取消</button>
              </header>
              <div className="setting-hint">
                即将粘贴 {pendingPaste.length.toLocaleString()} 个字符，包含 {pendingPaste.split('\n').length - 1} 个换行。多行内容可能立即执行多条命令。
              </div>
              <pre className="paste-confirm-preview">{pendingPaste.slice(0, 3000)}</pre>
              <footer className="modal-footer">
                <div className="spacer" />
                <button className="btn" onClick={() => setPendingPaste(null)}>取消</button>
                <button
                  className="btn primary"
                  onClick={() => {
                    const text = pendingPaste;
                    setPendingPaste(null);
                    termRef.current?.paste(text);
                    termRef.current?.focus();
                  }}
                >
                  确认粘贴
                </button>
              </footer>
            </div>
          </div>
        )}
    </div>
  );
}
