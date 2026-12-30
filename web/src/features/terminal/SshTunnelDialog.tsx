import { useEffect, useState } from 'react';
import type { SshHost } from '../../api';
import type { TerminalSessionOptions } from './persistence';
import { ConnectionPropertyDialog } from '../../components/ConnectionPropertyDialog';

interface Props {
  onClose: () => void;
  onConnect: (kind: 'tunnel', host: SshHost, options: TerminalSessionOptions) => void;
  initialHost?: SshHost;
  initialOptions?: TerminalSessionOptions;
  hosts?: SshHost[];
}

export function SshTunnelDialog({ onClose, onConnect, initialHost, initialOptions, hosts = [] }: Props) {
  const tunnel = initialOptions?.tunnel;
  const editing = Boolean(initialHost || initialOptions);
  const [activeSection, setActiveSection] = useState('basic');
  const [savedHostId, setSavedHostId] = useState(tunnel?.hostId ?? '');
  const [name, setName] = useState(initialHost?.name ?? '');
  const [host, setHost] = useState(tunnel?.host ?? initialHost?.host ?? '');
  const [port, setPort] = useState(String(tunnel?.port ?? initialHost?.port ?? 22));
  const [username, setUsername] = useState(tunnel?.username ?? initialHost?.username ?? 'root');
  const [password, setPassword] = useState(tunnel?.password ?? '');
  const [mode, setMode] = useState<'local' | 'remote' | 'dynamic'>(tunnel?.mode ?? 'local');
  const [localPort, setLocalPort] = useState(tunnel?.localPort ? String(tunnel.localPort) : '');
  const [remoteHost, setRemoteHost] = useState(tunnel?.remoteHost ?? '127.0.0.1');
  const [remotePort, setRemotePort] = useState(String(tunnel?.remotePort ?? 80));
  const [remoteListenPort, setRemoteListenPort] = useState(tunnel?.remoteListenPort ? String(tunnel.remoteListenPort) : '');
  const [error, setError] = useState('');

  const selectSavedHost = (id: string) => {
    setSavedHostId(id);
    const selected = hosts.find((item) => item.id === id);
    if (selected) {
      setHost(selected.host);
      setPort(String(selected.port));
      setUsername(selected.username);
    }
  };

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
    const rListenPort = remoteListenPort.trim() ? Number(remoteListenPort) : 0;
    if (!h || !u) {
      setActiveSection(!h ? 'basic' : 'auth');
      setError('请输入 SSH 主机和用户名。');
      return;
    }
    if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
      setActiveSection('basic');
      setError('SSH 端口必须是 1-65535 的整数。');
      return;
    }
    if (mode !== 'dynamic' && (!rHost || !Number.isInteger(rPort) || rPort < 1 || rPort > 65535)) {
      setActiveSection('forward');
      setError(mode === 'remote' ? '本地目标主机和端口必须有效。' : '远程目标主机和端口必须有效。');
      return;
    }
    if (mode !== 'remote' && (!Number.isInteger(lPort) || lPort < 0 || lPort > 65535)) {
      setActiveSection('forward');
      setError('本地端口必须是 0-65535，0 表示自动分配。');
      return;
    }
    if (mode === 'remote' && (!Number.isInteger(rListenPort) || rListenPort < 1 || rListenPort > 65535)) {
      setActiveSection('forward');
      setError('远程监听端口必须是 1-65535 的整数。');
      return;
    }
    const label = name.trim() || (mode === 'dynamic'
      ? `SOCKS5 ${h}`
      : `SSH 隧道 ${h} → ${rHost}:${rPort}`);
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
        mode,
        hostId: savedHostId || undefined,
        host: h,
        port: sshPort,
        username: u,
        password,
        localPort: lPort,
        remoteHost: rHost,
        remotePort: rPort,
        remoteListenPort: mode === 'remote' ? rListenPort : undefined,
      },
    });
  };

  const footer = (
    <>
      <span className="muted">
        {mode === 'remote'
          ? '远程监听端口需要远端 SSH 允许转发，密码不保存到磁盘'
          : '本地监听只使用 127.0.0.1，密码不保存到磁盘'}
      </span>
      <div className="spacer" />
      <button className="btn" onClick={onClose}>取消</button>
      <button className="btn primary" onClick={submit}>{editing ? '保存修改' : '启动隧道'}</button>
    </>
  );

  return (
    <ConnectionPropertyDialog
      title={editing ? '编辑 SSH 隧道' : '新建 SSH 隧道'}
      categories={[
        { id: 'basic', label: '基本' },
        { id: 'auth', label: '认证' },
        { id: 'forward', label: '转发规则' },
      ]}
      active={activeSection}
      onActive={setActiveSection}
      onClose={onClose}
      footer={footer}
    >
      {error && <div className="banner error-text">{error}</div>}
      {activeSection === 'basic' && (
        <div className="form-grid">
          <label className="form-field form-wide">
            <span className="connect-label">使用已保存 SSH 主机（可选）</span>
            <select className="field" value={savedHostId} onChange={(event) => selectSavedHost(event.target.value)}>
              <option value="">不选择，使用下方连接信息</option>
              {hosts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.username}@{item.host}:{item.port}
                </option>
              ))}
            </select>
            {savedHostId && <span className="setting-hint">将复用该主机的已保存凭据、认证代理和跳板机链。</span>}
          </label>
          <label className="form-field form-wide">
            <span className="connect-label">显示名称（可选）</span>
            <input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="自动生成" />
          </label>
          <label className="form-field">
            <span className="connect-label">SSH 主机</span>
            <input className="field" value={host} onChange={(event) => setHost(event.target.value)} placeholder="IP 或域名，例如 127.0.0.1" disabled={Boolean(savedHostId)} />
          </label>
          <label className="form-field">
            <span className="connect-label">SSH 端口</span>
            <input className="field" type="number" value={port} onChange={(event) => setPort(event.target.value)} disabled={Boolean(savedHostId)} />
          </label>
        </div>
      )}
      {activeSection === 'auth' && (
        savedHostId ? (
          <div className="setting-hint">该隧道会使用所选 SSH 主机的已保存凭据、SSH Agent 和跳板机链，不需要在这里重复填写密码。</div>
        ) : (
          <div className="form-grid">
            <label className="form-field">
              <span className="connect-label">用户名</span>
              <input className="field" value={username} onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className="form-field">
              <span className="connect-label">密码</span>
              <input className="field" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="仅当前会话内存使用" />
            </label>
          </div>
        )
      )}
      {activeSection === 'forward' && (
        <div className="form-grid">
          <label className="form-field form-wide">
            <span className="connect-label">转发类型</span>
            <select className="field" value={mode} onChange={(event) => setMode(event.target.value as 'local' | 'remote' | 'dynamic')}>
              <option value="local">本地转发（本地端口 → 远程目标）</option>
              <option value="dynamic">动态转发（本地 SOCKS5）</option>
              <option value="remote">远程转发（远端端口 → 本地目标）</option>
            </select>
          </label>
          {mode === 'remote' ? (
            <>
              <label className="form-field">
                <span className="connect-label">远程监听端口</span>
                <input className="field" type="number" value={remoteListenPort} onChange={(event) => setRemoteListenPort(event.target.value)} placeholder="例如 8080" />
              </label>
              <label className="form-field">
                <span className="connect-label">本地目标主机</span>
                <input className="field" value={remoteHost} onChange={(event) => setRemoteHost(event.target.value)} placeholder="127.0.0.1" />
              </label>
              <label className="form-field">
                <span className="connect-label">本地目标端口</span>
                <input className="field" type="number" value={remotePort} onChange={(event) => setRemotePort(event.target.value)} />
              </label>
            </>
          ) : (
            <>
              <label className="form-field">
                <span className="connect-label">{mode === 'dynamic' ? '本地 SOCKS5 端口（留空自动）' : '本地端口（留空自动）'}</span>
                <input className="field" type="number" value={localPort} onChange={(event) => setLocalPort(event.target.value)} />
              </label>
              {mode === 'local' && (
                <>
                  <label className="form-field">
                    <span className="connect-label">远程目标主机</span>
                    <input className="field" value={remoteHost} onChange={(event) => setRemoteHost(event.target.value)} placeholder="127.0.0.1" />
                  </label>
                  <label className="form-field">
                    <span className="connect-label">远程目标端口</span>
                    <input className="field" type="number" value={remotePort} onChange={(event) => setRemotePort(event.target.value)} />
                  </label>
                </>
              )}
            </>
          )}
        </div>
      )}
    </ConnectionPropertyDialog>
  );
}
