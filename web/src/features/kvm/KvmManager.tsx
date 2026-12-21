import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api, type KvmConvertJob, type KvmVm, type KvmVmDetail, type SshHost } from '../../api';
import { copyText } from '../../clipboard';
import { Icon } from '../../icons';
import { PageHeader } from '../../components/PageHeader';
import { usageTone } from '../../usage';

const VncPanel = lazy(() => import('../terminal/VncPanel').then((module) => ({ default: module.VncPanel })));

interface Props {
  hosts: SshHost[];
  onAddHost: () => void;
  onToast: (kind: 'ok' | 'err', text: string) => void;
}

interface DomainDisk {
  target: string;
  source: string;
  device: string;
  format: string;
  readonly: boolean;
}

interface DomainNic {
  mac: string;
  source: string;
}

interface DomainInfo {
  arch: string;
  osType: string;
  displayName: string;
  osDescription: string;
  vcpusCurrent: number;
  vcpusMax: number;
  memoryKb: number;
  maxMemoryKb: number;
  disks: DomainDisk[];
  nics: DomainNic[];
  vncPort: string;
}

const HOST_KEY = 'k8s-console-kvm-host';

function decodeTitle(raw: string): { displayName: string; osDescription: string } {
  const text = raw.trim();
  if (!text) return { displayName: '', osDescription: '' };
  try {
    const bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes);
    const parts = decoded.split('/$/');
    if (parts.length > 1) {
      return { displayName: parts[0].trim(), osDescription: parts.slice(1).join('/$/').trim() };
    }
  } catch {
    /* 普通主机的 title 不是 base64 */
  }
  return { displayName: text, osDescription: '' };
}

function formatMemory(kb: number): string {
  if (!kb) return '—';
  const gb = kb / 1024 / 1024;
  return gb >= 1 ? `${gb.toFixed(gb % 1 === 0 ? 0 : 1)} GiB` : `${Math.round(kb / 1024)} MiB`;
}

