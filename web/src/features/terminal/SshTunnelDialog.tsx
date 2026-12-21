import { useEffect, useState } from 'react';
import type { SshHost } from '../../api';
import type { TerminalSessionOptions } from './persistence';

interface Props {
  onClose: () => void;
  onConnect: (kind: 'tunnel', host: SshHost, options: TerminalSessionOptions) => void;
  initialHost?: SshHost;
  initialOptions?: TerminalSessionOptions;
}

export function SshTunnelDialog({ onClose, onConnect, initialHost, initialOptions }: Props) {
  const tunnel = initialOptions?.tunnel;
  const editing = Boolean(initialHost || initialOptions);
  const [name, setName] = useState(initialHost?.name ?? '');
  const [host, setHost] = useState(tunnel?.host ?? initialHost?.host ?? '');
  const [port, setPort] = useState(String(tunnel?.port ?? initialHost?.port ?? 22));
  const [username, setUsername] = useState(tunnel?.username ?? initialHost?.username ?? 'root');
  const [password, setPassword] = useState(tunnel?.password ?? '');
  const [localPort, setLocalPort] = useState(tunnel?.localPort ? String(tunnel.localPort) : '');
  const [remoteHost, setRemoteHost] = useState(tunnel?.remoteHost ?? '127.0.0.1');
  const [remotePort, setRemotePort] = useState(String(tunnel?.remotePort ?? 80));
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = () => {
    setError('');
    const h = host.trim();
    const u = username.trim();
    const sshPort = Number(port);
    const rHost = remoteHost.trim();
    const rPort = Number(remotePort);
    const lPort = localPort.trim() ? Number(localPort) : 0;
    if (!h || !u) {
      setError('请输入 SSH 主机和用户名。');
      return;
    }
    if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
      setError('SSH 端口必须是 1-65535 的整数。');
      return;
    }
    if (!rHost || !Number.isInteger(rPort) || rPort < 1 || rPort > 65535) {
      setError('远程目标主机和端口必须有效。');
      return;
    }
    if (!Number.isInteger(lPort) || lPort < 0 || lPort > 65535) {
      setError('本地端口必须是 0-65535，0 表示自动分配。');
      return;
    }
    const label = name.trim() || `SSH 隧道 ${h} → ${rHost}:${rPort}`;
    const syntheticHost: SshHost = {
      id: initialHost?.id ?? `tunnel-${Date.now()}`,
      name: label,
      host: h,
      port: sshPort,
      username: u,
      auth: 'password',
    };
    onConnect('tunnel', syntheticHost, {
      tunnel: {
        host: h,
        port: sshPort,
        username: u,
        password,
        localPort: lPort,
        remoteHost: rHost,
        remotePort: rPort,
      },
    });
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal new-connection-modal" role="dialog" aria-label={editing ? '编辑 SSH 隧道' : '新建 SSH 隧道'}>
        <header>
          <h2>{editing ? '编辑 SSH 隧道' : '新建 SSH 隧道'}</h2>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </header>
        {error && <div className="banner error-text">{error}</div>}
        <div className="form-grid">
          <label className="field-group">
            <span>显示名称（可选）</span>
            <input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="自动生成" />
          </label>
          <label className="field-group">
            <span>SSH 主机</span>
            <input className="field" value={host} onChange={(event) => setHost(event.target.value)} placeholder="IP 或域名" />
          </label>
          <label className="field-group">
            <span>SSH 端口</span>
            <input className="field" type="number" value={port} onChange={(event) => setPort(event.target.value)} />
          </label>
          <label className="field-group">
            <span>用户名</span>
            <input className="field" value={username} onChange={(event) => setUsername(event.target.value)} />
          </label>
          <label className="field-group">
            <span>密码</span>
            <input className="field" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="仅当前会话内存使用" />
          </label>
          <label className="field-group">
            <span>本地端口（留空自动）</span>
            <input className="field" type="number" value={localPort} onChange={(event) => setLocalPort(event.target.value)} />
          </label>
          <label className="field-group">
            <span>远程目标主机</span>
            <input className="field" value={remoteHost} onChange={(event) => setRemoteHost(event.target.value)} placeholder="127.0.0.1" />
          </label>
          <label className="field-group">
            <span>远程目标端口</span>
            <input className="field" type="number" value={remotePort} onChange={(event) => setRemotePort(event.target.value)} />
          </label>
        </div>
        <footer>
          <span className="muted">本地端口只监听 127.0.0.1，密码不保存到磁盘</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={submit}>{editing ? '保存修改' : '启动隧道'}</button>
        </footer>
      </div>
    </div>
  );
}
