import { useState } from 'react';
import { api, type AccessResult } from './api';
import type { Settings } from './settings';
import { DEFAULT_SETTINGS } from './settings';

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

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings-modal" role="dialog" aria-label="设置">
        <header>
          <h2>设置</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>

        <div className="settings-body">
          <section className="setting-section">
            <h3>外观</h3>
            <div className="setting-row">
              <div>
                <div className="setting-label">主题</div>
                <div className="setting-hint">深色为石墨+香槟金；浅色为暖纸色</div>
              </div>
              <div className="setting-control">
                <div className="seg">
                  {(['dark', 'light', 'system'] as const).map((value) => (
                    <button
                      key={value}
                      className={`seg-item ${settings.theme === value ? 'active' : ''}`}
                      onClick={() => update({ theme: value })}
                    >
                      {value === 'dark' ? '深色' : value === 'light' ? '浅色' : '跟随系统'}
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

          <section className="setting-section">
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

          <section className="setting-section">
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
            <div className="setting-row">
              <div>
                <div className="setting-label">终端字体大小</div>
                <div className="setting-hint">9–28 px，适用于本地终端、SSH 终端和容器终端</div>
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
          </section>

          <section className="setting-section">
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

          <section className="setting-section">
            <h3>关于</h3>
            <div className="setting-row">
              <div className="setting-label">K8s 控制台 1.1.0</div>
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

        <footer>
          <span className="muted">更改立即生效并自动保存</span>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose}>完成</button>
        </footer>
      </div>
    </div>
  );
}