function suggestedTargetPath(source: string, format: string): string {
  const slash = source.lastIndexOf('/');
  const dir = slash >= 0 ? source.slice(0, slash + 1) : '';
  const base = source.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${dir}${stem}.converted.${format}`;
}

function stateLabel(state: string): string {
  const labels: Record<string, string> = {
    running: '运行中',
    'shut off': '已关机',
    paused: '已暂停',
    crashed: '崩溃',
    pmsuspended: '休眠',
    'in shutdown': '关机中',
    idle: '空闲',
    blocked: '阻塞',
  };
  return labels[state] ?? state;
}

function stateClass(state: string): string {
  if (state === 'running') return 'ok';
  if (state === 'shut off') return 'muted';
  if (state === 'paused' || state === 'pmsuspended') return 'warn';
  if (state === 'crashed' || state === 'blocked') return 'bad';
  return 'info';
}

function parseDomainXml(xml: string): DomainInfo {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const domain = doc.documentElement;
    const os = domain.querySelector('os');
    const osTypeNode = os?.querySelector('type');
    const arch = osTypeNode?.getAttribute('arch') ?? '';
    const osType = osTypeNode?.textContent ?? '';
    const disks: DomainDisk[] = [];
    for (const disk of Array.from(domain.querySelectorAll('disk'))) {
      const target = disk.querySelector('target')?.getAttribute('dev') ?? '';
      const source = disk.querySelector('source')?.getAttribute('file') ?? disk.querySelector('source')?.getAttribute('dev') ?? '';
      disks.push({
        target,
        source,
        device: disk.getAttribute('device') ?? 'disk',
        format: disk.querySelector('driver')?.getAttribute('type') ?? '',
        readonly: Boolean(disk.querySelector('readonly')),
      });
    }
    const nics: DomainNic[] = [];
    for (const nic of Array.from(domain.querySelectorAll('interface'))) {
      const mac = nic.querySelector('mac')?.getAttribute('address') ?? '';
      const sourceNode = nic.querySelector('source');
      const source = sourceNode?.getAttribute('bridge') ?? sourceNode?.getAttribute('network') ?? '';
      nics.push({ mac, source });
    }
    const graphics = Array.from(domain.querySelectorAll('graphics')).find((item) => item.getAttribute('type') === 'vnc');
    const vcpuNode = domain.querySelector('vcpu');
    const vcpusMax = Number(vcpuNode?.textContent?.trim()) || 0;
    const vcpusCurrent = Number(vcpuNode?.getAttribute('current') ?? vcpusMax) || vcpusMax;
    const memoryKb = (tag: string): number => {
      const node = domain.querySelector(tag);
      const value = Number(node?.textContent?.trim()) || 0;
      const unit = node?.getAttribute('unit') ?? 'KiB';
      switch (unit.toLowerCase()) {
        case 'bytes': return Math.round(value / 1024);
        case 'mb': return value * 1000;
        case 'mib': return value * 1024;
        case 'gb': return value * 1000 * 1000;
        case 'gib': return value * 1024 * 1024;
        default: return value;
      }
    };
    const title = decodeTitle(domain.querySelector('title')?.textContent ?? '');
    return {
      arch,
      osType,
      displayName: title.displayName,
      osDescription: title.osDescription,
      vcpusCurrent,
      vcpusMax,
      memoryKb: memoryKb('currentMemory') || memoryKb('memory'),
      maxMemoryKb: memoryKb('maxMemory') || memoryKb('memory'),
      disks,
      nics,
      vncPort: graphics?.getAttribute('port') ?? '',
    };
  } catch {
    return { arch: '', osType: '', displayName: '', osDescription: '', vcpusCurrent: 0, vcpusMax: 0, memoryKb: 0, maxMemoryKb: 0, disks: [], nics: [], vncPort: '' };
  }
}

function clampMenuPosition(x: number, y: number, width = 240, height = 420) {
  const margin = 8;
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
  };
}

export function KvmManager({ hosts, onAddHost, onToast }: Props) {
  const [hostId, setHostId] = useState(() => localStorage.getItem(HOST_KEY) ?? '');
  const [vms, setVms] = useState<KvmVm[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('all');
  const [busyVm, setBusyVm] = useState('');
  const [selectedName, setSelectedName] = useState('');
  const [detail, setDetail] = useState<KvmVmDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailTab, setDetailTab] = useState<'overview' | 'xml' | 'snapshots'>('overview');
  const [consoleVm, setConsoleVm] = useState<KvmVm | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editVcpus, setEditVcpus] = useState('');
  const [editMemoryGib, setEditMemoryGib] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  const [snapshotName, setSnapshotName] = useState('');
  const [snapshotDescription, setSnapshotDescription] = useState('');
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [snapshotError, setSnapshotError] = useState('');
  const [vmMenu, setVmMenu] = useState<{ x: number; y: number; vm: KvmVm } | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertSourceType, setConvertSourceType] = useState<'vm' | 'local'>('local');
  const [convertVmDisk, setConvertVmDisk] = useState<DomainDisk | null>(null);
  const [convertSourcePath, setConvertSourcePath] = useState('');
  const [convertFormat, setConvertFormat] = useState('qcow2');
  const [convertTarget, setConvertTarget] = useState('');
  const [convertJob, setConvertJob] = useState<KvmConvertJob | null>(null);
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertError, setConvertError] = useState('');
  const detailRequest = useRef(0);

  useEffect(() => {
    if (hosts.length === 0) {
      setHostId('');
      return;
    }
    const exists = hosts.some((host) => host.id === hostId);
    if (!exists) {
      const saved = localStorage.getItem(HOST_KEY);
      const next = hosts.find((host) => host.id === saved)?.id ?? hosts[0].id;
      setHostId(next);
    }
  }, [hosts, hostId]);

  useEffect(() => {
    if (!hostId) return;
    localStorage.setItem(HOST_KEY, hostId);
    const host = hosts.find((item) => item.id === hostId);
    if (host && !host.hasSavedSecret && host.auth === 'password') {
      setVms([]);
      setSelectedName('');
      setError(`主机「${host.name}」还没有保存 SSH 密码。请先在「连接」模块编辑该主机并保存密码。`);
      return;
    }
    void load(hostId);
    // load 在 hostId / 主机列表变化时重新读取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, hosts.length]);

  const effectiveHostId = hostId && hosts.some((item) => item.id === hostId) ? hostId : '';

  const load = async (targetHostId = effectiveHostId) => {
    if (!targetHostId) return;
    setLoading(true);
    setError('');
    try {
      const result = await api.kvmVms(targetHostId);
      setVms(result.vms);
      setSelectedName((prev) => (prev && result.vms.some((vm) => vm.name === prev) ? prev : result.vms[0]?.name ?? ''));
    } catch (err: any) {
      setVms([]);
      setSelectedName('');
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vms.filter((vm) => {
      if (stateFilter !== 'all' && vm.state !== stateFilter) return false;
      if (!q) return true;
      return [vm.displayName, vm.name, vm.uuid, vm.state, stateLabel(vm.state)].join(' ').toLowerCase().includes(q);
    });
  }, [vms, query, stateFilter]);

  const selectedVm = vms.find((vm) => vm.name === selectedName) ?? null;

  const stats = useMemo(() => {
    const running = vms.filter((vm) => vm.state === 'running').length;
    const paused = vms.filter((vm) => vm.state === 'paused' || vm.state === 'pmsuspended').length;
    const vcpus = vms.reduce((sum, vm) => sum + vm.vcpus, 0);
    const memory = vms.reduce((sum, vm) => sum + vm.maxMemoryKb, 0);
    return { total: vms.length, running, paused, stopped: Math.max(0, vms.length - running - paused), vcpus, memory };
  }, [vms]);

  const openDetail = async (name: string, targetHostId = effectiveHostId) => {
    if (!targetHostId || !name) {
      setDetail(null);
      return;
    }
    const requestId = ++detailRequest.current;
    setDetailLoading(true);
    setDetailError('');
    try {
      const result = await api.kvmVm(targetHostId, name);
      if (requestId === detailRequest.current) setDetail(result);
    } catch (err: any) {
      if (requestId === detailRequest.current) {
        setDetail(null);
        setDetailError(err?.message ?? String(err));
      }
    } finally {
      if (requestId === detailRequest.current) setDetailLoading(false);
    }
  };

  useEffect(() => {
    setDetail(null);
    setDetailError('');
    setDetailTab('overview');
    setConsoleVm(null);
    setEditOpen(false);
    setConvertOpen(false);
    setConvertVmDisk(null);
    setConvertSourcePath('');
    setConvertJob(null);
    setConvertError('');
    setSnapshotName('');
    setSnapshotDescription('');
    setSnapshotError('');
    setSnapshotBusy(false);
    if (effectiveHostId && selectedName) void openDetail(selectedName, effectiveHostId);
    // openDetail 只在选择变化时触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveHostId, selectedName]);

  useEffect(() => {
    if (!vmMenu) return;
    const dismiss = () => setVmMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [vmMenu]);

  const domainInfo = useMemo(() => parseDomainXml(detail?.xml ?? ''), [detail?.xml]);

  const doAction = async (vm: KvmVm, action: string) => {
    const actionNames: Record<string, string> = {
      start: '启动',
      shutdown: '关机',
      reboot: '重启',
      reset: '强制重启',
      suspend: '暂停',
      resume: '恢复',
      destroy: '强制关机',
    };
    if ((action === 'destroy' || action === 'reset') && !window.confirm(`确认对虚拟机「${vm.name}」执行${actionNames[action]}？`)) return;
    setBusyVm(vm.name);
    try {
      const result = await api.kvmAction({ hostId: effectiveHostId, name: vm.name, action });
      onToast('ok', result.message || `${actionNames[action] ?? action}成功`);
      await load(effectiveHostId);
      if (selectedName === vm.name) await openDetail(vm.name);
    } catch (err: any) {
      onToast('err', err?.message ?? String(err));
    } finally {
      setBusyVm('');
    }
  };

  const toggleAutostart = async (vm: KvmVm) => {
    setBusyVm(vm.name);
    try {
      const result = await api.kvmAutostart({ hostId: effectiveHostId, name: vm.name, autostart: !vm.autostart });
      onToast('ok', result.message);
      await load(effectiveHostId);
    } catch (err: any) {
      onToast('err', err?.message ?? String(err));
    } finally {
      setBusyVm('');
    }
  };

  const runSnapshotAction = async (action: 'create' | 'revert' | 'delete', snapshot = '') => {
    if (!selectedVm) return;
    const target = action === 'create' ? snapshotName.trim() : snapshot;
    if (!target) {
      setSnapshotError('请输入快照名称。');
      return;
    }
    if (action === 'revert' && !window.confirm(`确认把虚拟机「${selectedVm.name}」恢复到快照「${target}」？\n当前未保存的磁盘状态可能丢失。`)) return;
    if (action === 'delete' && !window.confirm(`确认删除虚拟机「${selectedVm.name}」的快照「${target}」？`)) return;
    setSnapshotBusy(true);
    setSnapshotError('');
    try {
      const result = await api.kvmSnapshot({
        hostId: effectiveHostId,
        name: selectedVm.name,
        action,
        snapshot: target,
        description: action === 'create' ? snapshotDescription.trim() : undefined,
      });
      onToast('ok', result.message);
      if (action === 'create') {
        setSnapshotName('');
        setSnapshotDescription('');
      }
      await load(effectiveHostId);
      await openDetail(selectedVm.name, effectiveHostId);
    } catch (err: any) {
      const message = err?.message ?? String(err);
      setSnapshotError(message);
      onToast('err', message);
    } finally {
      setSnapshotBusy(false);
    }
  };

  const openEdit = async (targetVm: KvmVm | null = selectedVm) => {
    if (!targetVm) return;
    let targetDetail = targetVm.name === selectedVm?.name ? detail : null;
    if (!targetDetail) {
      try {
        targetDetail = await api.kvmVm(effectiveHostId, targetVm.name);
        setDetail(targetDetail);
        setSelectedName(targetVm.name);
      } catch (err: any) {
        onToast('err', err?.message ?? String(err));
        return;
      }
    }
    const info = parseDomainXml(targetDetail.xml ?? '');
    const currentVcpus = info.vcpusCurrent || targetVm.vcpus;
    const currentMemoryKb = info.memoryKb || targetVm.usedMemoryKb || targetVm.maxMemoryKb;
    setEditVcpus(String(currentVcpus));
    setEditMemoryGib(currentMemoryKb ? String(Number((currentMemoryKb / 1024 / 1024).toFixed(2))) : '');
    setEditError('');
    setEditOpen(true);
  };

  const openConsoleFor = async (vm: KvmVm) => {
    setSelectedName(vm.name);
    await openDetail(vm.name, effectiveHostId);
    setConsoleVm(vm);
  };

  const saveEdit = async () => {
    if (!selectedVm) return;
    const vcpus = Number(editVcpus);
    const memoryGib = Number(editMemoryGib);
    if (!Number.isInteger(vcpus) || vcpus < 1) {
      setEditError('vCPU 数量必须是正整数。');
      return;
    }
    if (!Number.isFinite(memoryGib) || memoryGib <= 0) {
      setEditError('请输入有效的内存大小。');
      return;
    }
    setEditBusy(true);
    setEditError('');
    try {
      const result = await api.kvmUpdateConfig({
        hostId: effectiveHostId,
        name: selectedVm.name,
        vcpus,
        memoryKb: Math.round(memoryGib * 1024 * 1024),
      });
      onToast('ok', result.message);
      setEditOpen(false);
      await load(effectiveHostId);
      await openDetail(selectedVm.name);
    } catch (err: any) {
      setEditError(err?.message ?? String(err));
    } finally {
      setEditBusy(false);
    }
  };

  useEffect(() => {
    if (!convertJob || (convertJob.status !== 'queued' && convertJob.status !== 'running')) return;
    let active = true;
    const poll = async () => {
      try {
        const job = await api.kvmConvertJob(convertJob.id);
        if (!active) return;
        setConvertJob(job);
        if (job.status === 'completed') onToast('ok', job.message || '磁盘格式转换完成');
        if (job.status === 'failed') onToast('err', job.error || '磁盘格式转换失败');
      } catch (err: any) {
        if (active) setConvertError(err?.message ?? String(err));
      }
    };
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [convertJob?.id, convertJob?.status]);

  const chooseConvertVmDisk = (disk: DomainDisk) => {
    const nextFormat = disk.format === 'qcow2' ? 'raw' : 'qcow2';
    setConvertVmDisk(disk);
    setConvertSourcePath(disk.source);
    setConvertFormat(nextFormat);
    setConvertTarget(suggestedTargetPath(disk.source, nextFormat));
  };

  const selectConvertSourceType = (type: 'vm' | 'local') => {
    if (type === 'vm') {
      if (!selectedVm || selectedVm.state !== 'shut off') {
        onToast('err', '请先关闭虚拟机，再转换虚拟机磁盘。');
        return;
      }
      const disk = domainInfo.disks.find((item) => item.source && item.device !== 'cdrom' && !item.readonly);
      if (!disk) {
        onToast('err', '当前虚拟机没有可转换的磁盘。');
        return;
      }
      setConvertSourceType('vm');
      chooseConvertVmDisk(disk);
      return;
    }
    setConvertSourceType('local');
    setConvertVmDisk(null);
    setConvertSourcePath('');
    setConvertFormat('qcow2');
    setConvertTarget('');
  };

  const openConvertDialog = () => {
    const disk = selectedVm?.state === 'shut off'
      ? domainInfo.disks.find((item) => item.source && item.device !== 'cdrom' && !item.readonly)
      : undefined;
    if (disk && selectedVm) {
      setConvertSourceType('vm');
      chooseConvertVmDisk(disk);
    } else {
      setConvertSourceType('local');
      setConvertVmDisk(null);
      setConvertSourcePath('');
      setConvertFormat('qcow2');
      setConvertTarget('');
    }
    setConvertJob(null);
    setConvertError('');
    setConvertOpen(true);
  };

  const startConvert = async () => {
    const source = convertSourceType === 'vm' ? convertVmDisk?.source ?? '' : convertSourcePath.trim();
    if (!source) {
      setConvertError(convertSourceType === 'vm' ? '请选择虚拟机磁盘。' : '请输入 KVM 主机上的本地磁盘路径。');
      return;
    }
    if (convertSourceType === 'vm' && !selectedVm) {
      setConvertError('请选择虚拟机。');
      return;
    }
    setConvertBusy(true);
    setConvertError('');
    try {
      const job = await api.kvmConvertDisk({
        hostId: effectiveHostId,
        name: convertSourceType === 'vm' ? selectedVm?.name : undefined,
        disk: source,
        targetFormat: convertFormat,
        targetPath: convertTarget.trim() || suggestedTargetPath(source, convertFormat),
      });
      setConvertJob(job);
      onToast('ok', '已创建磁盘转换任务');
    } catch (err: any) {
      setConvertError(err?.message ?? String(err));
    } finally {
      setConvertBusy(false);
    }
  };

  const cancelConvert = async () => {
    if (!convertJob) return;
    setConvertBusy(true);
    setConvertError('');
    try {
      const job = await api.kvmCancelConvertJob(convertJob.id);
      setConvertJob(job);
      onToast('ok', '已取消磁盘格式转换');
    } catch (err: any) {
      setConvertError(err?.message ?? String(err));
    } finally {
      setConvertBusy(false);
    }
  };

  const renderActions = (vm: KvmVm) => {
    const isBusy = busyVm === vm.name;
    const isRunning = vm.state === 'running';
    const isOff = vm.state === 'shut off';
    const isPaused = vm.state === 'paused' || vm.state === 'pmsuspended';
    return (
      <div className="kvm-actions">
        {isOff && <button className="btn tiny primary" disabled={isBusy} onClick={() => void doAction(vm, 'start')}>启动</button>}
        {isRunning && <button className="btn tiny" disabled={isBusy} onClick={() => void doAction(vm, 'shutdown')}>关机</button>}
        {isRunning && <button className="btn tiny" disabled={isBusy} onClick={() => void doAction(vm, 'reboot')}>重启</button>}
        {isRunning && <button className="btn tiny danger" disabled={isBusy} onClick={() => void doAction(vm, 'destroy')}>强制关机</button>}
        {isPaused && <button className="btn tiny primary" disabled={isBusy} onClick={() => void doAction(vm, 'resume')}>恢复</button>}
        {isRunning && <button className="btn tiny" disabled={isBusy} onClick={() => void doAction(vm, 'suspend')}>暂停</button>}
      </div>
    );
  };

  const hasHosts = hosts.length > 0;
  const selectedHost = hosts.find((host) => host.id === effectiveHostId);
  const convertRunning = convertJob?.status === 'queued' || convertJob?.status === 'running';

  return (
    <div className="kvm-wrap">
      <PageHeader
        eyebrow="VIRTUALIZATION / KVM"
        title="虚拟化资源"
        description={
          <span className="kvm-subtitle">
            {selectedHost ? `${selectedHost.username}@${selectedHost.host}:${selectedHost.port} · qemu:///system` : '选择一个已保存的 SSH 主机'}
          </span>
        }
        actions={
        <div className="kvm-head-actions">
          <select
            className="field kvm-host-select"
            value={effectiveHostId}
            onChange={(event) => setHostId(event.target.value)}
            disabled={!hasHosts}
            title="KVM 主机"
          >
            {!hasHosts && <option value="">暂无 SSH 主机</option>}
            {hosts.map((host) => (
              <option key={host.id} value={host.id}>{host.name} · {host.username}@{host.host}</option>
            ))}
          </select>
          <button className="btn" onClick={() => void load()} disabled={!effectiveHostId || loading}>
            <Icon name="refresh" size={14} /> {loading ? '加载中…' : '刷新'}
          </button>
          <button className="btn" onClick={openConvertDialog} disabled={!effectiveHostId}>
            <Icon name="backup" size={14} /> 磁盘转换
          </button>
          <button className="btn primary" onClick={onAddHost}>
            <Icon name="plus" size={14} /> 添加 SSH 主机
          </button>
        </div>
        }
      />

      {!hasHosts ? (
        <div className="kvm-empty">
          <Icon name="cluster" size={28} />
          <h2>还没有可用的 KVM 主机</h2>
          <p className="muted">先在「连接」模块添加一台能 SSH 登录且安装了 libvirt 的 Linux 主机，并保存登录凭据。</p>
          <button className="btn primary" onClick={onAddHost}><Icon name="plus" size={14} /> 添加 SSH 主机</button>
        </div>
      ) : (
        <>
          <div className="kvm-stats">
            <div className="kvm-stat"><span>虚拟机总数</span><b>{stats.total}</b></div>
            <div className="kvm-stat"><span>运行中</span><b className="ok-text">{stats.running}</b></div>
            <div className="kvm-stat"><span>已暂停</span><b className="warn-text">{stats.paused}</b></div>
            <div className="kvm-stat"><span>已关机</span><b>{stats.stopped}</b></div>
            <div className="kvm-stat"><span>vCPU 总数</span><b>{stats.vcpus}</b></div>
            <div className="kvm-stat"><span>内存上限</span><b>{formatMemory(stats.memory)}</b></div>
          </div>

          <div className="kvm-workspace">
            <aside className="kvm-tree-panel">
              <div className="kvm-tree-head">
                <div>
                  <div className="eyebrow">RESOURCE TREE</div>
                  <b>{selectedHost?.name || 'KVM 主机'}</b>
                </div>
                <span className="pill">{vms.length}</span>
              </div>
              <div className="search-box kvm-tree-search">
                <Icon name="search" size={14} />
                <input
                  className="search"
                  placeholder="搜索虚拟机名称 / UUID"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <select className="field kvm-state-select" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
                <option value="all">全部状态</option>
                <option value="running">运行中</option>
                <option value="shut off">已关机</option>
                <option value="paused">已暂停</option>
                <option value="crashed">崩溃</option>
              </select>
              <div className="kvm-tree-scroll">
                <div className="kvm-tree-group">
                  <span className="kvm-tree-caret">▾</span>
                  <span>虚拟机</span>
                  <span className="muted">{filtered.length} / {vms.length}</span>
                </div>
                {filtered.map((vm) => (
                  <button
                    key={vm.uuid || vm.name}
                      className={`kvm-tree-item ${selectedName === vm.name ? 'active' : ''}`}
                      onClick={() => setSelectedName(vm.name)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setVmMenu({ ...clampMenuPosition(event.clientX, event.clientY), vm });
                      }}
                      title={vm.displayName ? `${vm.displayName}\n${vm.name}` : vm.name}
                  >
                    <span className={`kvm-sphere ${stateClass(vm.state)}`} />
                    <span className="kvm-tree-text">
                      <b>{vm.displayName || vm.name}</b>
                      <small>{stateLabel(vm.state)} · {vm.vcpus} vCPU · {formatMemory(vm.maxMemoryKb)}</small>
                    </span>
                  </button>
                ))}
                {!filtered.length && <div className="kvm-tree-empty">{vms.length ? '没有匹配的虚拟机' : '没有虚拟机'}</div>}
              </div>
            </aside>

            <section className="kvm-detail-panel">
              {error && <div className="banner error-text kvm-error">{error}</div>}
              {loading && vms.length === 0 && <div className="kvm-loading">正在读取 libvirt 虚拟机列表…</div>}
              {!error && !loading && vms.length === 0 && (
                <div className="kvm-empty slim">
                  <Icon name="overview" size={24} />
                  <h2>没有虚拟机</h2>
                  <p className="muted">该主机上没有可管理的 libvirt 虚拟机。</p>
                </div>
              )}
              {selectedVm && !error && (
                <>
                  <header className="kvm-detail-head">
                    <div>
                      <div className="eyebrow">{selectedVm.osType || 'QEMU/KVM'} · {selectedVm.uuid?.slice(0, 8) || 'VM'}</div>
                      <h2>
                        {selectedVm.displayName || selectedVm.name}
                        <span className={`pill ${stateClass(selectedVm.state)}`}>{stateLabel(selectedVm.state)}</span>
                      </h2>
                    </div>
                    <div className="kvm-detail-actions">
                      <button
                        className="btn tiny"
                        disabled={!detail || detailLoading}
                        title={!detail || detailLoading ? '等待虚拟机详情加载完成' : '修改 vCPU / 内存等配置'}
                        onClick={() => void openEdit()}
                      >
                        修改
                      </button>
                      <button
                        className="btn tiny primary"
                        disabled={selectedVm.state !== 'running'}
                        title={selectedVm.state === 'running' ? '打开 VNC 控制台' : '虚拟机未运行'}
                        onClick={() => void openConsoleFor(selectedVm)}
                      >
                        控制台
                      </button>
                      {renderActions(selectedVm)}
                      <button className="btn tiny" disabled={busyVm === selectedVm.name} onClick={() => void toggleAutostart(selectedVm)}>
                        {selectedVm.autostart ? '关闭自启' : '开启自启'}
                      </button>
                      <button className="btn tiny" disabled={detailLoading} onClick={() => void openDetail(selectedVm.name)}>
                        刷新详情
                      </button>
                    </div>
                  </header>

                  <nav className="kvm-tabs" role="tablist">
                    <button className={detailTab === 'overview' ? 'active' : ''} role="tab" onClick={() => setDetailTab('overview')}>概要</button>
                    <button className={detailTab === 'xml' ? 'active' : ''} role="tab" onClick={() => setDetailTab('xml')}>Domain XML</button>
                    <button className={detailTab === 'snapshots' ? 'active' : ''} role="tab" onClick={() => setDetailTab('snapshots')}>快照 {detail?.snapshots.length ?? 0}</button>
                  </nav>

                  <div className="kvm-detail-content">
                    {detailError && <div className="banner error-text kvm-error">{detailError}</div>}
                    {detailLoading && !detail && <div className="kvm-loading">正在读取虚拟机详情…</div>}
                    {detailTab === 'overview' && detail && (
                      <div className="kvm-overview">
                        <div className="kvm-overview-grid">
                          <div className="kvm-info-card">
                            <div className="kvm-card-title">基本信息</div>
                            <dl className="kvm-info-list">
                              <dt>虚拟机名称</dt><dd>{selectedVm.displayName || selectedVm.name}</dd>
                              {selectedVm.displayName && selectedVm.displayName !== selectedVm.name && (
                                <>
                                  <dt>Libvirt 名称</dt><dd className="mono-sm">{selectedVm.name}</dd>
                                </>
                              )}
                              <dt>UUID</dt><dd className="mono-sm">{selectedVm.uuid || '—'}</dd>
                              <dt>状态</dt><dd><span className={`pill ${stateClass(selectedVm.state)}`}>{stateLabel(selectedVm.state)}</span></dd>
                              <dt>OS Type</dt><dd>{selectedVm.osType || '—'}</dd>
                              <dt>架构</dt><dd>{domainInfo.arch || '—'}</dd>
                              <dt>系统版本</dt><dd>{domainInfo.osDescription || domainInfo.osType || selectedVm.osDescription || '—'}</dd>
                              <dt>vCPU</dt><dd>{selectedVm.vcpus}</dd>
                              <dt>内存</dt><dd>{formatMemory(selectedVm.usedMemoryKb)} / {formatMemory(selectedVm.maxMemoryKb)}</dd>
                              <dt>开机自启</dt><dd>{selectedVm.autostart ? '已开启' : '关闭'}</dd>
                              <dt>持久化</dt><dd>{selectedVm.persistent ? '是' : '否'}</dd>
                              <dt>VNC 端口</dt><dd className="mono-sm">{domainInfo.vncPort || '—'}</dd>
                            </dl>
                          </div>
                          <div className="kvm-metric-column">
                            <div className="kvm-metric-card">
                              <div className="kvm-metric-label">CPU</div>
                              <div className="kvm-metric-value">{selectedVm.vcpus}<small> vCPU</small></div>
                              <div className="kvm-metric-note">当前分配</div>
                            </div>
                            <div className="kvm-metric-card">
                              <div className="kvm-metric-label">内存</div>
                              <div className="kvm-metric-value">{formatMemory(selectedVm.maxMemoryKb)}</div>
                              <div className={`kvm-metric-track tone-${usageTone(selectedVm.maxMemoryKb ? Math.min(100, Math.round((selectedVm.usedMemoryKb / selectedVm.maxMemoryKb) * 100)) : 0)}`}>
                                <span style={{ width: `${selectedVm.maxMemoryKb ? Math.min(100, Math.round((selectedVm.usedMemoryKb / selectedVm.maxMemoryKb) * 100)) : 0}%` }} />
                              </div>
                              <div className="kvm-metric-note">已用 {formatMemory(selectedVm.usedMemoryKb)}</div>
                            </div>
                            <div className="kvm-metric-card">
                              <div className="kvm-metric-label">磁盘</div>
                              <div className="kvm-metric-value">{domainInfo.disks.length}<small> 个</small></div>
                              <div className="kvm-metric-note">虚拟磁盘设备</div>
                            </div>
                            <div className="kvm-metric-card">
                              <div className="kvm-metric-label">网卡</div>
                              <div className="kvm-metric-value">{domainInfo.nics.length}<small> 个</small></div>
                              <div className="kvm-metric-note">虚拟网络接口</div>
                            </div>
                          </div>
                        </div>

                        <div className="kvm-info-card">
                          <div className="kvm-card-title">存储设备</div>
                          {domainInfo.disks.length ? (
                            <div className="kvm-device-list">
                              {domainInfo.disks.map((disk, index) => (
                                <div className="kvm-device-row" key={`${disk.target}-${index}`}>
                                  <span className="kvm-device-tag">{disk.device}</span>
                                  <b>{disk.target || 'disk'}</b>
                                  <span className="kvm-device-path mono-sm muted">{disk.source || '—'}</span>
                                  <span className="kvm-disk-format">{disk.format || '—'}</span>
                                </div>
                              ))}
                            </div>
                          ) : <div className="muted">没有磁盘设备信息</div>}
                        </div>

                        <div className="kvm-info-card">
                          <div className="kvm-card-title">网络设备</div>
                          {domainInfo.nics.length ? (
                            <div className="kvm-device-list">
                              {domainInfo.nics.map((nic, index) => (
                                <div className="kvm-device-row" key={`${nic.mac}-${index}`}>
                                  <span className="kvm-device-tag">nic</span>
                                  <b>{nic.source || 'network'}</b>
                                  <span className="mono-sm muted">{nic.mac || '—'}</span>
                                </div>
                              ))}
                            </div>
                          ) : <div className="muted">没有网络设备信息</div>}
                        </div>
                      </div>
                    )}
                    {detailTab === 'xml' && detail && (
                      <div className="kvm-xml-panel">
                        <div className="kvm-section-title">
                          <span>Domain XML</span>
                          <button className="btn tiny" onClick={() => void copyText(detail.xml).then((ok) => onToast(ok ? 'ok' : 'err', ok ? '已复制 XML' : '复制失败'))}>
                            复制 XML
                          </button>
                        </div>
                        <pre className="kvm-xml">{detail.xml}</pre>
                      </div>
                    )}
                    {detailTab === 'snapshots' && detail && (
                      <div className="kvm-snapshots-panel">
                        <div className="kvm-section-title">
                          <span>虚拟机快照</span>
                          <span className="muted">{detail.snapshots.length} 个</span>
                        </div>
                        <div className="kvm-snapshot-create">
                          <input
                            className="field"
                            value={snapshotName}
                            onChange={(event) => setSnapshotName(event.target.value)}
                            placeholder="快照名称，例如 before-upgrade"
                            disabled={snapshotBusy}
                          />
                          <input
                            className="field"
                            value={snapshotDescription}
                            onChange={(event) => setSnapshotDescription(event.target.value)}
                            placeholder="描述（可选）"
                            disabled={snapshotBusy}
                          />
                          <button
                            className="btn primary"
                            disabled={snapshotBusy || !snapshotName.trim()}
                            onClick={() => void runSnapshotAction('create')}
                          >
                            {snapshotBusy ? '处理中…' : '创建快照'}
                          </button>
                        </div>
                        {snapshotError && <div className="banner error-text kvm-error">{snapshotError}</div>}
                        {detail.snapshots.length ? (
                          <div className="kvm-snapshots-list">
                            {detail.snapshots.map((name) => (
                              <div className="kvm-snapshot-row" key={name}>
                                <div className="kvm-snapshot-info">
                                  <b>{name}</b>
                                  <small>快照</small>
                                </div>
                                <div className="kvm-snapshot-actions">
                                  <button className="btn tiny" disabled={snapshotBusy} onClick={() => void runSnapshotAction('revert', name)}>恢复</button>
                                  <button className="btn tiny danger" disabled={snapshotBusy} onClick={() => void runSnapshotAction('delete', name)}>删除</button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="kvm-empty slim"><Icon name="backup" size={22} /><div className="muted">暂无快照</div></div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
              {!selectedVm && !loading && !error && vms.length > 0 && <div className="kvm-loading">选择左侧虚拟机查看详情</div>}
            </section>
          </div>
        </>
      )}
      {convertOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setConvertOpen(false)}>
          <div className="modal kvm-convert-modal" role="dialog" aria-label="转换虚拟磁盘格式">
            <header>
              <div>
                <div className="eyebrow">DISK CONVERSION</div>
                <h2>
                  转换虚拟磁盘格式
                  {convertSourceType === 'vm' && selectedVm ? ` · ${selectedVm.displayName || selectedVm.name}` : ''}
                </h2>
              </div>
              <button className="btn tiny" onClick={() => setConvertOpen(false)}>关闭</button>
            </header>
            {convertError && <div className="banner error-text">{convertError}</div>}
            <div className="kvm-convert-tabs" role="tablist">
              <button
                className={convertSourceType === 'vm' ? 'active' : ''}
                disabled={convertRunning || !selectedVm || selectedVm.state !== 'shut off'}
                onClick={() => selectConvertSourceType('vm')}
              >
                虚拟机磁盘
              </button>
              <button
                className={convertSourceType === 'local' ? 'active' : ''}
                disabled={convertRunning}
                onClick={() => selectConvertSourceType('local')}
              >
                KVM 主机本地文件
              </button>
            </div>
            {convertSourceType === 'vm' ? (
              <div className="kvm-convert-source">
                <div>
                  <span>源虚拟机</span>
                  <b>{selectedVm?.displayName || selectedVm?.name || '未选择'}</b>
                </div>
                <div>
                  <span>当前格式</span>
                  <b>{convertVmDisk?.format || '未知'}</b>
                </div>
                <div className="kvm-convert-source-wide">
                  <span>源磁盘</span>
                  <select
                    className="field"
                    value={convertVmDisk?.source ?? ''}
                    disabled={convertRunning}
                    onChange={(event) => {
                      const disk = domainInfo.disks.find((item) => item.source === event.target.value);
                      if (disk) chooseConvertVmDisk(disk);
                    }}
                  >
                    {domainInfo.disks.map((disk, index) => (
                      <option
                        key={`${disk.target}-${index}`}
                        value={disk.source}
                        disabled={!disk.source || disk.device === 'cdrom' || disk.readonly}
                      >
                        {disk.target || 'disk'} · {disk.device} · {disk.format || '?'}
                      </option>
                    ))}
                  </select>
                  {convertVmDisk?.source && (
                    <div className="kvm-source-path mono-sm muted" title={convertVmDisk.source}>{convertVmDisk.source}</div>
                  )}
                </div>
              </div>
            ) : (
              <div className="kvm-convert-local">
                <label className="field-group">
                  <span>KVM 主机本地磁盘路径</span>
                  <input
                    className="field mono-sm"
                    placeholder="/vms/storage/disk.qcow2"
                    value={convertSourcePath}
                    disabled={convertRunning}
                    onChange={(event) => {
                      const value = event.target.value;
                      setConvertSourcePath(value);
                      setConvertTarget(value.trim() ? suggestedTargetPath(value.trim(), convertFormat) : '');
                    }}
                  />
                </label>
                <div className="muted kvm-local-hint">这里的“本地”指 KVM 主机本地磁盘文件；转换通过该主机的 qemu-img 执行，不读取当前 Windows 电脑上的文件。</div>
              </div>
            )}
            <div className="form-grid">
              <label className="field-group">
                <span>目标格式</span>
                <select
                  className="field"
                  value={convertFormat}
                  disabled={convertRunning}
                  onChange={(event) => {
                    const format = event.target.value;
                    setConvertFormat(format);
                    const source = convertSourceType === 'vm' ? convertVmDisk?.source : convertSourcePath.trim();
                    if (source) setConvertTarget(suggestedTargetPath(source, format));
                  }}
                >
                  <option value="qcow2">qcow2</option>
                  <option value="raw">raw</option>
                  <option value="vmdk">vmdk</option>
                  <option value="vdi">vdi</option>
                  <option value="vhdx">vhdx</option>
                  <option value="vpc">vpc</option>
                </select>
              </label>
              <label className="field-group form-wide">
                <span>目标文件路径</span>
                <input
                  className="field"
                  value={convertTarget}
                  disabled={convertRunning}
                  onChange={(event) => setConvertTarget(event.target.value)}
                />
              </label>
            </div>
            <div className="muted kvm-edit-hint">
              转换会通过 KVM 主机上的 qemu-img convert 生成一个全新的磁盘文件，不修改源磁盘，也不会自动替换虚拟机磁盘配置。
              虚拟机磁盘仅支持已关机虚拟机；目标文件不能已存在。转换完成后请确认新文件，再手动更新虚拟机 XML 或存储配置。
            </div>
            {convertJob && (
              <div className={`kvm-convert-status ${convertJob.status}`}>
                {convertJob.status === 'queued' && '转换任务已排队…'}
                {convertJob.status === 'running' && `正在转换磁盘，请保持 KVM 主机在线…${typeof convertJob.progress === 'number' ? ` ${Math.round(convertJob.progress)}%` : ''}`}
                {convertJob.status === 'completed' && (convertJob.message || '转换完成')}
                {convertJob.status === 'failed' && (convertJob.error || '转换失败')}
                {convertJob.status === 'cancelled' && (convertJob.message || '转换已取消')}
                {(convertJob.status === 'queued' || convertJob.status === 'running') && (
                  <div className="kvm-convert-progress">
                    <span style={{ width: `${Math.max(0, Math.min(100, convertJob.progress ?? 0))}%` }} />
                  </div>
                )}
              </div>
            )}
            <footer>
              <div className="spacer" />
              <button className="btn" disabled={convertBusy || convertRunning} onClick={() => setConvertOpen(false)}>关闭</button>
              {convertRunning && (
                <button className="btn danger" disabled={convertBusy} onClick={() => void cancelConvert()}>取消转换</button>
              )}
              <button className="btn primary" disabled={convertBusy || convertRunning} onClick={() => void startConvert()}>
                {convertBusy ? '提交中…' : convertRunning ? '转换中…' : convertJob?.status === 'failed' ? '重新转换' : '开始转换'}
              </button>
            </footer>
          </div>
        </div>
      )}
      {editOpen && selectedVm && (
        <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !editBusy && setEditOpen(false)}>
          <div className="modal kvm-edit-modal" role="dialog" aria-label="修改虚拟机">
            <header>
              <div>
                <div className="eyebrow">MODIFY VM</div>
                <h2>修改虚拟机 · {selectedVm.displayName || selectedVm.name}</h2>
              </div>
              <button className="btn tiny" disabled={editBusy} onClick={() => setEditOpen(false)}>关闭</button>
            </header>
            {editError && <div className="banner error-text">{editError}</div>}
            <div className="form-grid">
              <label className="field-group">
                <span>vCPU 数量</span>
                <input
                  className="field"
                  type="number"
                  min={1}
                  max={domainInfo.vcpusMax || undefined}
                  step={1}
                  value={editVcpus}
                  onChange={(event) => setEditVcpus(event.target.value)}
                />
                <small className="muted">
                  当前 {domainInfo.vcpusCurrent || selectedVm.vcpus} vCPU
                  {domainInfo.vcpusMax ? `，最大 ${domainInfo.vcpusMax} vCPU` : ''}
                </small>
              </label>
              <label className="field-group">
                <span>内存（GiB）</span>
                <input
                  className="field"
                  type="number"
                  min={0.0625}
                  step={0.5}
                  value={editMemoryGib}
                  onChange={(event) => setEditMemoryGib(event.target.value)}
                />
                <small className="muted">
                  当前 {formatMemory(domainInfo.memoryKb || selectedVm.usedMemoryKb)}
                  {domainInfo.maxMemoryKb ? `，最大 ${formatMemory(domainInfo.maxMemoryKb)}` : ''}
                </small>
              </label>
            </div>
            <div className="muted kvm-edit-hint">
              修改的是持久配置，下次启动生效；运行中的虚拟机不会热插拔 CPU 或内存。
              如果配置由云宏平台统一管理，请确认后续在平台侧刷新或同步配置。
            </div>
            <footer>
              <div className="spacer" />
              <button className="btn" disabled={editBusy} onClick={() => setEditOpen(false)}>取消</button>
              <button className="btn primary" disabled={editBusy || !detail} onClick={() => void saveEdit()}>
                {editBusy ? '保存中…' : '保存修改'}
              </button>
            </footer>
          </div>
        </div>
      )}
      {consoleVm && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && setConsoleVm(null)}
        >
          <div className="modal kvm-console-modal" role="dialog" aria-label="KVM 控制台">
            <Suspense fallback={<div className="kvm-loading">正在加载 VNC 控制台…</div>}>
              <VncPanel
                host={selectedHost?.host ?? ''}
                port={Number(domainInfo.vncPort) || 0}
                wsUrl={api.kvmVncWsUrl(effectiveHostId, consoleVm.name)}
                title={consoleVm.displayName || consoleVm.name}
                subtitle="KVM VNC CONSOLE"
                onClose={() => setConsoleVm(null)}
              />
            </Suspense>
          </div>
        </div>
      )}
      {vmMenu && (
        <div
          className="new-session-menu ssh-host-menu kvm-vm-menu"
          style={{ left: vmMenu.x, top: vmMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              const vm = vmMenu.vm;
              setVmMenu(null);
              void openConsoleFor(vm);
            }}
          >
            <Icon name="overview" size={14} /> 打开控制台
          </button>
          <button
            onClick={() => {
              const vm = vmMenu.vm;
              setVmMenu(null);
              setSelectedName(vm.name);
              setDetailTab('overview');
            }}
          >
            <Icon name="overview" size={14} /> 查看详情
          </button>
          {vmMenu.vm.state === 'running' && (
            <>
              <button onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'shutdown'); }}>
                <Icon name="power" size={14} /> 关机
              </button>
              <button onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'reboot'); }}>
                <Icon name="restart" size={14} /> 重启
              </button>
              <button onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'suspend'); }}>
                <Icon name="pause" size={14} /> 暂停
              </button>
              <button className="danger-text" onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'destroy'); }}>
                <Icon name="power" size={14} /> 强制关机
              </button>
            </>
          )}
          {vmMenu.vm.state === 'shut off' && (
            <button onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'start'); }}>
              <Icon name="power" size={14} /> 启动
            </button>
          )}
          {['paused', 'pmsuspended'].includes(vmMenu.vm.state) && (
            <button onClick={() => { const vm = vmMenu.vm; setVmMenu(null); void doAction(vm, 'resume'); }}>
              <Icon name="play" size={14} /> 恢复
            </button>
          )}
          <button
            onClick={() => {
              const vm = vmMenu.vm;
              setVmMenu(null);
              void openEdit(vm);
            }}
          >
            <Icon name="edit" size={14} /> 修改配置
          </button>
          <button
            onClick={() => {
              const vm = vmMenu.vm;
              setVmMenu(null);
              setSelectedName(vm.name);
              setDetailTab('snapshots');
            }}
          >
            <Icon name="backup" size={14} /> 快照管理
          </button>
          <button
            onClick={() => {
              const vm = vmMenu.vm;
              setVmMenu(null);
              void copyText(`${vm.name}\n${vm.uuid}`).then((ok) => onToast(ok ? 'ok' : 'err', ok ? '已复制虚拟机名称和 UUID' : '复制失败'));
            }}
          >
            <Icon name="copy" size={14} /> 复制名称 / UUID
          </button>
        </div>
      )}
    </div>
  );
}
