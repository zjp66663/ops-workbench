import { useCallback, useEffect, useRef, useState } from 'react';
import { usageTone } from './usage';

export interface ServerHostInfo {
  name: string;
  username: string;
  host: string;
  port: number;
}

interface CpuMetrics {
  usage: number;
  user: number;
  system: number;
  iowait: number;
  count: number;
  cores: { id: string; usage: number }[];
}

export interface ServerMetrics {
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  uptimeSeconds: number;
  uptimeText: string;
  load: string;
  memTotalKb: number;
  memUsedKb: number;
  memAvailableKb: number;
  memPct: number;
  swapTotalKb: number;
  swapUsedKb: number;
  swapPct: number;
  diskTotalMb: number;
  diskUsedMb: number;
  diskPct: number;
  netRxBytes: number;
  netTxBytes: number;
  rxRate: number;
  txRate: number;
  cpu: CpuMetrics;
  diskParts: DiskPartitionMetric[];
  processes: ProcessMetric[];
}

export interface DiskPartitionMetric {
  filesystem: string;
  mount: string;
  totalMb: number;
  usedMb: number;
  pct: number;
}

export interface ProcessMetric {
  pid: string;
  name: string;
  cpu: number;
  mem: number;
}

const COMMAND = `sh -c '${[
  'printf "###HOST\\n"',
  'hostname',
  'printf "###OS\\n"',
  'cat /etc/os-release 2>/dev/null',
  'printf "###KERNEL\\n"',
  'uname -r',
  'uname -m',
  'printf "###UPTIME\\n"',
  'cat /proc/uptime',
  'printf "###LOAD\\n"',
  'cat /proc/loadavg',
  'printf "###MEM\\n"',
  'cat /proc/meminfo',
  'printf "###DISK\\n"',
  'df -Pm /',
  'printf "###NET1\\n"',
  'cat /proc/net/dev',
  'printf "###CPU1\\n"',
  'cat /proc/stat',
  'sleep 0.5',
  'printf "###NET2\\n"',
  'cat /proc/net/dev',
  'printf "###CPU2\\n"',
  'cat /proc/stat',
  'printf "###UPTIME2\\n"',
  'cat /proc/uptime',
  'printf "###DISKPARTS\\n"',
  'df -Pm 2>/dev/null | head -20',
  'printf "###PROCESSES\\n"',
  'ps -eo pid,comm,%cpu,%mem --sort=-%cpu 2>/dev/null | head -9',
].join('; ')}'`;

function parseSections(output: string): Record<string, string> {
  const sections: Record<string, string> = {};
  let current = '';
  for (const raw of output.split(/\r?\n/)) {
    if (raw.startsWith('###')) {
      current = raw.slice(3).trim();
      sections[current] = '';
    } else if (current) {
      sections[current] += `${raw}\n`;
    }
  }
  return sections;
}

function firstLine(text: string | undefined): string {
  return (text ?? '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
}

function parseCpuSnapshot(text: string | undefined): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const line of (text ?? '').split(/\r?\n/)) {
    const match = /^(cpu\d*)\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const values = match[2]
      .trim()
      .split(/\s+/)
      .slice(0, 8)
      .map((value) => Number(value) || 0);
    map.set(match[1], values);
  }
  return map;
}

function cpuDelta(first: number[] | undefined, second: number[] | undefined): { usage: number; user: number; system: number; iowait: number } {
  if (!first || !second) return { usage: 0, user: 0, system: 0, iowait: 0 };
  const delta = (index: number) => Math.max(0, (second[index] ?? 0) - (first[index] ?? 0));
  const deltaUser = delta(0) + delta(1);
  const deltaSystem = delta(2) + delta(5) + delta(6) + delta(7);
  const deltaIdle = delta(3);
  const deltaIowait = delta(4);
  const total = deltaUser + deltaSystem + deltaIdle + deltaIowait;
  if (total <= 0) return { usage: 0, user: 0, system: 0, iowait: 0 };
  return {
    usage: Math.max(0, Math.min(100, ((total - deltaIdle - deltaIowait) / total) * 100)),
    user: Math.max(0, Math.min(100, (deltaUser / total) * 100)),
    system: Math.max(0, Math.min(100, (deltaSystem / total) * 100)),
    iowait: Math.max(0, Math.min(100, (deltaIowait / total) * 100)),
  };
}

