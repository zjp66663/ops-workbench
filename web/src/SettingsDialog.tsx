import { useState } from 'react';
import { api, type AccessResult } from './api';
import type { Settings } from './settings';
import { APP_THEMES, DEFAULT_SETTINGS, resolvedTheme } from './settings';
import { TERMINAL_THEME_OPTIONS, resolveTerminalTheme } from './features/terminal/appearance';
import { AiSettingsSection } from './features/ai/AiSettingsSection';
import { createAppLock } from './features/security/appLock';

interface Props {
  settings: Settings;
  onChange: (next: Settings) => void;
  onClose: () => void;
}

export function SettingsDialog({ settings, onChange, onClose }: Props) {
  const update = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const [access, setAccess] = useState<AccessResult | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagError, setDiagError] = useState('');
  const [activeSection, setActiveSection] = useState('settings-appearance');
  const [lockPassword, setLockPassword] = useState('');
  const [lockPasswordConfirm, setLockPasswordConfirm] = useState('');
  const [lockBusy, setLockBusy] = useState(false);
  const [lockError, setLockError] = useState('');
  const [backupPassword, setBackupPassword] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const sections = [
    { id: 'settings-appearance', label: '外观' },
    { id: 'settings-startup', label: '启动与刷新' },
    { id: 'settings-logs', label: '日志与 Shell' },
    { id: 'settings-terminal', label: '终端外观' },
    { id: 'settings-ai', label: 'AI 助手' },
    { id: 'settings-security', label: '安全' },
    { id: 'settings-diagnostics', label: '权限诊断' },
    { id: 'settings-about', label: '关于' },
  ];
  const jumpTo = (id: string) => {
    setActiveSection(id);
    document.querySelector('.settings-body')?.scrollTo({ top: 0 });
  };
  const terminalPreviewTheme = resolveTerminalTheme(settings.terminalTheme, resolvedTheme(settings.theme));

  const runDiagnostics = async () => {
    setDiagBusy(true);
    setDiagError('');
    try {
      setAccess(await api.access());
    } catch (err: any) {
      setDiagError(err.message ?? String(err));
    } finally {
      setDiagBusy(false);
    }
  };

  const enableLock = async () => {
    setLockError('');
    if (lockPassword.length < 4) {
      setLockError('应用锁密码至少需要 4 个字符。');
      return;
    }
    if (lockPassword !== lockPasswordConfirm) {
      setLockError('两次输入的密码不一致。');
      return;
    }
    setLockBusy(true);
    try {
      const lock = await createAppLock(lockPassword);
      update({ lock });
      setLockPassword('');
      setLockPasswordConfirm('');
    } catch (error: any) {
      setLockError(error?.message ?? String(error));
    } finally {
      setLockBusy(false);
    }
  };

  const disableLock = () => {
    setLockError('');
    update({ lock: undefined });
    setLockPassword('');
    setLockPasswordConfirm('');
  };

  const exportSshBackup = async () => {
    setBackupMessage('');
    setBackupError('');
    if (backupPassword.length < 4) {
      setBackupError('备份密码至少需要 4 个字符。');
      return;
    }
    const desktop = (window as any).desktop as { saveFile?: (options: any) => Promise<string> } | undefined;
    if (!desktop?.saveFile) {
      setBackupError('当前环境不支持保存文件，请使用桌面版。');
      return;
    }
    setBackupBusy(true);
    try {
      const envelope = await api.sshExportConfig(backupPassword);
      const saved = await desktop.saveFile({
        title: '导出 SSH 配置加密备份',
        defaultPath: `ops-workbench-ssh-backup-${new Date().toISOString().slice(0, 10)}.json`,
        content: JSON.stringify(envelope, null, 2),
      });
      if (saved) setBackupMessage(`已导出到 ${saved}`);
    } catch (error: any) {
      setBackupError(error?.message ?? String(error));
    } finally {
      setBackupBusy(false);
    }
  };

  const importSshBackup = async () => {
    setBackupMessage('');
    setBackupError('');
    if (!backupPassword) {
      setBackupError('请输入备份密码。');
      return;
    }
    const desktop = (window as any).desktop as { readFile?: (options: any) => Promise<string> } | undefined;
    if (!desktop?.readFile) {
      setBackupError('当前环境不支持读取文件，请使用桌面版。');
      return;
    }
    setBackupBusy(true);
    try {
      const content = await desktop.readFile({ title: '导入 SSH 配置加密备份' });
      if (!content) return;
      const envelope = JSON.parse(content);
      const result = await api.sshImportConfig(backupPassword, envelope);
      setBackupMessage(`已导入 ${result.hosts} 台 SSH 主机、${result.folders} 个文件夹。`);
      window.dispatchEvent(new CustomEvent('k8s-console-ssh-hosts-updated'));
    } catch (error: any) {
      setBackupError(error?.message ?? String(error));
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings-modal" role="dialog" aria-label="设置">
        <header>
          <h2>设置</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>

        <div className="settings-layout">
          <nav className="settings-nav" aria-label="设置分类">
            {sections.map((section) => (
              <button
                key={section.id}
                className={activeSection === section.id ? 'active' : ''}
                onClick={() => jumpTo(section.id)}
              >
                {section.label}
              </button>
            ))}
          </nav>
          <div className="settings-body">
          <section className="setting-section" id="settings-appearance" hidden={activeSection !== 'settings-appearance'}>
            <h3>外观</h3>
            <div className="setting-row theme-row">
              <div>
                <div className="setting-label">主题</div>
                <div className="setting-hint">选择应用整体配色方案，修改后立即生效并保存</div>
              </div>
              <div className="setting-control">
                <div className="theme-grid">
                  {APP_THEMES.map((option) => (
                    <button
                      key={option.value}
                      className={`theme-option ${settings.theme === option.value ? 'active' : ''}`}
                      onClick={() => update({ theme: option.value })}
                    >
                      <span className={`theme-swatch theme-swatch-${option.value}`}>
                        <span />
                        <span />
                        <span />
                      </span>
                      <span className="theme-option-text">
                        <b>{option.label}</b>
                        <small>{option.hint}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">紧凑模式</div>
                <div className="setting-hint">缩小表格行高、内边距与卡片间距，单屏显示更多内容</div>
              </div>
              <div className="setting-control">
                <input type="checkbox" checked={settings.compact} onChange={(e) => update({ compact: e.target.checked })} />
              </div>
            </div>
          </section>

          <section className="setting-section" id="settings-startup" hidden={activeSection !== 'settings-startup'}>
            <h3>启动与刷新</h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">启动时默认视图</div>
                <div className="setting-hint">打开应用后首先显示的页面</div>
              </div>
              <div className="setting-control">
                <select className="field setting-select" value={settings.defaultView} onChange={(e) => update({ defaultView: e.target.value as Settings['defaultView'] })}>
                  <option value="overview">集群概览</option>
                  <option value="pods">Pod 列表</option>
                </select>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">实时刷新（watch）</div>
                <div className="setting-hint">关闭后列表不会自动更新，需要手动点「刷新」</div>
              </div>
              <div className="setting-control">
                <input type="checkbox" checked={settings.liveRefresh} onChange={(e) => update({ liveRefresh: e.target.checked })} />
              </div>
            </div>
          </section>

          <section className="setting-section" id="settings-logs" hidden={activeSection !== 'settings-logs'}>
            <h3>日志与终端</h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">日志默认跟随</div>
                <div className="setting-hint">打开日志面板时自动持续跟踪最新输出</div>
              </div>
              <div className="setting-control">
                <input type="checkbox" checked={settings.logsFollow} onChange={(e) => update({ logsFollow: e.target.checked })} />
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">日志默认尾行数</div>
                <div className="setting-hint">10–5000 行</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-number"
                  type="number"
                  min={10}
                  max={5000}
                  value={settings.logsTail}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isInteger(value) && value >= 10 && value <= 5000) update({ logsTail: value });
                  }}
                />
              </div>
            </div>
            <div className="setting-row">
              <div>
                <div className="setting-label">终端默认 Shell</div>
                <div className="setting-hint">Pod 终端中执行的命令，例如 /bin/sh、/bin/bash</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-text"
                  list="shell-suggestions"
                  value={settings.shell}
                  onChange={(e) => update({ shell: e.target.value || '/bin/sh' })}
                />
                <datalist id="shell-suggestions">
                  <option value="/bin/sh" />
                  <option value="/bin/bash" />
                  <option value="/bin/ash" />
                  <option value="/bin/zsh" />
                </datalist>
              </div>
            </div>
          </section>

          <section className="setting-section" id="settings-terminal" hidden={activeSection !== 'settings-terminal'}>
            <h3>终端外观</h3>
            <div
              className="terminal-preview"
              style={{
                background: terminalPreviewTheme.background ?? '#0b0c0e',
                color: terminalPreviewTheme.foreground ?? '#eceae5',
                fontFamily: settings.terminalFontFamily,
                fontSize: settings.terminalFontSize,
                lineHeight: settings.terminalLineHeight,
                letterSpacing: settings.terminalLetterSpacing,
              }}
            >
              <div>
                <span style={{ color: terminalPreviewTheme.green ?? terminalPreviewTheme.foreground }}>root@ops</span>
                <span>:~$ </span>
                <span>ls -la</span>
              </div>
              <div>
                <span style={{ color: terminalPreviewTheme.blue ?? terminalPreviewTheme.foreground }}>drwxr-xr-x</span>
                {'  '}root root 4096 Dec 21 14:30{'  '}
                <span style={{ color: terminalPreviewTheme.cyan ?? terminalPreviewTheme.foreground }}>deploy</span>
              </div>
              <div>
                <span style={{ color: terminalPreviewTheme.yellow ?? terminalPreviewTheme.foreground }}>ready</span>
                {'  '}System is under control.
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">终端配色</div>
                <div className="setting-hint">独立于应用全局深色 / 浅色主题</div>
              </div>
              <div className="setting-control">
                <select
                  className="field setting-select"
                  value={settings.terminalTheme}
                  onChange={(e) => update({ terminalTheme: e.target.value as Settings['terminalTheme'] })}
                >
                  {TERMINAL_THEME_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label} · {option.hint}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">字体</div>
                <div className="setting-hint">支持 CSS font-family 列表，找不到时回退到等宽字体</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-text"
                  list="terminal-font-suggestions"
                  value={settings.terminalFontFamily}
                  onChange={(e) => update({ terminalFontFamily: e.target.value })}
                />
                <datalist id="terminal-font-suggestions">
                  <option value='Cascadia Mono, Consolas, "Courier New", monospace' />
                  <option value="Consolas, monospace" />
                  <option value="JetBrains Mono, Consolas, monospace" />
                  <option value="Fira Code, Consolas, monospace" />
                </datalist>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">字体大小</div>
                <div className="setting-hint">9–28 px，适用于所有终端</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-number"
                  type="number"
                  min={9}
                  max={28}
                  value={settings.terminalFontSize}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isInteger(value) && value >= 9 && value <= 28) update({ terminalFontSize: value });
                  }}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">行高</div>
                <div className="setting-hint">1.0–2.0 倍，较小值更紧凑</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-number"
                  type="number"
                  min={1}
                  max={2}
                  step={0.05}
                  value={settings.terminalLineHeight}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isFinite(value) && value >= 1 && value <= 2) update({ terminalLineHeight: value });
                  }}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">字符间距</div>
                <div className="setting-hint">-1 至 4 px，0 为默认</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-number"
                  type="number"
                  min={-1}
                  max={4}
                  step={0.1}
                  value={settings.terminalLetterSpacing}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isFinite(value) && value >= -1 && value <= 4) update({ terminalLetterSpacing: value });
                  }}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">光标样式</div>
                <div className="setting-hint">块状、下划线或竖线</div>
              </div>
              <div className="setting-control">
                <select
                  className="field setting-select"
                  value={settings.terminalCursorStyle}
                  onChange={(e) => update({ terminalCursorStyle: e.target.value as Settings['terminalCursorStyle'] })}
                >
                  <option value="block">块状</option>
                  <option value="underline">下划线</option>
                  <option value="bar">竖线</option>
                </select>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">光标闪烁</div>
                <div className="setting-hint">关闭后光标保持常亮</div>
              </div>
              <div className="setting-control">
                <input
                  type="checkbox"
                  checked={settings.terminalCursorBlink}
                  onChange={(e) => update({ terminalCursorBlink: e.target.checked })}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">回滚行数</div>
                <div className="setting-hint">保留 100–100000 行历史输出</div>
              </div>
              <div className="setting-control">
                <input
                  className="field setting-number"
                  type="number"
                  min={100}
                  max={100000}
                  step={100}
                  value={settings.terminalScrollback}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isInteger(value) && value >= 100 && value <= 100000) update({ terminalScrollback: value });
                  }}
                />
              </div>
            </div>

            <div className="setting-row">
              <div>
                <div className="setting-label">语法高亮</div>
                <div className="setting-hint">高亮 error / warning / success、IP、URL、MAC 和带单位数值</div>
              </div>
              <div className="setting-control">
                <input
                  type="checkbox"
                  checked={settings.terminalHighlight}
                  onChange={(e) => update({ terminalHighlight: e.target.checked })}
                />
              </div>
            </div>
          </section>

          <AiSettingsSection hidden={activeSection !== 'settings-ai'} />

          <section className="setting-section" id="settings-security" hidden={activeSection !== 'settings-security'}>
            <h3>应用锁</h3>
            <div className="setting-hint">
              {settings.lock
                ? '应用锁已启用。下次启动或点击标题栏锁定按钮后需要输入密码。'
                : '设置一个本地应用锁密码，用于离开电脑时快速锁定工作台。'}
            </div>
            <div className="form-grid">
              <label className="form-field">
                <span className="connect-label">{settings.lock ? '新密码（修改时填写）' : '应用锁密码'}</span>
                <input className="field" type="password" autoComplete="new-password" value={lockPassword} onChange={(event) => setLockPassword(event.target.value)} />
              </label>
              <label className="form-field">
                <span className="connect-label">确认密码</span>
                <input className="field" type="password" autoComplete="new-password" value={lockPasswordConfirm} onChange={(event) => setLockPasswordConfirm(event.target.value)} />
              </label>
            </div>
            {lockError && <div className="setting-hint error-text">{lockError}</div>}
            <div className="ai-settings-actions">
              {settings.lock && <button className="btn" type="button" disabled={lockBusy} onClick={disableLock}>关闭应用锁</button>}
              <button className="btn primary" type="button" disabled={lockBusy || !lockPassword} onClick={() => void enableLock()}>
                {lockBusy ? '处理中…' : settings.lock ? '修改应用锁' : '启用应用锁'}
              </button>
            </div>
            <div className="setting-divider" />
            <h3>SSH 配置加密备份</h3>
            <div className="setting-hint">
              导出 SSH 主机和文件夹配置，使用密码加密备份文件；不包含已保存的密码、私钥文件和口令。
            </div>
            <div className="form-grid">
              <label className="form-field form-wide">
                <span className="connect-label">备份密码</span>
                <input
                  className="field"
                  type="password"
                  autoComplete="new-password"
                  value={backupPassword}
                  onChange={(event) => setBackupPassword(event.target.value)}
                  placeholder="至少 4 个字符"
                />
              </label>
            </div>
            {backupError && <div className="setting-hint error-text">{backupError}</div>}
            {backupMessage && <div className="setting-hint ok-text">{backupMessage}</div>}
            <div className="ai-settings-actions">
              <button className="btn" type="button" disabled={backupBusy} onClick={() => void importSshBackup()}>导入备份</button>
              <button className="btn primary" type="button" disabled={backupBusy} onClick={() => void exportSshBackup()}>导出加密备份</button>
            </div>
          </section>

          <section className="setting-section" id="settings-diagnostics" hidden={activeSection !== 'settings-diagnostics'}>
            <h3>权限诊断</h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">当前连接能力</div>
                <div className="setting-hint">检查当前 kubeconfig 身份能否读取命名空间、节点、Pod 与 CRD</div>
              </div>
              <div className="setting-control">
                <button className="btn" disabled={diagBusy} onClick={() => void runDiagnostics()}>{diagBusy ? '检测中…' : '运行诊断'}</button>
              </div>
            </div>
            {diagError && <div className="setting-hint error-text">{diagError}</div>}
            {access && (
              <div className="diag-result">
                <div className="diag-head">
                  <span>{access.context}</span>
                  <span className="muted">{access.server}</span>
                  <span className="muted">用户 {access.user || '-'} · 集群 {access.cluster || '-'}</span>
                </div>
                {access.checks.map((check) => (
                  <div className="diag-row" key={check.name}>
                    <span>{check.name}</span>
                    {check.ok ? <span className="pill ok">可以 · {check.detail}</span> : <span className="pill bad">{check.error ?? '无权限'}</span>}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="setting-section" id="settings-about" hidden={activeSection !== 'settings-about'}>
            <h3>关于</h3>
            <div className="setting-row">
              <div className="setting-label">运维工作台 1.2.7</div>
              <div className="setting-hint">桌面版内置本地服务；地址与凭据只在本机内存，集群路径登记保存在 ~/.k8s-console/clusters.json</div>
            </div>
            <div className="setting-row">
              <div className="setting-hint">设置保存在本机应用数据（localStorage）中</div>
              <div className="setting-control">
                <button className="btn" onClick={() => onChange({ ...DEFAULT_SETTINGS })}>恢复默认</button>
              </div>
            </div>
          </section>
        </div>
        </div>

        <footer>
          <span className="muted">更改立即生效并自动保存</span>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose}>完成</button>
        </footer>
      </div>
    </div>
  );
}
