import type { ReactNode } from 'react';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export const toneOf = (value: string | undefined): Tone => {
  const v = (value ?? '').toLowerCase();
  if (['running', 'ready', 'active', 'bound', 'true', 'complete', 'completed', 'succeeded', 'available', '就绪', '已就绪', '运行中', '已完成'].includes(v)) return 'ok';
  if (['pending', 'containercreating', 'terminating', 'warning', 'suspended', 'progressing', 'notready', 'unknown'].includes(v)) return 'warn';
  if (['crashloopbackoff', 'failed', 'error', 'false', 'evicted', 'notready', '未就绪', '失败'].includes(v)) return 'bad';
  if (['succeeded', 'completed', 'normal', '已完成'].includes(v)) return 'info';
  return 'muted';
};

export function age(value?: string): string {
  if (!value) return '-';
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return '-';
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export function podStatus(pod: any): string {
  if (pod.metadata?.deletionTimestamp) return 'Terminating';
  const statuses: any[] = pod.status?.containerStatuses ?? [];
  for (const cs of statuses) {
    const waiting = cs.state?.waiting?.reason;
    if (waiting) return waiting;
    const terminated = cs.state?.terminated;
    if (terminated?.reason && terminated.reason !== 'Completed') return terminated.reason;
  }
  return pod.status?.phase ?? 'Unknown';
}

export function podReady(pod: any): string {
  const statuses: any[] = pod.status?.containerStatuses ?? [];
  const total = statuses.length || pod.spec?.containers?.length || 0;
  const ready = statuses.filter((c) => c.ready).length;
  return `${ready}/${total}`;
}

export function podRestarts(pod: any): number {
  const statuses: any[] = pod.status?.containerStatuses ?? [];
  return statuses.reduce((sum, c) => sum + (c.restartCount ?? 0), 0);
}

export function podImages(pod: any): string {
  return (pod.spec?.containers ?? []).map((c: any) => c.image).join(', ');
}

export function deploymentImage(obj: any): string {
  return (obj.spec?.template?.spec?.containers ?? []).map((c: any) => c.image).join(', ');
}

export function roles(node: any): string {
  const labels = node.metadata?.labels ?? {};
  const out = Object.keys(labels)
    .filter((k) => k.startsWith('node-role.kubernetes.io/'))
    .map((k) => k.replace('node-role.kubernetes.io/', '') || 'master');
  return out.length ? out.join(', ') : 'worker';
}

export function nodeReady(node: any): string {
  const cond = (node.status?.conditions ?? []).find((c: any) => c.type === 'Ready');
  return cond?.status === 'True' ? '就绪' : '未就绪';
}

export function nodeCpu(node: any): string {
  return node.status?.allocatable?.cpu ?? '-';
}

export function nodeMemory(node: any): string {
  const mem: string = node.status?.allocatable?.memory ?? '';
  if (!mem) return '-';
  const ki = Number(mem.replace(/[^0-9.]/g, ''));
  return Number.isFinite(ki) ? `${Math.round(ki / 1024 / 1024)} GiB` : mem;
}

export function nodeInternalIp(node: any): string {
  return (node.status?.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address ?? '-';
}

export function nodeHostname(node: any): string {
  return (node.status?.addresses ?? []).find((a: any) => a.type === 'Hostname')?.address ?? node.metadata?.name ?? '-';
}

export function nodeOs(node: any): string {
  return node.status?.nodeInfo?.osImage ?? '-';
}

export function nodeKernel(node: any): string {
  return node.status?.nodeInfo?.kernelVersion ?? '-';
}

export function nodeRuntime(node: any): string {
  return node.status?.nodeInfo?.containerRuntimeVersion ?? '-';
}

export function nodeArch(node: any): string {
  return node.status?.nodeInfo?.architecture ?? '-';
}

export function nodePodCapacity(node: any): string {
  return node.status?.allocatable?.pods ?? node.status?.capacity?.pods ?? '-';
}

export function nodeTaints(node: any): Array<{ key: string; value?: string; effect?: string }> {
  return node.spec?.taints ?? [];
}

export function servicePorts(svc: any): string {
  return (svc.spec?.ports ?? [])
    .map((p: any) => `${p.port}${p.protocol && p.protocol !== 'TCP' ? '/' + p.protocol : ''}`)
    .join(', ');
}

export function ingressHosts(ing: any): string {
  const hosts = (ing.spec?.rules ?? []).map((r: any) => r.host).filter(Boolean);
  return hosts.length ? hosts.join(', ') : '*';
}

export function ingressAddress(ing: any): string {
  const entries = ing.status?.loadBalancer?.ingress ?? [];
  return entries.map((e: any) => e.ip ?? e.hostname).filter(Boolean).join(', ') || '-';
}

export function pvClaim(pv: any): string {
  const ref = pv.spec?.claimRef;
  return ref ? `${ref.namespace}/${ref.name}` : '-';
}

export function keysOf(obj: any): number {
  return Object.keys(obj.data ?? obj.binaryData ?? {}).length;
}

export function parseCpu(value?: string): number {
  if (!value) return 0;
  const v = String(value).trim();
  if (v.endsWith('n')) return Number(v.slice(0, -1)) / 1e9;
  if (v.endsWith('u')) return Number(v.slice(0, -1)) / 1e6;
  if (v.endsWith('m')) return Number(v.slice(0, -1)) / 1000;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function parseMemory(value?: string): number {
  if (!value) return 0;
  const match = /^([0-9.]+)\s*([A-Za-z]*)$/.exec(String(value).trim());
  if (!match) return 0;
  const amount = Number(match[1]);
  const factors: Record<string, number> = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, K: 1e3, M: 1e6, G: 1e9, T: 1e12 };
  return amount * (factors[match[2]] ?? 1);
}

export function formatCpuValue(cores: number): string {
  if (cores >= 1) return `${cores.toFixed(2)} 核`;
  return `${Math.max(0, Math.round(cores * 1000))}m`;
}

export function formatMemoryValue(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MiB`;
  return `${Math.round(bytes / 1024)} KiB`;
}

export function podMetricUsage(metrics: { pods?: any[] } | null | undefined, pod: any): { cpu: number; memory: number } | undefined {
  if (!metrics?.pods?.length) return undefined;
  const pm = metrics.pods.find((m) => m.metadata?.namespace === pod.metadata?.namespace && m.metadata?.name === pod.metadata?.name);
  if (!pm) return undefined;
  let cpu = 0;
  let memory = 0;
  for (const c of pm.containers ?? []) {
    cpu += parseCpu(c.usage?.cpu);
    memory += parseMemory(c.usage?.memory);
  }
  return { cpu, memory };
}

export interface Column {
  label: string;
  render: (obj: any) => ReactNode;
  sort?: (obj: any) => string | number;
  width?: string;
}

export function columnsFor(key: string, showNamespace: boolean, metrics?: { available?: boolean; pods?: any[] } | null): Column[] {
  const name: Column = {
    label: '名称',
    width: '22%',
    render: (o) => <span className="name-cell" title={o.metadata?.name}>{o.metadata?.name}</span>,
    sort: (o) => o.metadata?.name ?? '',
  };
  const ns: Column = {
    label: '命名空间',
    width: '12%',
    render: (o) => <span className="muted">{o.metadata?.namespace ?? '-'}</span>,
    sort: (o) => o.metadata?.namespace ?? '',
  };
  const ageCol: Column = {
    label: '存活时间',
    width: '8%',
    render: (o) => <span className="muted">{age(o.metadata?.creationTimestamp)}</span>,
    sort: (o) => new Date(o.metadata?.creationTimestamp ?? 0).getTime(),
  };
  const withNs = (cols: Column[]) => (showNamespace ? [name, ns, ...cols.slice(1)] : cols);

  switch (key) {
    case 'pods':
      return withNs([
        name,
        { label: '就绪', width: '7%', render: (o) => podReady(o), sort: (o) => podReady(o) },
        {
          label: '状态',
          width: '13%',
          render: (o) => {
            const text = podStatus(o);
            return <span className={`pill ${toneOf(text)}`}>{text}</span>;
          },
          sort: (o) => podStatus(o),
        },
        { label: '重启次数', width: '8%', render: (o) => (podRestarts(o) ? <span className="warn-text">{podRestarts(o)}</span> : '0'), sort: (o) => podRestarts(o) },
        ...(metrics?.available
          ? [
              {
                label: 'CPU',
                width: '7%',
                render: (o: any) => {
                  const usage = podMetricUsage(metrics, o);
                  return usage ? <span className="mono-sm">{formatCpuValue(usage.cpu)}</span> : <span className="muted">-</span>;
                },
                sort: (o: any) => podMetricUsage(metrics, o)?.cpu ?? -1,
              },
              {
                label: '内存',
                width: '8%',
                render: (o: any) => {
                  const usage = podMetricUsage(metrics, o);
                  return usage ? <span className="mono-sm">{formatMemoryValue(usage.memory)}</span> : <span className="muted">-</span>;
                },
                sort: (o: any) => podMetricUsage(metrics, o)?.memory ?? -1,
              },
            ]
          : []),
        { label: '节点', width: '12%', render: (o) => <span className="muted">{o.spec?.nodeName ?? '-'}</span> },
        { label: 'IP', width: '11%', render: (o) => <span className="muted">{o.status?.podIP ?? '-'}</span> },
        ageCol,
      ]);
    case 'deployments':
      return withNs([
        name,
        {
          label: '就绪',
          width: '8%',
          render: (o) => {
            const desired = o.spec?.replicas ?? 0;
            const ready = o.status?.readyReplicas ?? 0;
            return <span className={ready >= desired ? 'ok-text' : 'warn-text'}>{ready}/{desired}</span>;
          },
          sort: (o) => (o.status?.readyReplicas ?? 0) - (o.spec?.replicas ?? 0),
        },
        { label: '已更新', width: '9%', render: (o) => o.status?.updatedReplicas ?? 0 },
        { label: '可用', width: '8%', render: (o) => o.status?.availableReplicas ?? 0 },
        { label: '镜像', width: '24%', render: (o) => <span className="muted mono-sm" title={deploymentImage(o)}>{deploymentImage(o)}</span> },
        ageCol,
      ]);
    case 'statefulsets':
      return withNs([
        name,
        { label: '就绪', width: '10%', render: (o) => `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 0}` },
        { label: '镜像', width: '28%', render: (o) => <span className="muted mono-sm">{deploymentImage(o)}</span> },
        ageCol,
      ]);
    case 'daemonsets':
      return withNs([
        name,
        { label: '期望副本', width: '9%', render: (o) => o.status?.desiredNumberScheduled ?? 0 },
        { label: '就绪', width: '9%', render: (o) => `${o.status?.numberReady ?? 0}/${o.status?.desiredNumberScheduled ?? 0}` },
        { label: '镜像', width: '28%', render: (o) => <span className="muted mono-sm">{deploymentImage(o)}</span> },
        ageCol,
      ]);
    case 'replicasets':
      return withNs([
        name,
        { label: '期望副本', width: '9%', render: (o) => o.spec?.replicas ?? 0 },
        { label: '就绪', width: '9%', render: (o) => o.status?.readyReplicas ?? 0 },
        ageCol,
      ]);
    case 'jobs':
      return withNs([
        name,
        { label: '完成数', width: '12%', render: (o) => `${o.status?.succeeded ?? 0}/${o.spec?.completions ?? 1}` },
        {
          label: 'Status',
          width: '14%',
          render: (o) => {
            const failed = (o.status?.conditions ?? []).some((c: any) => c.type === 'Failed');
            const complete = (o.status?.conditions ?? []).some((c: any) => c.type === 'Complete');
            const text = failed ? '失败' : complete ? '已完成' : '运行中';
            return <span className={`pill ${failed ? 'bad' : complete ? 'info' : 'warn'}`}>{text}</span>;
          },
        },
        ageCol,
      ]);
    case 'cronjobs':
      return withNs([
        name,
        { label: '调度规则', width: '16%', render: (o) => <span className="mono-sm">{o.spec?.schedule}</span> },
        { label: '暂停', width: '9%', render: (o) => (o.spec?.suspend ? <span className="pill warn">是</span> : '否') },
        { label: '上次调度', width: '14%', render: (o) => <span className="muted">{age(o.status?.lastScheduleTime)}</span> },
        ageCol,
      ]);
    case 'services':
      return withNs([
        name,
        { label: '类型', width: '11%', render: (o) => o.spec?.type ?? 'ClusterIP' },
        { label: 'Cluster IP', width: '14%', render: (o) => <span className="mono-sm">{o.spec?.clusterIP ?? '-'}</span>, sort: (o) => o.spec?.clusterIP ?? '' },
        { label: '端口', width: '14%', render: (o) => <span className="mono-sm">{servicePorts(o)}</span> },
        ageCol,
      ]);
    case 'ingresses':
      return withNs([
        name,
        { label: '类', width: '10%', render: (o) => o.spec?.ingressClassName ?? '-' },
        { label: '主机', width: '26%', render: (o) => ingressHosts(o) },
        { label: '地址', width: '14%', render: (o) => <span className="muted">{ingressAddress(o)}</span> },
        ageCol,
      ]);
    case 'configmaps':
      return withNs([name, { label: '数据', width: '10%', render: (o) => `${keysOf(o)} 个键` }, ageCol]);
    case 'secrets':
      return withNs([name, { label: '类型', width: '16%', render: (o) => o.type ?? 'Opaque' }, { label: '数据', width: '10%', render: (o) => `${keysOf(o)} 个键` }, ageCol]);
    case 'persistentvolumeclaims':
      return withNs([
        name,
        {
          label: '状态',
          width: '10%',
          render: (o) => <span className={`pill ${toneOf(o.status?.phase)}`}>{o.status?.phase ?? 'Pending'}</span>,
        },
        { label: '容量', width: '10%', render: (o) => o.status?.capacity?.storage ?? o.spec?.resources?.requests?.storage ?? '-' },
        { label: '存储类', width: '12%', render: (o) => o.spec?.storageClassName ?? '-' },
        ageCol,
      ]);
    case 'persistentvolumes':
      return [
        name,
        { label: '容量', width: '10%', render: (o) => o.spec?.capacity?.storage ?? '-' },
        { label: '状态', width: '10%', render: (o) => <span className={`pill ${toneOf(o.status?.phase)}`}>{o.status?.phase ?? '-'}</span> },
        { label: '存储类', width: '12%', render: (o) => o.spec?.storageClassName ?? '-' },
        { label: '绑定声明', width: '16%', render: (o) => <span className="muted">{pvClaim(o)}</span> },
        ageCol,
      ];
    case 'storageclasses':
      return [
        name,
        { label: '供应者', width: '24%', render: (o) => <span className="mono-sm">{o.provisioner ?? '-'}</span> },
        { label: '回收策略', width: '10%', render: (o) => o.reclaimPolicy ?? '-' },
        { label: '绑定模式', width: '18%', render: (o) => o.volumeBindingMode ?? '-' },
        ageCol,
      ];
    case 'nodes':
      return [
        name,
        {
          label: '状态',
          width: '10%',
          render: (o) => {
            const text = nodeReady(o);
            return <span className={`pill ${text === '就绪' ? 'ok' : 'bad'}`}>{text}</span>;
          },
        },
        { label: '角色', width: '14%', render: (o) => <span className="muted">{roles(o)}</span> },
        { label: '内网IP', width: '12%', render: (o) => <span className="mono-sm">{nodeInternalIp(o)}</span> },
        { label: '版本', width: '10%', render: (o) => <span className="mono-sm">{o.status?.nodeInfo?.kubeletVersion ?? '-'}</span> },
        { label: '操作系统', width: '14%', render: (o) => <span className="muted" title={nodeOs(o)}>{nodeOs(o)}</span> },
        { label: 'CPU', width: '8%', render: (o) => nodeCpu(o) },
        { label: '内存', width: '10%', render: (o) => nodeMemory(o) },
        ageCol,
      ];
    case 'namespaces':
      return [
        name,
        { label: '状态', width: '10%', render: (o) => <span className={`pill ${toneOf(o.status?.phase)}`}>{o.status?.phase ?? '-'}</span> },
        ageCol,
      ];
    case 'events':
      return withNs([
        {
          label: '类型',
          width: '9%',
          render: (o) => <span className={`pill ${o.type === 'Warning' ? 'warn' : 'info'}`}>{o.type ?? 'Normal'}</span>,
        },
        { label: '原因', width: '14%', render: (o) => o.reason ?? '-' },
        { label: '对象', width: '18%', render: (o) => <span className="mono-sm">{o.involvedObject?.kind}/{o.involvedObject?.name}</span> },
        { label: '消息', width: '34%', render: (o) => <span className="muted">{o.message}</span> },
        { label: '次数', width: '7%', render: (o) => o.count ?? 1 },
        { label: '最近发生', width: '9%', render: (o) => age(o.lastTimestamp ?? o.metadata?.creationTimestamp) },
      ]);
    default:
      return withNs([name, ageCol]);
  }
}
