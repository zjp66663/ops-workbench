import { useEffect, useState } from 'react';
import { api, type HelmRelease } from '../../api';
import { Icon } from '../../icons';

function formatTime(value: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function statusTone(status: string): string {
  const value = status.toLowerCase();
  if (value === 'deployed' || value === 'superseded') return value === 'deployed' ? 'ok' : 'muted';
  if (value.includes('fail')) return 'bad';
  if (value.includes('pending') || value.includes('uninstall')) return 'warn';
  return 'muted';
}

export function HelmReleases() {
  const [items, setItems] = useState<HelmRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.helmReleases();
      setItems(res.items ?? []);
      if (res.error) setError(res.error);
    } catch (err: any) {
      setError(err?.message ?? String(err));
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="helm-view">
      <div className="helm-head">
        <div>
          <div className="eyebrow">Helm</div>
          <h2>Helm 发布</h2>
          <p className="muted">读取集群中 Helm v3 release Secret（owner=helm）</p>
        </div>
        <button className="btn" disabled={loading} onClick={() => void load()}>
          <Icon name="refresh" size={14} />刷新
        </button>
      </div>
      {error && <div className="banner error-text">{error}</div>}
      {loading && !items.length && <div className="muted helm-empty">正在读取 Helm 发布…</div>}
      {!loading && !items.length && !error && <div className="muted helm-empty">当前集群没有 Helm v3 发布，或当前身份无权读取 release Secret。</div>}
      {items.length > 0 && (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr>
                <th>名称</th>
                <th>命名空间</th>
                <th>状态</th>
                <th>版本</th>
                <th>Chart</th>
                <th>App 版本</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={`${item.namespace}/${item.name}/${item.version}`}>
                  <td>{item.name}</td>
                  <td className="muted">{item.namespace}</td>
                  <td><span className={`pill ${statusTone(item.status)}`}>{item.status}</span></td>
                  <td>{item.version}</td>
                  <td>{item.chart}{item.chartVersion ? `-${item.chartVersion}` : ''}</td>
                  <td>{item.appVersion || '-'}</td>
                  <td className="muted">{formatTime(item.updated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
