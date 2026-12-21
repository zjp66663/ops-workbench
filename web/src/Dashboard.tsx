import { useEffect, useState } from 'react';
import { api, type Meta, type MetricsResult } from './api';
import { Icon } from './icons';
import { usageTone } from './usage';
import {
  age,
  formatCpuValue,
  formatMemoryValue,
  nodeCpu,
  nodeInternalIp,
  nodeMemory,
  nodeReady,
  parseCpu,
  parseMemory,
  podReady,
  podRestarts,
  podStatus,
  toneOf,
} from './columns';

interface Props {
  meta: Meta;
  refreshKey: number;
  metrics?: MetricsResult | null;
  onOpen: (view: string) => void;
}

interface Data {
  nodes: any[];
  namespaces: any[];
  pods: any[];
  deployments: any[];
  statefulsets: any[];
  daemonsets: any[];
  jobs: any[];
  services: any[];
  events: any[];
}

export function Dashboard({ meta, refreshKey, metrics, onOpen }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    (async () => {
      try {
        const [nodes, namespaces, pods, deployments, statefulsets, daemonsets, jobs, services, events] = await Promise.all([
          api.list('nodes', ''),
          api.list('namespaces', ''),
          api.list('pods', '*'),
          api.list('deployments', '*'),
          api.list('statefulsets', '*'),
          api.list('daemonsets', '*'),
          api.list('jobs', '*'),
          api.list('services', '*'),
          api.list('events', '*'),
        ]);
        if (!alive) return;
        setData({
          nodes: nodes.items ?? [],
          namespaces: namespaces.items ?? [],
          pods: pods.items ?? [],
          deployments: deployments.items ?? [],
          statefulsets: statefulsets.items ?? [],
          daemonsets: daemonsets.items ?? [],
          jobs: jobs.items ?? [],
          services: services.items ?? [],
          events: events.items ?? [],
        });
      } catch (err: any) {
        if (alive) setError(err.message ?? String(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [refreshKey, meta.activeClusterId]);

  if (error) return <div className="banner error-text">{error}</div>;
  if (!data || loading) {
    return (
      <div className="dash">
        <div className="dash-head">
          <div>
            <div className="dash-title">集群概览</div>
            <div className="dash-sub muted">正在加载…</div>
          </div>
        </div>
        <div className="dash-grid">
          {[0, 1, 2, 3].map((index) => (
            <div className="card" key={index}>
              <div className="skeleton skeleton-row short" style={{ height: 16, marginBottom: 10 }} />
              <div className="skeleton skeleton-row" style={{ height: 26, width: '60%' }} />
            </div>
          ))}
          <div className="card wide">
            <div className="skeleton skeleton-row short" style={{ marginBottom: 12 }} />
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="skeleton skeleton-row" style={{ marginBottom: 10, width: index % 2 ? '80%' : '100%' }} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const nodesReady = data.nodes.filter((n) => nodeReady(n) === '就绪').length;
  const running = data.pods.filter((p) => podStatus(p) === 'Running').length;
  const issues = data.pods.filter((p) => !['Running', 'Succeeded', 'Completed'].includes(podStatus(p))).length;

  const podCounts = new Map<string, number>();
  for (const p of data.pods) podCounts.set(podStatus(p), (podCounts.get(podStatus(p)) ?? 0) + 1);
  const podStates = [...podCounts.entries()].sort((a, b) => b[1] - a[1]);
  const maxPodCount = Math.max(1, ...podStates.map(([, n]) => n));

  const deployIssues = data.deployments.filter((d) => (d.status?.readyReplicas ?? 0) < (d.spec?.replicas ?? 0)).length;
  const warnings = data.events
    .filter((e) => e.type === 'Warning')
    .sort((a, b) => new Date(b.lastTimestamp ?? b.metadata?.creationTimestamp ?? 0).getTime() - new Date(a.lastTimestamp ?? a.metadata?.creationTimestamp ?? 0).getTime())
    .slice(0, 6);
  const workloads = data.deployments.length + data.statefulsets.length + data.daemonsets.length + data.jobs.length;
  const clusterName = meta.clusters.find((c) => c.id === meta.activeClusterId)?.name ?? meta.currentContext;

  const nodeMetrics = new Map<string, any>();
  for (const m of metrics?.nodes ?? []) nodeMetrics.set(m.metadata?.name, m);
  const nodeUsage = (node: any) => {
    const metric = nodeMetrics.get(node.metadata?.name);
    const cpu = parseCpu(metric?.usage?.cpu);
    const mem = parseMemory(metric?.usage?.memory);
    const cpuCap = parseCpu(node.status?.allocatable?.cpu);
    const memCap = parseMemory(node.status?.allocatable?.memory);
    return {
      cpu,
      mem,
      cpuPct: cpuCap ? Math.min(100, (cpu / cpuCap) * 100) : 0,
      memPct: memCap ? Math.min(100, (mem / memCap) * 100) : 0,
    };
  };
  let usedCpu = 0;
  let usedMem = 0;
  let allocCpu = 0;
  let allocMem = 0;
  if (metrics?.available) {
    for (const node of data.nodes) {
      const usage = nodeUsage(node);
      usedCpu += usage.cpu;
      usedMem += usage.mem;
      allocCpu += parseCpu(node.status?.allocatable?.cpu);
      allocMem += parseMemory(node.status?.allocatable?.memory);
    }
  }
  const clusterCpuPct = allocCpu ? Math.min(100, (usedCpu / allocCpu) * 100) : 0;
  const clusterMemPct = allocMem ? Math.min(100, (usedMem / allocMem) * 100) : 0;
const pctTone = (pct: number): 'ok' | 'warn' | 'bad' => usageTone(pct);
  const showMetrics = Boolean(metrics?.available);

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <div className="dash-title">集群概览</div>
        <div className="dash-sub muted">{clusterName} · {meta.currentContext} · {meta.server}</div>
          {metrics && !metrics.available && <div className="dash-sub muted">未检测到 metrics-server，资源用量暂不可用</div>}
        </div>
      </div>

      <div className="dash-cards">
        <StatCard
          icon="nodes"
          label="节点"
          value={`${nodesReady}/${data.nodes.length}`}
          sub={nodesReady === data.nodes.length ? '全部就绪' : `${data.nodes.length - nodesReady} 个未就绪`}
          tone={nodesReady === data.nodes.length ? 'ok' : 'warn'}
          onClick={() => onOpen('nodes')}
        />
        <StatCard
          icon="pods"
          label="Pod"
          value={String(data.pods.length)}
          sub={issues ? `${running} Running · ${issues} 异常` : `${running} Running`}
          tone={issues ? 'warn' : 'ok'}
          onClick={() => onOpen('pods')}
        />
        <StatCard
          icon="deployments"
          label="工作负载"
          value={String(workloads)}
          sub={`Deployment ${data.deployments.length} · StatefulSet ${data.statefulsets.length} · DaemonSet ${data.daemonsets.length}`}
          tone={deployIssues ? 'warn' : 'muted'}
          onClick={() => onOpen('deployments')}
        />
        <StatCard icon="services" label="Service" value={String(data.services.length)} sub={`命名空间 ${data.namespaces.length} 个`} tone="muted" onClick={() => onOpen('services')} />
        {showMetrics && (
          <>
            <StatCard
              icon="daemonsets"
              label="CPU 使用率"
              value={`${clusterCpuPct.toFixed(1)}%`}
              sub={`${formatCpuValue(usedCpu)} / ${formatCpuValue(allocCpu)}`}
              tone={pctTone(clusterCpuPct)}
              usage
              onClick={() => onOpen('nodes')}
            />
            <StatCard
              icon="pv"
              label="内存使用率"
              value={`${clusterMemPct.toFixed(1)}%`}
              sub={`${formatMemoryValue(usedMem)} / ${formatMemoryValue(allocMem)}`}
              tone={pctTone(clusterMemPct)}
              usage
              onClick={() => onOpen('nodes')}
            />
          </>
        )}
      </div>

      <div className="dash-grid">
        <UsageTrend metrics={metrics} nodes={data.nodes} clusterKey={meta.activeClusterId} />
        <section className="card">
          <header className="card-head">
            <h3>Pod 状态分布</h3>
            <button className="link" onClick={() => onOpen('pods')}>查看全部 →</button>
          </header>
          {podStates.length === 0 && <p className="muted">集群里还没有 Pod。</p>}
          <div className="state-bars">
            {podStates.map(([state, count]) => (
              <div className="state-row" key={state}>
                <span className="state-name"><span className={`pill ${toneOf(state)}`}>{state}</span></span>
                <div className="bar"><div className={`bar-fill tone-${toneOf(state)}`} style={{ width: `${Math.max(4, (count / maxPodCount) * 100)}%` }} /></div>
                <span className="state-count">{count}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card wide">
          <header className="card-head">
            <h3>节点</h3>
            <button className="link" onClick={() => onOpen('nodes')}>查看全部 →</button>
          </header>
          <table className="mini compact">
            <thead>
              <tr>
                <th>名称</th>
                <th>状态</th>
                <th>内网IP</th>
                <th>CPU</th>
                <th>内存</th>
                {showMetrics && <th>CPU 使用</th>}
                {showMetrics && <th>内存使用</th>}
              </tr>
            </thead>
            <tbody>
              {data.nodes.map((n) => (
                <tr key={n.metadata?.name}>
                  <td>{n.metadata?.name}</td>
                  <td><span className={`pill ${nodeReady(n) === '就绪' ? 'ok' : 'bad'}`}>{nodeReady(n)}</span></td>
                  <td className="mono-sm muted">{nodeInternalIp(n)}</td>
                  <td>{nodeCpu(n)}</td>
                  <td>{nodeMemory(n)}</td>
                  {showMetrics && (
                    <td>
                      <UsageCell pct={nodeUsage(n).cpuPct} label={`${nodeUsage(n).cpuPct.toFixed(0)}%`} />
                    </td>
                  )}
                  {showMetrics && (
                    <td>
                      <UsageCell pct={nodeUsage(n).memPct} label={`${nodeUsage(n).memPct.toFixed(0)}%`} />
                    </td>
                  )}
                </tr>
              ))}
              {!data.nodes.length && (
                <tr>
                  <td colSpan={showMetrics ? 7 : 5} className="muted">没有节点。</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="card wide">
          <header className="card-head">
            <h3>最近警告事件</h3>
            <button className="link" onClick={() => onOpen('events')}>全部事件 →</button>
          </header>
          {!warnings.length && <p className="muted">暂无警告事件。</p>}
          <div className="event-list">
            {warnings.map((e, i) => (
              <div className="event-row" key={i}>
                <span className="pill warn">Warning</span>
                <span className="event-reason">{e.reason ?? '-'}</span>
                <span className="mono-sm muted event-obj">{e.involvedObject?.kind}/{e.involvedObject?.name}</span>
                <span className="event-msg muted">{e.message}</span>
                <span className="event-age muted">{age(e.lastTimestamp ?? e.metadata?.creationTimestamp)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <header className="card-head">
            <h3>最近 Pod</h3>
            <button className="link" onClick={() => onOpen('pods')}>查看全部 →</button>
          </header>
          <table className="mini compact">
            <thead>
              <tr>
                <th>名称</th>
                <th>命名空间</th>
                <th>状态</th>
                <th>就绪</th>
                <th>重启</th>
              </tr>
            </thead>
            <tbody>
              {[...data.pods]
                .sort((a, b) => new Date(b.metadata?.creationTimestamp ?? 0).getTime() - new Date(a.metadata?.creationTimestamp ?? 0).getTime())
                .slice(0, 6)
                .map((p) => (
                  <tr key={p.metadata?.uid ?? `${p.metadata?.namespace}/${p.metadata?.name}`}>
                    <td>{p.metadata?.name}</td>
                    <td className="muted">{p.metadata?.namespace}</td>
                    <td><span className={`pill ${toneOf(podStatus(p))}`}>{podStatus(p)}</span></td>
                    <td>{podReady(p)}</td>
                    <td>{podRestarts(p)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
  tone,
  usage = false,
  onClick,
}: {
  icon: string;
  label: string;
  value: string;
  sub: string;
  tone: 'ok' | 'warn' | 'bad' | 'muted';
  usage?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`stat-card tone-${tone} ${usage ? 'usage-card' : ''}`} onClick={onClick}>
      <span className="stat-icon"><Icon name={icon} size={18} /></span>
      <span className="stat-body">
        <span className="stat-label">{label}</span>
        <span className="stat-value">{value}</span>
        <span className="stat-sub">{sub}</span>
      </span>
    </button>
  );
}

function UsageCell({ pct, label }: { pct: number; label: string }) {
  const tone = pct >= 85 ? 'bad' : pct >= 60 ? 'warn' : 'ok';
  return (
    <span className="usage-cell" title={label}>
      <span className="usage-bar">
        <span className={`bar-fill tone-${tone}`} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
      </span>
      <span className="usage-text">{label}</span>
    </span>
  );
}

function UsageTrend({ metrics, nodes, clusterKey }: { metrics?: MetricsResult | null; nodes: any[]; clusterKey?: string | null }) {
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);
  const [memHistory, setMemHistory] = useState<number[]>([]);

  useEffect(() => {
    setCpuHistory([]);
    setMemHistory([]);
  }, [clusterKey]);

  useEffect(() => {
    if (!metrics?.available) return;
    let usedCpu = 0;
    let usedMem = 0;
    let allocCpu = 0;
    let allocMem = 0;
    for (const node of nodes) {
      const metric = (metrics.nodes ?? []).find((m) => m.metadata?.name === node.metadata?.name);
      usedCpu += parseCpu(metric?.usage?.cpu);
      usedMem += parseMemory(metric?.usage?.memory);
      allocCpu += parseCpu(node.status?.allocatable?.cpu);
      allocMem += parseMemory(node.status?.allocatable?.memory);
    }
    const cpuPct = allocCpu ? Math.min(100, (usedCpu / allocCpu) * 100) : 0;
    const memPct = allocMem ? Math.min(100, (usedMem / allocMem) * 100) : 0;
    setCpuHistory((prev) => [...prev.slice(-59), cpuPct]);
    setMemHistory((prev) => [...prev.slice(-59), memPct]);
  }, [metrics, nodes]);

  if (!metrics?.available) return null;
  return (
    <section className="card wide">
      <header className="card-head">
        <h3>资源使用趋势</h3>
        <span className="muted" style={{ fontSize: 10.5 }}>每 15 秒采样 · 保留最近 15 分钟</span>
      </header>
      <div className="trend-grid">
        <div className="trend-row">
          <div className="trend-meta">
            <span className="trend-name">CPU 使用率</span>
            <span className="trend-value">{(cpuHistory[cpuHistory.length - 1] ?? 0).toFixed(1)}%</span>
          </div>
          <Sparkline points={cpuHistory} color="var(--accent)" />
        </div>
        <div className="trend-row">
          <div className="trend-meta">
            <span className="trend-name">内存使用率</span>
            <span className="trend-value">{(memHistory[memHistory.length - 1] ?? 0).toFixed(1)}%</span>
          </div>
          <Sparkline points={memHistory} color="var(--info)" />
        </div>
      </div>
    </section>
  );
}

function Sparkline({ points, color }: { points: number[]; color: string }) {
  const width = 420;
  const height = 44;
  const pad = 3;
  const polyline =
    points.length > 1
      ? points
          .map((p, i) => `${(i / (points.length - 1)) * width},${height - pad - (Math.max(0, Math.min(100, p)) / 100) * (height - pad * 2)}`)
          .join(' ')
      : '';
  return (
    <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="使用率趋势">
      {polyline && <polyline points={polyline} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}
