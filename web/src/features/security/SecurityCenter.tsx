import { useEffect, useState } from 'react';
import { api, type SecurityFinding } from '../../api';
import { Icon } from '../../icons';

const SEVERITY_LABEL: Record<SecurityFinding['severity'], string> = {
  high: '高',
  medium: '中',
  low: '低',
  info: '提示',
};

const SEVERITY_TONE: Record<SecurityFinding['severity'], string> = {
  high: 'bad',
  medium: 'warn',
  low: 'info',
  info: 'muted',
};

export function SecurityCenter() {
  const [findings, setFindings] = useState<SecurityFinding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | SecurityFinding['severity']>('all');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.securityScan();
      setFindings(res.findings ?? []);
    } catch (err: any) {
      setError(err?.message ?? String(err));
      setFindings([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const counts = {
    high: findings.filter((item) => item.severity === 'high').length,
    medium: findings.filter((item) => item.severity === 'medium').length,
    low: findings.filter((item) => item.severity === 'low').length,
    info: findings.filter((item) => item.severity === 'info').length,
  };
  const visible = filter === 'all' ? findings : findings.filter((item) => item.severity === filter);

  return (
    <div className="security-view">
      <div className="helm-head">
        <div>
          <div className="eyebrow">安全中心</div>
          <h2>安全扫描</h2>
          <p className="muted">基于 Pod/Deployment/Service 配置的轻量静态检查，不替代专业安全扫描器</p>
        </div>
        <button className="btn" disabled={loading} onClick={() => void load()}>
          <Icon name="refresh" size={14} />重新扫描
        </button>
      </div>
      {error && <div className="banner error-text">{error}</div>}
      <div className="security-cards">
        {(['high', 'medium', 'low', 'info'] as const).map((severity) => (
          <button
            key={severity}
            className={`security-card tone-${SEVERITY_TONE[severity]} ${filter === severity ? 'active' : ''}`}
            onClick={() => setFilter((prev) => (prev === severity ? 'all' : severity))}
          >
            <span className="security-card-label">{SEVERITY_LABEL[severity]}</span>
            <span className="security-card-value">{counts[severity]}</span>
            <span className="security-card-sub">{filter === severity ? '已筛选，再次点击取消' : '点击筛选'}</span>
          </button>
        ))}
      </div>
      <div className="security-toolbar">
        <button className={`btn tiny ${filter === 'all' ? 'primary' : ''}`} onClick={() => setFilter('all')}>
          全部 ({findings.length})
        </button>
      </div>
      {loading && !findings.length && <div className="muted helm-empty">正在扫描…</div>}
      {!loading && !visible.length && <div className="muted helm-empty">没有符合条件的检查项。</div>}
      {visible.length > 0 && (
        <div className="table-wrap">
          <table className="grid security-table">
            <thead>
              <tr>
                <th>级别</th>
                <th>资源类型</th>
                <th>命名空间</th>
                <th>名称</th>
                <th>问题</th>
                <th>建议</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id}>
                  <td><span className={`pill ${SEVERITY_TONE[item.severity]}`}>{SEVERITY_LABEL[item.severity]}</span></td>
                  <td>{item.resourceKind}</td>
                  <td className="muted">{item.namespace || '-'}</td>
                  <td>{item.name}</td>
                  <td>{item.message}</td>
                  <td className="muted">{item.recommendation || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
