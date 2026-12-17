import { useEffect, useRef, useState } from 'react';
import RFB from '@novnc/novnc';
import { api } from '../../api';

interface Props {
  host: string;
  port: number;
  password?: string;
  visible?: boolean;
  onClose: () => void;
}

type Status = 'connecting' | 'connected' | 'disconnected' | 'error';

export function VncPanel({ host, port, password, visible = true, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const target = containerRef.current;
    if (!target) return;
    let rfb: any = null;
    let disposed = false;
    setStatus('connecting');
    setError('');
    try {
      rfb = new RFB(target, api.vncWsUrl(host, port), {
        credentials: { password: password ?? '' },
        shared: true,
      });
      rfb.scaleViewport = true;
      rfb.resizeSession = true;
      rfb.background = '#000000';
      rfb.addEventListener('connect', () => {
        if (!disposed) setStatus('connected');
      });
      rfb.addEventListener('disconnect', () => {
        if (!disposed) {
          setStatus((prev) => (prev === 'error' ? prev : 'disconnected'));
        }
      });
      rfb.addEventListener('credentialsrequired', () => {
        if (disposed) return;
        const value = window.prompt('VNC 需要密码：');
        if (value !== null) rfb?.sendCredentials({ password: value });
      });
      rfb.addEventListener('securityfailure', (event: any) => {
        if (!disposed) {
          setError(event?.detail?.reason || 'VNC 认证失败');
          setStatus('error');
        }
      });
    } catch (err: any) {
      setError(err?.message ?? String(err));
      setStatus('error');
    }
    return () => {
      disposed = true;
      try {
        rfb?.disconnect();
      } catch {
        /* ignore */
      }
    };
  }, [host, port, password, attempt]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => {
      try {
        containerRef.current?.querySelector('canvas')?.focus?.();
      } catch {
        /* ignore */
      }
    }, 100);
    return () => window.clearTimeout(timer);
  }, [visible]);

  return (
    <div className="ssh-view vnc-view">
      <header className="ssh-head">
        <div>
          <div className="eyebrow">VNC</div>
          <h2>
            {host}:{port}{' '}
            <span className="muted mono-sm">
              {status === 'connected' ? '已连接' : status === 'connecting' ? '连接中' : status === 'error' ? '失败' : '已断开'}
            </span>
          </h2>
        </div>
        <div className="ssh-head-actions">
          <span className={`pill ${status === 'connected' ? 'ok' : status === 'error' ? 'bad' : 'muted'}`}>
            {status === 'connected' ? '已连接' : status === 'error' ? '失败' : status === 'disconnected' ? '已断开' : '连接中'}
          </span>
          <button className="btn tiny" onClick={() => setAttempt((value) => value + 1)}>重启</button>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </div>
      </header>
      {error && <div className="ssh-error error-text">{error}</div>}
      <div className="vnc-container" ref={containerRef} />
    </div>
  );
}