function parseNetSnapshot(text: string | undefined): { rx: number; tx: number } {
  let rx = 0;
  let tx = 0;
  for (const line of (text ?? '').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const iface = line.slice(0, colon).trim();
    if (!iface || iface === 'lo') continue;
    const fields = line.slice(colon + 1).trim().split(/\s+/);
    rx += Number(fields[0]) || 0;
    tx += Number(fields[8]) || 0;
  }
  return { rx, tx };
}

function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const totalMinutes = Math.floor(seconds / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 100 || index === 0 ? 0 : digits)} ${units[index]}`;
}

export function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}

function parseMetrics(output: string): ServerMetrics {
  const sections = parseSections(output);
  const hostname = firstLine(sections.HOST) || '—';
  let os = '';
  for (const line of (sections.OS ?? '').split(/\r?\n/)) {
    const match = /^PRETTY_NAME=(.*)$/.exec(line.trim());
    if (match) {
      os = match[1].replace(/^"|"$/g, '');
      break;
    }
  }
  if (!os) os = firstLine(sections.OS) || '—';
  const kernelLines = (sections.KERNEL ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const kernel = kernelLines[0] || '—';
  const arch = kernelLines[1] || '—';

  const uptime1 = Number(firstLine(sections.UPTIME).split(/\s+/)[0]) || 0;
  const uptime2 = Number(firstLine(sections.UPTIME2).split(/\s+/)[0]) || uptime1;
  const elapsed = Math.max(0.05, uptime2 - uptime1 || 0.5);
  const load = (firstLine(sections.LOAD).split(/\s+/).slice(0, 3) || []).join(' / ');

  const mem: Record<string, number> = {};
  for (const line of (sections.MEM ?? '').split(/\r?\n/)) {
    const match = /^(\w+):\s+(\d+)/.exec(line.trim());
    if (match) mem[match[1]] = Number(match[2]) || 0;
  }
  const memTotalKb = mem.MemTotal ?? 0;
  const memAvailableKb = mem.MemAvailable ?? (mem.MemFree ?? 0) + (mem.Buffers ?? 0) + (mem.Cached ?? 0);
  const memUsedKb = Math.max(0, memTotalKb - memAvailableKb);
  const swapTotalKb = mem.SwapTotal ?? 0;
  const swapUsedKb = Math.max(0, swapTotalKb - (mem.SwapFree ?? 0));

  const diskLines = (sections.DISK ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const diskLine = diskLines[diskLines.length - 1] ?? '';
  const diskParts = diskLine.split(/\s+/);
  const diskTotalMb = Number(diskParts[1]) || 0;
  const diskUsedMb = Number(diskParts[2]) || 0;
  const diskUseText = Number((diskParts[4] ?? '').replace('%', '')) || (diskTotalMb > 0 ? (diskUsedMb / diskTotalMb) * 100 : 0);

  const diskPartitions: DiskPartitionMetric[] = [];
  for (const line of (sections.DISKPARTS ?? '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
    if (/^Filesystem\b/i.test(line)) continue;
    const fields = line.split(/\s+/);
    if (fields.length < 6 || !fields[0] || /^(tmpfs|devtmpfs|proc|sysfs|cgroup|overlay|shm)$/i.test(fields[0])) continue;
    const mount = fields[5];
    if (!mount.startsWith('/')) continue;
    const totalMb = Number(fields[1]) || 0;
    const usedMb = Number(fields[2]) || 0;
    const pct = Number((fields[4] ?? '').replace('%', '')) || (totalMb > 0 ? (usedMb / totalMb) * 100 : 0);
    diskPartitions.push({ filesystem: fields[0], mount, totalMb, usedMb, pct });
    if (diskPartitions.length >= 12) break;
  }

  const processes: ProcessMetric[] = [];
  for (const line of (sections.PROCESSES ?? '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
    if (/^PID\b/i.test(line)) continue;
    const fields = line.split(/\s+/);
    if (fields.length < 4) continue;
    const pid = fields[0];
    const name = fields[1];
    const cpu = Number(fields[2]);
    const mem = Number(fields[3]);
    if (!pid || !name || !Number.isFinite(cpu) || !Number.isFinite(mem)) continue;
    processes.push({ pid, name, cpu, mem });
    if (processes.length >= 8) break;
  }

  const net1 = parseNetSnapshot(sections.NET1);
  const net2 = parseNetSnapshot(sections.NET2);
  const cpu1 = parseCpuSnapshot(sections.CPU1);
  const cpu2 = parseCpuSnapshot(sections.CPU2);
  const overall = cpuDelta(cpu1.get('cpu'), cpu2.get('cpu'));
  const cores = Array.from(cpu2.keys())
    .filter((key) => key !== 'cpu')
    .map((key) => ({
      id: key.replace('cpu', ''),
      usage: cpuDelta(cpu1.get(key), cpu2.get(key)).usage,
    }))
    .sort((a, b) => Number(a.id) - Number(b.id));

  return {
    hostname,
    os,
    kernel,
    arch,
    uptimeSeconds: uptime2,
    uptimeText: formatUptime(uptime2),
    load: load || '—',
    memTotalKb,
    memUsedKb,
    memAvailableKb,
    memPct: memTotalKb > 0 ? (memUsedKb / memTotalKb) * 100 : 0,
    swapTotalKb,
    swapUsedKb,
    swapPct: swapTotalKb > 0 ? (swapUsedKb / swapTotalKb) * 100 : 0,
    diskTotalMb,
    diskUsedMb,
    diskPct: diskUseText,
    netRxBytes: net2.rx,
    netTxBytes: net2.tx,
    rxRate: Math.max(0, net2.rx - net1.rx) / elapsed,
    txRate: Math.max(0, net2.tx - net1.tx) / elapsed,
    cpu: {
      usage: overall.usage,
      user: overall.user,
      system: overall.system,
      iowait: overall.iowait,
      count: cores.length,
      cores,
    },
    diskParts: diskPartitions,
    processes,
  };
}

export function useServerMetrics(
  execCommand: (command: string, timeoutMs?: number) => Promise<{ output: string; exitCode: number | null; timedOut: boolean }>,
  enabled: boolean,
) {
  const [data, setData] = useState<ServerMetrics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const execRef = useRef(execCommand);
  execRef.current = execCommand;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const result = await execRef.current(COMMAND, 15_000);
      setData(parseMetrics(result.output));
      setError('');
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      await refresh();
      if (alive) timer = window.setTimeout(() => void tick(), 5000);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [enabled, refresh]);

  return { data, error, loading, refresh };
}

function MeterRow({ label, value, pct, sub }: { label: string; value: string; pct: number; sub?: string }) {
  const tone = usageTone(pct);
  return (
    <div className={`srv-side-row tone-${tone}`} title={sub ? `${label}：${sub}` : `${label}：${value}`}>
      <div className="srv-side-row-head">
        <span>{label}</span>
        <span className="srv-side-value">{value}</span>
      </div>
      <div className="srv-side-bar">
        <span style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} />
      </div>
      {sub && <div className="srv-side-sub">{sub}</div>}
    </div>
  );
}

export function ServerSidePanel({
  metrics,
  error,
  loading,
  onOpen,
}: {
  metrics: ServerMetrics | null;
  error: string;
  loading: boolean;
  onOpen: () => void;
}) {
  // 默认收起监控侧栏，把宽度优先留给终端；点击窄条可展开服务器指标。
  const [collapsed, setCollapsed] = useState(true);

  if (collapsed) {
    return (
      <aside className="srv-side collapsed">
        <button className="srv-side-expand" title="展开服务器信息" onClick={() => setCollapsed(false)}>
          服务器
        </button>
      </aside>
    );
  }

  const cpuPct = metrics?.cpu.usage ?? 0;
  const memPct = metrics?.memPct ?? 0;
  const diskPct = metrics?.diskPct ?? 0;

  return (
    <aside
      className="srv-side"
      role="button"
      tabIndex={0}
      title="点击查看服务器概览"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="srv-side-head">
        <span>服务器</span>
        <span className={`srv-side-badge tone-${usageTone(cpuPct)}`}>{loading ? '…' : metrics ? `${Math.round(cpuPct)}%` : '—'}</span>
        <button
          className="srv-side-collapse"
          title="收起服务器面板"
          onClick={(event) => {
            event.stopPropagation();
            setCollapsed(true);
          }}
        >
          ‹
        </button>
      </div>
      {error && <div className="srv-side-error">{error}</div>}
      <div className="srv-side-body">
        <MeterRow label="CPU" value={`${cpuPct.toFixed(1)}%`} pct={cpuPct} sub={metrics ? `${metrics.cpu.count} 核 · 用户 ${metrics.cpu.user.toFixed(1)}%` : '采样中…'} />
        <MeterRow
          label="内存"
          value={`${memPct.toFixed(1)}%`}
          pct={memPct}
          sub={metrics ? `${formatBytes(metrics.memUsedKb * 1024)} / ${formatBytes(metrics.memTotalKb * 1024)}` : '采样中…'}
        />
        <MeterRow
          label="磁盘"
          value={`${diskPct.toFixed(1)}%`}
          pct={diskPct}
          sub={metrics ? `${formatBytes(metrics.diskUsedMb * 1024 * 1024)} / ${formatBytes(metrics.diskTotalMb * 1024 * 1024)}` : '采样中…'}
        />
        <div className="srv-side-net">
          <div className="srv-side-net-row">
            <span>上传</span>
            <span className="srv-side-net-value up">{metrics ? formatRate(metrics.txRate) : '—'}</span>
          </div>
          <div className="srv-side-net-row">
            <span>下载</span>
            <span className="srv-side-net-value down">{metrics ? formatRate(metrics.rxRate) : '—'}</span>
          </div>
        </div>
      </div>
      <div className="srv-side-foot">点击查看详情</div>
    </aside>
  );
}

function DetailBar({ label, value, pct }: { label: string; value: string; pct: number }) {
  const tone = usageTone(pct);
  return (
    <div className={`srv-detail-meter tone-${tone}`}>
      <div className="srv-detail-meter-head">
        <span>{label}</span>
        <span>{value}</span>
      </div>
      <div className="srv-detail-bar">
        <span style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

export function ServerDetailPanel({
  open,
  metrics,
  error,
  loading,
  host,
  onClose,
  onRefresh,
}: {
  open: boolean;
  metrics: ServerMetrics | null;
  error: string;
  loading: boolean;
  host: ServerHostInfo;
  onClose: () => void;
  onRefresh: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const cpu = metrics?.cpu;
  const memTotalGb = metrics ? formatBytes(metrics.memTotalKb * 1024) : '—';
  const memUsedGb = metrics ? formatBytes(metrics.memUsedKb * 1024) : '—';
  const diskTotal = metrics ? formatBytes(metrics.diskTotalMb * 1024 * 1024) : '—';
  const diskUsed = metrics ? formatBytes(metrics.diskUsedMb * 1024 * 1024) : '—';

  return (
    <div className="srv-detail-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="srv-detail" role="dialog" aria-label="服务器概览">
        <header className="srv-detail-head">
          <div>
            <h2>服务器概览</h2>
            <div className="srv-detail-host">
              {host.username}@{host.host}:{host.port}
              <span className="muted"> · {metrics?.hostname || host.name}</span>
            </div>
          </div>
          <div className="srv-detail-actions">
            <button className="btn tiny" disabled={loading} onClick={onRefresh}>{loading ? '刷新中…' : '刷新'}</button>
            <button className="btn tiny" onClick={onClose} title="关闭" aria-label="关闭">✕</button>
          </div>
        </header>
        {error && <div className="banner error-text">{error}</div>}
        <div className="srv-detail-meta">
          <span>用户 <b>{host.username}</b></span>
          <span>系统 <b>{metrics?.os || '—'}</b></span>
          <span>架构 <b>{metrics?.arch || '—'}</b></span>
          <span>内核 <b>{metrics?.kernel || '—'}</b></span>
          <span>运行时间 <b>{metrics?.uptimeText || '—'}</b></span>
          <span>负载 <b>{metrics?.load || '—'}</b></span>
        </div>
        {!metrics && loading && <div className="muted helm-empty">正在采集服务器指标…</div>}
        {metrics && (
          <div className="srv-detail-grid">
            <section className="srv-detail-card">
              <div className="srv-detail-card-head">
                <h3>CPU</h3>
                <span className={`srv-detail-big tone-${usageTone(cpu?.usage ?? 0)}`}>{cpu ? `${cpu.usage.toFixed(1)}%` : '—'}</span>
              </div>
              <div className={`srv-detail-bar tone-${usageTone(cpu?.usage ?? 0)}`}>
                <span style={{ width: `${Math.max(1, Math.min(100, cpu?.usage ?? 0))}%` }} />
              </div>
              <div className="srv-detail-kv">
                <span>用户态 <b>{cpu?.user.toFixed(1) ?? '—'}%</b></span>
                <span>内核态 <b>{cpu?.system.toFixed(1) ?? '—'}%</b></span>
                <span>I/O 等待 <b>{cpu?.iowait.toFixed(1) ?? '—'}%</b></span>
              </div>
              <div className="srv-cpu-grid">
                {cpu?.cores.map((core) => (
                <div className={`srv-cpu-core tone-${usageTone(core.usage)}`} key={core.id}>
                    <div className="srv-cpu-core-head"><span>CPU{core.id}</span><span>{core.usage.toFixed(1)}%</span></div>
                <div className={`srv-detail-bar tone-${usageTone(core.usage)}`}><span style={{ width: `${Math.max(1, Math.min(100, core.usage))}%` }} /></div>
                  </div>
                ))}
              </div>
            </section>

            <section className="srv-detail-card">
              <div className="srv-detail-card-head">
                <h3>内存</h3>
                <span className={`srv-detail-big tone-${usageTone(metrics.memPct)}`}>{metrics.memPct.toFixed(1)}%</span>
              </div>
              <DetailBar label="物理内存" value={`${memUsedGb} / ${memTotalGb}`} pct={metrics.memPct} />
              <DetailBar
                label="Swap"
                value={metrics.swapTotalKb > 0 ? `${formatBytes(metrics.swapUsedKb * 1024)} / ${formatBytes(metrics.swapTotalKb * 1024)}` : '未启用'}
                pct={metrics.swapPct}
              />
            </section>

            <section className="srv-detail-card">
              <div className="srv-detail-card-head">
                <h3>磁盘</h3>
                <span className={`srv-detail-big tone-${usageTone(metrics.diskPct)}`}>{metrics.diskPct.toFixed(1)}%</span>
              </div>
              <DetailBar label="根分区" value={`${diskUsed} / ${diskTotal}`} pct={metrics.diskPct} />
              {metrics.diskParts.filter((part) => part.mount !== '/').slice(0, 6).map((part) => (
                <div className="srv-disk-row" key={`${part.filesystem}-${part.mount}`}>
                  <div className="srv-disk-row-head">
                    <span title={`${part.filesystem} · ${formatBytes(part.usedMb * 1024 * 1024)} / ${formatBytes(part.totalMb * 1024 * 1024)}`}>{part.mount}</span>
                    <b className={`tone-${usageTone(part.pct)}`}>{part.pct.toFixed(1)}%</b>
                  </div>
                  <div className={`srv-detail-bar tone-${usageTone(part.pct)}`}>
                    <span style={{ width: `${Math.max(1, Math.min(100, part.pct))}%` }} />
                  </div>
                </div>
              ))}
            </section>

            <section className="srv-detail-card">
              <div className="srv-detail-card-head">
                <h3>网络</h3>
                <span className="srv-detail-big">{formatRate(metrics.txRate)}</span>
              </div>
              <div className="srv-detail-net-row"><span>上传速率</span><b className="up">{formatRate(metrics.txRate)}</b></div>
              <div className="srv-detail-net-row"><span>下载速率</span><b className="down">{formatRate(metrics.rxRate)}</b></div>
              <div className="srv-detail-net-row"><span>累计上行</span><b>{formatBytes(metrics.netTxBytes)}</b></div>
              <div className="srv-detail-net-row"><span>累计下行</span><b>{formatBytes(metrics.netRxBytes)}</b></div>
            </section>

            <section className="srv-detail-card srv-detail-card-wide">
              <div className="srv-detail-card-head">
                <h3>Top 进程</h3>
                <span className="muted">按 CPU 使用率</span>
              </div>
              {metrics.processes.length ? (
                <div className="srv-process-table">
                  <div className="srv-process-row srv-process-header">
                    <span>PID</span><span>进程</span><span>CPU</span><span>内存</span>
                  </div>
                  {metrics.processes.map((process) => (
                    <div className="srv-process-row" key={`${process.pid}-${process.name}`}>
                      <span className="mono-sm">{process.pid}</span>
                      <span className="srv-process-name" title={process.name}>{process.name}</span>
                      <span className={`tone-${usageTone(process.cpu)}`}>{process.cpu.toFixed(1)}%</span>
                      <span className={`tone-${usageTone(process.mem)}`}>{process.mem.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted">暂无进程数据</div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
