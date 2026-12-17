import { useState } from 'react';
import { api, type RestoreResult } from './api';
import { downloadText } from './clipboard';

interface Props {
  namespaces: string[];
  initialNs: string;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}

function timestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function BackupDialog({ namespaces, initialNs, onClose, onDone, onError }: Props) {
  const [tab, setTab] = useState<'backup' | 'restore'>('backup');
  const [nsChoice, setNsChoice] = useState(initialNs && initialNs !== '*' ? initialNs : 'all');
  const [includeSecrets, setIncludeSecrets] = useState(true);
  const [includeCustom, setIncludeCustom] = useState(true);
  const [includeStorage, setIncludeStorage] = useState(true);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [busy, setBusy] = useState(false);

  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('');
  const [mode, setMode] = useState<'apply' | 'skip'>('apply');
  const [dryRun, setDryRun] = useState(false);
  const [result, setResult] = useState<RestoreResult | null>(null);

  const runBackup = async (format: 'json' | 'yaml') => {
    setBusy(true);
    try {
      const payload = {
        namespaces: nsChoice === 'all' ? ('*' as const) : [nsChoice],
        includeSecrets,
        includeCustom,
        includeStorage,
        includeSystem,
      };
      if (format === 'yaml') {
        const text = (await api.backup(payload, 'yaml')) as string;
        downloadText(`k8s-backup-${timestamp()}.yaml`, text, 'application/yaml');
        onDone('已导出 YAML 备份');
      } else {
        const archive = await api.backup(payload, 'json');
        downloadText(`k8s-backup-${timestamp()}.json`, JSON.stringify(archive, null, 2), 'application/json');
        onDone(`已导出备份：${archive.items?.length ?? 0} 个资源对象`);
      }
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (file: File | null) => {
    if (!file) return;
    setFileName(file.name);
    setContent(await file.text());
  };

  const runRestore = async () => {
    if (!content.trim()) {
      onError('请选择备份文件，或粘贴备份内容。');
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await api.restore({ content, mode, dryRun });
      setResult(res);
      if (dryRun) onDone(`预演完成：将新增 ${res.summary.created}，替换 ${res.summary.replaced}，跳过 ${res.summary.skipped}，失败 ${res.summary.failed}`);
      else onDone(`还原完成：新增 ${res.summary.created}，替换 ${res.summary.replaced}，跳过 ${res.summary.skipped}，失败 ${res.summary.failed}`);
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal backup-modal" role="dialog" aria-label="备份与还原">
        <header>
          <h2>备份与还原</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>

        <div className="connect-tabs">
          <button className={`tab ${tab === 'backup' ? 'active' : ''}`} onClick={() => setTab('backup')}>导出备份</button>
          <button className={`tab ${tab === 'restore' ? 'active' : ''}`} onClick={() => setTab('restore')}>从备份还原</button>
        </div>

        {tab === 'backup' && (
          <div className="backup-body">
            <div className="backup-row">
              <div>
                <div className="setting-label">命名空间范围</div>
                <div className="setting-hint">默认导出除 kube-system / kube-public / kube-node-lease 外的全部命名空间</div>
              </div>
              <select className="field setting-select" value={nsChoice} onChange={(e) => setNsChoice(e.target.value)}>
                <option value="all">全部命名空间</option>
                {namespaces.map((ns) => (
                  <option key={ns} value={ns}>{ns}</option>
                ))}
              </select>
            </div>
            <div className="backup-row">
              <div>
                <div className="setting-label">包含 Secret</div>
                <div className="setting-hint">备份文件包含明文 Secret 数据，请妥善保管</div>
              </div>
              <input type="checkbox" checked={includeSecrets} onChange={(e) => setIncludeSecrets(e.target.checked)} />
            </div>
            <div className="backup-row">
              <div>
                <div className="setting-label">包含 CRD 与自定义资源</div>
                <div className="setting-hint">可能包含大量对象（当前集群 57 个 CRD）</div>
              </div>
              <input type="checkbox" checked={includeCustom} onChange={(e) => setIncludeCustom(e.target.checked)} />
            </div>
            <div className="backup-row">
              <div>
                <div className="setting-label">包含存储资源</div>
                <div className="setting-hint">PersistentVolume、PersistentVolumeClaim、StorageClass</div>
              </div>
              <input type="checkbox" checked={includeStorage} onChange={(e) => setIncludeStorage(e.target.checked)} />
            </div>
            <div className="backup-row">
              <div>
                <div className="setting-label">包含系统命名空间</div>
                <div className="setting-hint">kube-system / kube-public / kube-node-lease（一般不需要）</div>
              </div>
              <input type="checkbox" checked={includeSystem} onChange={(e) => setIncludeSystem(e.target.checked)} />
            </div>
            <p className="connect-hint muted">
              不包含 Pod、ReplicaSet、Event、Node；还原时按 Namespace → CRD → 存储 → 工作负载 → 自定义资源的顺序应用。
            </p>
            <div className="connect-actions">
              <span className="muted">导出内容为集群专属字段清理后的清单</span>
              <div className="spacer" />
              <button className="btn" disabled={busy} onClick={() => void runBackup('yaml')}>下载 YAML</button>
              <button className="btn primary" disabled={busy} onClick={() => void runBackup('json')}>{busy ? '导出中…' : '下载 JSON（可还原）'}</button>
            </div>
          </div>
        )}

        {tab === 'restore' && (
          <div className="backup-body">
            <div className="backup-row">
              <div>
                <div className="setting-label">备份文件</div>
                <div className="setting-hint">支持 JSON 归档（推荐）或 kubectl 风格多文档 YAML</div>
              </div>
              <label className="btn">
                选择文件
                <input type="file" className="visually-hidden" accept=".json,.yaml,.yml" onChange={(e) => void pickFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>
            {fileName && <div className="setting-hint">已选择：{fileName}</div>}
            <textarea
              className="yaml-input backup-yaml"
              spellCheck={false}
              placeholder="或者直接把备份内容粘贴到这里…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <div className="backup-row">
              <div>
                <div className="setting-label">已存在的资源</div>
                <div className="setting-hint">覆盖会用备份内容替换现有对象；跳过则只创建缺失的对象</div>
              </div>
              <select className="field setting-select" value={mode} onChange={(e) => setMode(e.target.value as 'apply' | 'skip')}>
                <option value="apply">覆盖已有</option>
                <option value="skip">跳过已存在</option>
              </select>
            </div>
            <div className="backup-row">
              <div>
                <div className="setting-label">仅预演（dry-run）</div>
                <div className="setting-hint">只校验 API 是否接受，不真正修改集群</div>
              </div>
              <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
            </div>
            <div className="connect-actions">
              <span className="muted">还原需要对应资源的写权限</span>
              <div className="spacer" />
              <button className="btn primary" disabled={busy || !content.trim()} onClick={() => void runRestore()}>
                {busy ? '处理中…' : dryRun ? '开始预演' : '开始还原'}
              </button>
            </div>
            {result && (
              <div className="restore-result">
                <div className="restore-summary">
                  共 {result.summary.total} 项：新增 {result.summary.created}，替换 {result.summary.replaced}，跳过 {result.summary.skipped}，失败 {result.summary.failed}
                  {result.summary.dryRun ? '（预演，未修改集群）' : ''}
                </div>
                <div className="restore-list">
                  {result.results.map((item, index) => (
                    <div className={`restore-item ${item.action}`} key={index}>
                      <span className={`pill ${item.action === 'failed' ? 'bad' : item.action === 'skipped' ? 'muted' : 'ok'}`}>{item.action}</span>
                      <span className="restore-name">{item.kind}/{item.name}{item.namespace ? ` · ${item.namespace}` : ''}</span>
                      {item.error && <span className="restore-error">{item.error}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
