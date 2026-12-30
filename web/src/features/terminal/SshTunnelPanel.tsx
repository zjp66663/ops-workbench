import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { copyText } from '../../clipboard';

interface TunnelOptions {
  mode?: 'local' | 'remote' | 'dynamic';
  hostId?: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  localPort?: number;
  remoteHost: string;
  remotePort: number;
  remoteListenPort?: number;
}

interface Props {
  options: TunnelOptions;
  visible?: boolean;
  onClose: () => void;
}

type Status = 'connecting' | 'ready' | 'error' | 'closed';

export function SshTunnelPanel({ options, visible = true, onClose }: Props) {
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [localPort, setLocalPort] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let disposed = false;
    setStatus('connecting');
    setError('');
    setLocalPort(null);
    let ws: WebSocket;
    try {
      ws = new WebSocket(api.sshTunnelWsUrl());
    } catch (err: any) {
      setError(err?.message ?? String(err));
      setStatus('error');
      return;
    }
    wsRef.current = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'start',
          ...options,
        }),
      );
    };
    ws.onmessage = (event) => {
      if (disposed) return;
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message?.type === 'ready') {
        setLocalPort(Number(message.localPort) || null);
        setStatus('ready');
      } else if (message?.type === 'error') {
        setError(String(message.message ?? '隧道错误'));
        setStatus('error');
      } else if (message?.type === 'exit') {
        setStatus('closed');
      }
    };
    ws.onerror = () => {
      if (!disposed) {
        setError('SSH 隧道连接失败');
        setStatus('error');
      }
    };
    ws.onclose = () => {
      if (!disposed) {
        setLocalPort(null);
        setStatus((prev) => (prev === 'error' ? prev : 'closed'));
      }
    };
    return () => {
      disposed = true;
      try {
        ws.send(JSON.stringify({ type: 'stop' }));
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
  }, [attempt, options.host, options.port, options.username, options.password, options.localPort, options.remoteHost, options.remotePort, options.remoteListenPort, options.mode]);

  useEffect(() => {
    if (visible) {
      /* 保持连接，切换标签不主动断开 */
    }
  }, [visible]);

  const address = localPort ? `127.0.0.1:${localPort}` : '';
  const remoteListen = options.mode === 'remote' && options.remoteListenPort
    ? `127.0.0.1:${options.remoteListenPort}`
    : '';
  const stop = () => {
    try {
      wsRef.current?.send(JSON.stringify({ type: 'stop' }));
      wsRef.current?.close();
    } catch {
      /* ignore */
    }
    setStatus('closed');
    setLocalPort(null);
  };

  return (
    <div className="ssh-view tunnel-view">
      <header className="ssh-head">
        <div>
              <div className="eyebrow">SSH 隧道 · {options.mode === 'remote' ? '远程转发' : options.mode === 'dynamic' ? '动态 SOCKS5' : '本地转发'}</div>
          <h2>
            {options.username}@{options.host}:{options.port}{' '}
            <span className="muted mono-sm">→ {options.remoteHost}:{options.remotePort}</span>
          </h2>
        </div>
        <div className="ssh-head-actions">
          <span className={`pill ${status === 'ready' ? 'ok' : status === 'error' ? 'bad' : 'muted'}`}>
            {status === 'ready' ? '运行中' : status === 'error' ? '失败' : status === 'closed' ? '已停止' : '连接中'}
          </span>
          <button className="btn tiny" onClick={() => setAttempt((value) => value + 1)}>重连</button>
          <button className="btn tiny danger" disabled={status !== 'ready'} onClick={stop}>停止</button>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </div>
      </header>
      {error && <div className="ssh-error error-text">{error}</div>}
      <div className="tunnel-body">
        <div className="tunnel-card">
          <div className="tunnel-row"><span>SSH 主机</span><b>{options.username}@{options.host}:{options.port}</b></div>
          {options.mode === 'remote' ? (
            <>
              <div className="tunnel-row"><span>远程监听</span><b className="mono-sm">{remoteListen || '未配置'}</b></div>
              <div className="tunnel-row"><span>本地目标</span><b>{options.remoteHost}:{options.remotePort}</b></div>
            </>
          ) : options.mode === 'dynamic' ? (
            <div className="tunnel-row"><span>本地 SOCKS5</span><b className="mono-sm">{address || (status === 'ready' ? '—' : '等待分配…')}</b></div>
          ) : (
            <>
              <div className="tunnel-row"><span>远程目标</span><b>{options.remoteHost}:{options.remotePort}</b></div>
              <div className="tunnel-row"><span>本地监听</span><b className="mono-sm">{address || (status === 'ready' ? '—' : '等待分配…')}</b></div>
            </>
          )}
          {address && options.mode !== 'remote' && (
            <div className="tunnel-actions">
              <button className="btn tiny primary" onClick={() => void copyText(address)}>复制本地地址</button>
              {options.mode !== 'dynamic' && <button className="btn tiny" onClick={() => window.open(`http://${address}`, '_blank', 'noopener')}>在浏览器打开</button>}
            </div>
          )}
          <p className="muted tunnel-hint">
            {options.mode === 'remote'
              ? '远程监听端口由远端 SSH 主机开放，再转发到本机目标。关闭此标签或点击停止会结束转发；密码不会保存到磁盘。'
              : '本地监听只使用 127.0.0.1。关闭此标签或点击停止会结束转发；密码不会保存到磁盘。'}
          </p>
        </div>
      </div>
    </div>
  );
}
