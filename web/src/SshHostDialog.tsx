import { useEffect, useState } from 'react';
import { api, type SshHost } from './api';
import { ASSET_ICON_OPTIONS, AssetIcon, type AssetIconKind } from './assetIcons';
import { ConnectionPropertyDialog } from './components/ConnectionPropertyDialog';

interface Props {
  host?: SshHost;
  hosts?: SshHost[];
  initialGroup?: string;
  secureStorage?: boolean;
  folders?: string[];
  onClose: () => void;
  onSaved: (host: SshHost) => void;
  onChanged?: () => void;
  onError: (message: string) => void;
}

export function SshHostDialog({ host, hosts = [], initialGroup, secureStorage = false, folders = [], onClose, onSaved, onChanged, onError }: Props) {
  const [activeSection, setActiveSection] = useState('basic');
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
  const [keyFiles, setKeyFiles] = useState<Array<{ name: string; path: string; type: string }>>([]);
  const [loadingKeys, setLoadingKeys] = useState(false);
  const [jumpHostId, setJumpHostId] = useState(host?.jumpHostId ?? '');
  const [useAgent, setUseAgent] = useState(Boolean(host?.useAgent));
  const [fingerprint, setFingerprint] = useState(host?.fingerprint ?? '');
  const [hasSavedSecret, setHasSavedSecret] = useState(Boolean(host?.hasSavedSecret));
  const [saveSecret, setSaveSecret] = useState(Boolean(host?.hasSavedSecret ?? true));
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; latencyMs: number; message: string; usedJumpHost: boolean } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    setLoadingKeys(true);
    api.sshKeys()
      .then((result) => {
        if (active) setKeyFiles(result.keys ?? []);
      })
      .catch(() => {
        /* 密钥库不可用时仍允许手动输入路径 */
      })
      .finally(() => {
        if (active) setLoadingKeys(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const categories = [
    { id: 'basic', label: '基本' },
    { id: 'auth', label: '认证' },
    { id: 'advanced', label: '高级' },
  ];

  const save = async () => {
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = '请填写主机名称';
    if (!address.trim()) nextErrors.host = '请填写主机地址';
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) nextErrors.port = '端口必须是 1-65535 的整数';
    if (!username.trim()) nextErrors.username = '请填写登录用户名';
    if (auth === 'key' && !keyPath.trim() && !useAgent) nextErrors.keyPath = '请填写私钥文件路径，或启用系统 SSH Agent';
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      if (nextErrors.name || nextErrors.host || nextErrors.port || nextErrors.username) setActiveSection('basic');
      else if (nextErrors.keyPath) setActiveSection('auth');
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
        jumpHostId: jumpHostId || undefined,
        useAgent,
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

  const pickKeyFile = async () => {
    const desktop = (window as any).desktop as { pickFile?: (options: { title?: string }) => Promise<string> } | undefined;
    if (!desktop?.pickFile) {
      setError('当前环境不支持文件选择，请手动输入私钥路径。');
      return;
    }
    try {
      const selected = await desktop.pickFile({ title: '选择 SSH 私钥文件' });
      if (selected) setKeyPath(selected);
    } catch (err: any) {
      setError(err?.message ?? String(err));
    }
  };

  const testConnection = async () => {
    if (!host) return;
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await api.sshTest(host.id));
    } catch (err: any) {
      setTestResult({ ok: false, latencyMs: 0, message: err?.message ?? String(err), usedJumpHost: false });
    } finally {
      setTesting(false);
    }
  };

  const footer = (
    <>
      <span className="muted">未勾选保存时，密码和私钥口令不会写入磁盘</span>
      <div className="spacer" />
      <button className="btn" onClick={onClose}>取消</button>
      <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>
    </>
  );

  return (
    <ConnectionPropertyDialog
      title={host ? '编辑 SSH 主机' : '添加 SSH 主机'}
      ariaLabel="SSH 主机"
      categories={categories}
      active={activeSection}
      onActive={setActiveSection}
      onClose={onClose}
      footer={footer}
    >
      {error && <div className="banner error-text">{error}</div>}
      {activeSection === 'basic' && (
        <div className="form-grid">
          <label className={`form-field ${fieldErrors.name ? 'invalid' : ''}`}>
            <span className="connect-label">名称</span>
            <input className="field" placeholder="例如 生产宿主机 / mgmtnode" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            {fieldErrors.name && <span className="field-error">{fieldErrors.name}</span>}
          </label>
          <label className={`form-field ${fieldErrors.host ? 'invalid' : ''}`}>
            <span className="connect-label">主机地址</span>
            <input className="field" placeholder="IP 或域名，例如 127.0.0.1" value={address} onChange={(e) => setAddress(e.target.value)} />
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
          <label className="form-field form-wide">
            <span className="connect-label">跳板机（可选）</span>
            <select className="field" value={jumpHostId} onChange={(e) => setJumpHostId(e.target.value)}>
              <option value="">不使用跳板机</option>
              {hosts
                .filter((item) => item.id !== host?.id)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.username}@{item.host}:{item.port}
                  </option>
                ))}
            </select>
            <span className="setting-hint">目标主机通过所选 SSH 主机建立连接，跳板机需要已保存登录凭据。</span>
          </label>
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
        </div>
      )}
      {activeSection === 'auth' && (
        <>
          <div className="form-grid">
            <label className="form-field">
              <span className="connect-label">认证方式</span>
              <select className="field" value={auth} onChange={(e) => setAuth(e.target.value as 'password' | 'key')}>
                <option value="password">密码（连接时输入，不保存）</option>
                <option value="key">私钥文件（本机路径）</option>
              </select>
            </label>
            <label className="form-field form-wide">
              <span className="connect-label">认证代理</span>
              <span className="ssh-save-check">
                <input type="checkbox" checked={useAgent} onChange={(e) => setUseAgent(e.target.checked)} />
                使用系统 SSH Agent（优先于密码和私钥文件）
              </span>
              <span className="setting-hint">桌面版会尝试使用 OpenSSH Agent / Pageant；无法连接 Agent 时会提示认证失败。</span>
            </label>
            {auth === 'key' && (
              <>
              <label className="form-field form-wide">
                <span className="connect-label">从本机密钥库选择</span>
                <select
                  className="field"
                  value=""
                  disabled={loadingKeys}
                  onChange={(event) => {
                    if (event.target.value) setKeyPath(event.target.value);
                  }}
                >
                  <option value="">{loadingKeys ? '正在读取 ~/.ssh…' : '选择 ~/.ssh 中的私钥文件'}</option>
                  {keyFiles.map((key) => (
                    <option key={key.path} value={key.path}>{key.name} · {key.type}</option>
                  ))}
                </select>
              </label>
              <label className={`form-field form-wide ${fieldErrors.keyPath ? 'invalid' : ''}`}>
                <span className="connect-label">私钥路径（运行本应用的机器上的路径，支持 ~）</span>
                <div className="key-path-row">
                  <input className="field" placeholder="例如 ~/.ssh/id_ed25519 或 C:\Users\you\.ssh\id_rsa" value={keyPath} onChange={(e) => setKeyPath(e.target.value)} />
                  <button className="btn tiny" type="button" onClick={() => void pickKeyFile()}>选择文件</button>
                </div>
                {fieldErrors.keyPath && <span className="field-error">{fieldErrors.keyPath}</span>}
              </label>
              </>
            )}
          </div>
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
        </>
      )}
      {activeSection === 'advanced' && (
        <div className="form-grid">
          <div className="form-wide ssh-diagnostic-row">
            <div>
              <div className="setting-label">连接诊断</div>
              <div className="setting-hint">
                {host ? '使用已保存凭据测试当前 SSH 链路、跳板机和认证。' : '保存主机后可以测试连接。'}
              </div>
              {testResult && (
                <div className={`ssh-diagnostic-result ${testResult.ok ? 'ok-text' : 'error-text'}`}>
                  {testResult.message}{testResult.latencyMs ? ` · ${testResult.latencyMs} ms` : ''}
                  {testResult.usedJumpHost ? ' · 已经由跳板机转发' : ''}
                </div>
              )}
            </div>
            <button className="btn tiny" type="button" disabled={!host || testing} onClick={() => void testConnection()}>
              {testing ? '测试中…' : '测试连接'}
            </button>
          </div>
          {host ? (
            <div className="ssh-fp-row form-wide">
              <div>
                <div className="setting-label">主机密钥指纹</div>
                <div className="setting-hint">
                  {fingerprint || '首次成功连接后自动记录，之后连接会校验'}
                </div>
              </div>
              {fingerprint && <button className="btn tiny" onClick={() => void forget()}>清除指纹</button>}
            </div>
          ) : (
            <div className="form-wide setting-hint">保存主机后，首次 SSH 连接成功时会记录主机密钥指纹，后续连接会自动校验。</div>
          )}
        </div>
      )}
    </ConnectionPropertyDialog>
  );
}
