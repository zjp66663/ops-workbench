import { useState } from 'react';
import { api, type SshHost } from './api';
import { ASSET_ICON_OPTIONS, AssetIcon, type AssetIconKind } from './assetIcons';

interface Props {
  host?: SshHost;
  initialGroup?: string;
  secureStorage?: boolean;
  folders?: string[];
  onClose: () => void;
  onSaved: (host: SshHost) => void;
  onChanged?: () => void;
  onError: (message: string) => void;
}

export function SshHostDialog({ host, initialGroup, secureStorage = false, folders = [], onClose, onSaved, onChanged, onError }: Props) {
  const [name, setName] = useState(host?.name ?? '');
  const [address, setAddress] = useState(host?.host ?? '');
  const [port, setPort] = useState(String(host?.port ?? 22));
  const [username, setUsername] = useState(host?.username ?? 'root');
  const [auth, setAuth] = useState<'password' | 'key'>(host?.auth ?? 'password');
  const [group, setGroup] = useState(host?.group ?? initialGroup ?? '');
  const [icon, setIcon] = useState<AssetIconKind>((host?.icon as AssetIconKind) || 'auto');
  const [favorite, setFavorite] = useState(Boolean(host?.favorite));
  const [tags, setTags] = useState((host?.tags ?? []).join(', '));
  const [notes, setNotes] = useState(host?.notes ?? '');
  const [keyPath, setKeyPath] = useState(host?.keyPath ?? '');
  const [fingerprint, setFingerprint] = useState(host?.fingerprint ?? '');
  const [hasSavedSecret, setHasSavedSecret] = useState(Boolean(host?.hasSavedSecret));
  const [saveSecret, setSaveSecret] = useState(Boolean(host?.hasSavedSecret ?? true));
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const save = async () => {
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = '请填写主机名称';
    if (!address.trim()) nextErrors.host = '请填写主机地址';
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) nextErrors.port = '端口必须是 1-65535 的整数';
    if (!username.trim()) nextErrors.username = '请填写登录用户名';
    if (auth === 'key' && !keyPath.trim()) nextErrors.keyPath = '请填写私钥文件路径';
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      setError('');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.saveSshHost({
        ...(host ? { id: host.id } : {}),
        name: name.trim(),
        host: address.trim(),
        port: Number(port),
        username: username.trim(),
        auth,
        group: group.trim() || undefined,
        icon: icon === 'auto' ? undefined : icon,
        favorite,
        tags: tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
        notes: notes.trim(),
        keyPath: auth === 'key' ? keyPath.trim() : undefined,
        savePassword: secureStorage ? saveSecret : false,
        ...(secureStorage && saveSecret ? (auth === 'key' ? { passphrase: secret } : { password: secret }) : {}),
      });
      setHasSavedSecret(Boolean(result.host.hasSavedSecret));
      onSaved(result.host);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    if (!host) return;
    try {
      await api.forgetSshFingerprint(host.id);
      setFingerprint('');
      onChanged?.();
    } catch (err: any) {
      onError(err.message ?? String(err));
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ssh-host-modal" role="dialog" aria-label="SSH 主机">
        <header>
          <h2>{host ? '编辑 SSH 主机' : '添加 SSH 主机'}</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>

        <div className="form-grid">
          <div className="form-section-title form-wide">基本信息</div>
          <label className={`form-field ${fieldErrors.name ? 'invalid' : ''}`}>
            <span className="connect-label">名称</span>
            <input className="field" placeholder="例如 生产宿主机 / mgmtnode-196" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            {fieldErrors.name && <span className="field-error">{fieldErrors.name}</span>}
          </label>
          <label className={`form-field ${fieldErrors.host ? 'invalid' : ''}`}>
            <span className="connect-label">主机地址</span>
            <input className="field" placeholder="IP 或域名，例如 192.168.11.190" value={address} onChange={(e) => setAddress(e.target.value)} />
            {fieldErrors.host && <span className="field-error">{fieldErrors.host}</span>}
          </label>
          <label className={`form-field ${fieldErrors.port ? 'invalid' : ''}`}>
            <span className="connect-label">端口</span>
            <input className="field" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
            {fieldErrors.port && <span className="field-error">{fieldErrors.port}</span>}
          </label>
          <label className={`form-field ${fieldErrors.username ? 'invalid' : ''}`}>
            <span className="connect-label">用户名</span>
            <input className="field" placeholder="root" value={username} onChange={(e) => setUsername(e.target.value)} />
            {fieldErrors.username && <span className="field-error">{fieldErrors.username}</span>}
          </label>
          <label className="form-field">
            <span className="connect-label">分组（可选）</span>
            <input
              className="field"
              list="ssh-folder-list"
              placeholder={folders.length ? '选择已有文件夹，或输入新路径，例如 生产/数据库' : '例如 生产/数据库'}
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            />
            <datalist id="ssh-folder-list">
              {folders.map((folder) => (
                <option key={folder} value={folder} />
              ))}
            </datalist>
          </label>
          <div className="form-section-title form-wide">资产信息</div>
          <div className="form-field form-wide">
            <span className="connect-label">资产图标</span>
            <div className="asset-icon-picker">
              {ASSET_ICON_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option.key}
                  className={`asset-icon-option ${icon === option.key ? 'active' : ''}`}
                  onClick={() => setIcon(option.key)}
                  title={option.label}
                >
                  <AssetIcon kind={option.key} size={18} />
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </div>
          <label className="form-field">
            <span className="connect-label">标签（逗号分隔）</span>
            <input className="field" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="生产, 数据库, 核心" />
          </label>
          <label className="form-field">
            <span className="connect-label">收藏</span>
            <span className="ssh-save-check">
              <input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />
              置顶到收藏
            </span>
          </label>
          <label className="form-field form-wide">
            <span className="connect-label">备注</span>
            <textarea className="field" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="负责人、用途、注意事项…" />
          </label>
          <div className="form-section-title form-wide">认证与凭据</div>
          <label className="form-field">
            <span className="connect-label">认证方式</span>
            <select className="field" value={auth} onChange={(e) => setAuth(e.target.value as 'password' | 'key')}>
              <option value="password">密码（连接时输入，不保存）</option>
              <option value="key">私钥文件（本机路径）</option>
            </select>
          </label>
          {auth === 'key' && (
            <label className={`form-field form-wide ${fieldErrors.keyPath ? 'invalid' : ''}`}>
              <span className="connect-label">私钥路径（运行本应用的机器上的路径，支持 ~）</span>
              <input className="field" placeholder="例如 ~/.ssh/id_ed25519 或 C:\Users\you\.ssh\id_rsa" value={keyPath} onChange={(e) => setKeyPath(e.target.value)} />
              {fieldErrors.keyPath && <span className="field-error">{fieldErrors.keyPath}</span>}
            </label>
          )}
        </div>

        {host && (
          <div className="ssh-fp-row">
            <div>
              <div className="setting-label">主机密钥指纹</div>
              <div className="setting-hint">
                {fingerprint || '首次成功连接后自动记录，之后连接会校验'}
              </div>
            </div>
            {fingerprint && <button className="btn tiny" onClick={() => void forget()}>清除指纹</button>}
          </div>
        )}

        {secureStorage && (
          <div className="ssh-secret-row">
            <div>
              <div className="setting-label">{auth === 'key' ? '私钥口令（可选）' : '登录密码'}</div>
              <div className="setting-hint">
                {hasSavedSecret
                  ? '已使用系统加密保存在本机；留空表示不修改，取消勾选会删除已保存的凭据'
                  : '使用系统加密保存在本机（仅当前用户可解密），连接时自动登录'}
              </div>
            </div>
            <div className="ssh-secret-inputs">
              <input
                className="field"
                type="password"
                autoComplete="new-password"
                placeholder={hasSavedSecret ? '已保存（留空不修改）' : auth === 'key' ? '私钥无口令可留空' : '输入密码以便保存'}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              <label className="ssh-save-check">
                <input type="checkbox" checked={saveSecret} onChange={(e) => setSaveSecret(e.target.checked)} />
                保存到本机
              </label>
            </div>
          </div>
        )}

        {error && <div className="error-text ssh-form-error">{error}</div>}

        <footer className="modal-footer">
          <span className="muted">未勾选保存时，密码和私钥口令不会写入磁盘</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>
        </footer>
      </div>
    </div>
  );
}
