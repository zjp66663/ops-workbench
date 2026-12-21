// KVM 管理：通过已保存的 SSH 主机执行 virsh，直接复用 SSH 主机凭据和指纹校验。
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { execSshHostCommand, streamSshHostCommand, type SshCommandStreamHandle } from './ssh.ts';

const VIRSH = 'virsh -c qemu:///system';

function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'"'"'`)}'`;
}

function commandError(stdout: string, stderr: string): string {
  return (stderr || stdout || 'virsh 命令执行失败').trim();
}

export interface KvmVm {
  name: string;
  /** 云宏/CNware 的友好显示名；普通 libvirt 主机上通常为空。 */
  displayName: string;
  osDescription: string;
  uuid: string;
  osType: string;
  state: string;
  vcpus: number;
  maxMemoryKb: number;
  usedMemoryKb: number;
  persistent: boolean;
  autostart: boolean;
  managedSave: string;
}

export interface KvmVmDetail {
  name: string;
  xml: string;
  snapshots: string[];
}

function parseNumber(value: string): number {
  const match = value.match(/-?\d+/);
  return match ? Number(match[0]) : 0;
}

function decodeTitle(raw: string): { displayName: string; osDescription: string } {
  const text = raw.trim();
  if (!text) return { displayName: '', osDescription: '' };
  try {
    const decoded = Buffer.from(text, 'base64').toString('utf8');
    const parts = decoded.split('/$/');
    if (parts.length > 1) {
      return { displayName: parts[0].trim(), osDescription: parts.slice(1).join('/$/').trim() };
    }
  } catch {
    /* 普通主机上的 title 可能不是 base64 */
  }
  return { displayName: text, osDescription: '' };
}

function parseDominfo(output: string, rawTitle = ''): KvmVm {
  const fields: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z][A-Za-z0-9 ()/.-]*):\s*(.*)$/.exec(line);
    if (match) fields[match[1].trim()] = match[2].trim();
  }
  const title = decodeTitle(rawTitle);
  return {
    name: fields['Name'] ?? '',
    displayName: title.displayName,
    osDescription: title.osDescription,
    uuid: fields['UUID'] ?? '',
    osType: fields['OS Type'] ?? '',
    state: fields['State'] ?? 'unknown',
    vcpus: parseNumber(fields['CPU(s)'] ?? '0'),
    maxMemoryKb: parseNumber(fields['Max memory'] ?? '0'),
    usedMemoryKb: parseNumber(fields['Used memory'] ?? '0'),
    persistent: (fields['Persistent'] ?? '').toLowerCase() === 'yes',
    autostart: (fields['Autostart'] ?? '').toLowerCase() === 'enable',
    managedSave: fields['Managed save'] ?? '',
  };
}

export async function listKvmVms(hostId: string): Promise<KvmVm[]> {
  const script = [
    'export LC_ALL=C',
    `${VIRSH} list --all --name 2>&1 | while IFS= read -r name; do`,
    '  [ -z "$name" ] && continue',
    "  printf '\\n@@@KVMVM@@@ %s\\n' \"$name\"",
    `  ${VIRSH} dominfo "$name" 2>&1`,
    "  printf '\\n@@@KVMTITLE@@@\\n'",
    `  ${VIRSH} desc "$name" --title 2>/dev/null`,
    'done',
  ].join('\n');
  const result = await execSshHostCommand(hostId, script, 30_000);
  const chunks = result.stdout.split('@@@KVMVM@@@').slice(1);
  const vms: KvmVm[] = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const name = (lines.shift() ?? '').trim();
    if (!name) continue;
    const titleMarker = '@@@KVMTITLE@@@';
    const rawChunk = lines.join('\n');
    const titleIndex = rawChunk.indexOf(titleMarker);
    const infoText = titleIndex >= 0 ? rawChunk.slice(0, titleIndex) : rawChunk;
    const rawTitle = titleIndex >= 0 ? rawChunk.slice(titleIndex + titleMarker.length).trim() : '';
    const vm = parseDominfo(infoText, rawTitle);
    if (vm.name) {
      vms.push(vm);
    } else if (/error|failed|not found/i.test(lines.join('\n'))) {
      throw new Error(`无法读取虚拟机 ${name} 信息：${lines.join('\n').trim()}`);
    }
  }
  if (!chunks.length && result.code !== 0) {
    throw new Error(commandError(result.stdout, result.stderr));
  }
  return vms.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getKvmVmDetail(hostId: string, name: string): Promise<KvmVmDetail> {
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  const quoted = shellQuote(name);
  const script = [
    'export LC_ALL=C',
    "printf '@@@XML@@@\\n'",
    `${VIRSH} dumpxml ${quoted} 2>&1`,
    "printf '\\n@@@SNAPSHOTS@@@\\n'",
    `${VIRSH} snapshot-list ${quoted} --name 2>&1`,
  ].join('\n');
  const result = await execSshHostCommand(hostId, script, 30_000);
  const xmlStart = result.stdout.indexOf('@@@XML@@@');
  const snapStart = result.stdout.indexOf('@@@SNAPSHOTS@@@');
  const xml = xmlStart >= 0 ? result.stdout.slice(xmlStart + '@@@XML@@@'.length, snapStart >= 0 ? snapStart : undefined).trim() : '';
  const snapText = snapStart >= 0 ? result.stdout.slice(snapStart + '@@@SNAPSHOTS@@@'.length).trim() : '';
  if (!xml || /^error:/im.test(xml) || !xml.includes('<domain')) {
    throw new Error(commandError(xml || result.stdout, result.stderr));
  }
  const snapshots = snapText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^error:/i.test(line) && !/^error:/i.test(line));
  return { name, xml, snapshots };
}

const KVM_ACTIONS: Record<string, string> = {
  start: 'start',
  shutdown: 'shutdown',
  reboot: 'reboot',
  reset: 'reset',
  suspend: 'suspend',
  resume: 'resume',
  destroy: 'destroy',
};

export async function runKvmAction(hostId: string, name: string, action: string): Promise<string> {
  const verb = KVM_ACTIONS[action];
  if (!verb) throw new Error(`不支持的 KVM 操作：${action}`);
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  const result = await execSshHostCommand(hostId, `${VIRSH} ${verb} ${shellQuote(name)} 2>&1`, 30_000);
  if (result.code !== 0) throw new Error(commandError(result.stdout, result.stderr));
  return (result.stdout || result.stderr || '操作完成').trim();
}

export async function setKvmAutostart(hostId: string, name: string, autostart: boolean): Promise<string> {
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  const result = await execSshHostCommand(
    hostId,
    `${VIRSH} autostart ${autostart ? '--disable ' : ''}${shellQuote(name)} 2>&1`,
    30_000,
  );
  if (result.code !== 0) throw new Error(commandError(result.stdout, result.stderr));
  return autostart ? '已开启开机自启' : '已关闭开机自启';
}

function validateSnapshotName(value: string): string {
  const snapshot = String(value ?? '').trim();
  if (!snapshot) throw new Error('请输入快照名称。');
  if (snapshot.length > 128 || /[\r\n]/.test(snapshot)) throw new Error('快照名称不合法。');
  return snapshot;
}

export async function runKvmSnapshotAction(
  hostId: string,
  name: string,
  action: 'create' | 'revert' | 'delete',
  snapshot: string,
  description = '',
): Promise<string> {
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  const snapshotName = validateSnapshotName(snapshot);
  let command = '';
  if (action === 'create') {
    const desc = String(description ?? '').trim().slice(0, 300);
    command = `${VIRSH} snapshot-create-as ${shellQuote(name)} ${shellQuote(snapshotName)}${desc ? ` ${shellQuote(desc)}` : ''} 2>&1`;
  } else if (action === 'revert') {
    command = `${VIRSH} snapshot-revert ${shellQuote(name)} ${shellQuote(snapshotName)} 2>&1`;
  } else if (action === 'delete') {
    command = `${VIRSH} snapshot-delete ${shellQuote(name)} ${shellQuote(snapshotName)} 2>&1`;
  } else {
    throw new Error(`不支持的快照操作：${action}`);
  }
  const result = await execSshHostCommand(hostId, command, 120_000);
  if (result.code !== 0) throw new Error(commandError(result.stdout, result.stderr));
  if (action === 'create') return `已创建快照「${snapshotName}」`;
  if (action === 'revert') return `已恢复到快照「${snapshotName}」`;
  return `已删除快照「${snapshotName}」`;
}

export async function getKvmVncPort(hostId: string, name: string): Promise<{ display: number; port: number }> {
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  const result = await execSshHostCommand(
    hostId,
    `${VIRSH} domdisplay --type vnc ${shellQuote(name)} 2>&1`,
    20_000,
  );
  const output = (result.stdout || result.stderr).trim();
  if (result.code !== 0 || /^error:/im.test(output)) {
    throw new Error(/not running|未运行/i.test(output) ? '虚拟机未运行，无法打开控制台。' : commandError(result.stdout, result.stderr));
  }
  const match = /:(\d+)\s*$/.exec(output);
  if (!match) throw new Error(`无法解析 VNC 显示地址：${output || '空输出'}`);
  const display = Number(match[1]);
  const port = display >= 5900 ? display : 5900 + display;
  return { display, port };
}

function memoryUnitToKb(value: number, unit: string): number {
  switch (unit.toLowerCase()) {
    case 'bytes':
      return Math.round(value / 1024);
    case 'kb':
      return value;
    case 'kib':
      return value;
    case 'mb':
      return value * 1000;
    case 'mib':
      return value * 1024;
    case 'gb':
      return value * 1000 * 1000;
    case 'gib':
      return value * 1024 * 1024;
    case 'tb':
      return value * 1000 * 1000 * 1000;
    case 'tib':
      return value * 1024 * 1024 * 1024;
    default:
      return value;
  }
}

function parseDomainMemory(xml: string, tag: string): number {
  const match = new RegExp(`<${tag}\\b([^>]*)>([^<]+)</${tag}>`).exec(xml);
  if (!match) return 0;
  const unitMatch = /unit=['"]([^'"]+)['"]/.exec(match[1]);
  return memoryUnitToKb(Number(match[2].trim()) || 0, unitMatch?.[1] ?? 'KiB');
}

export function parseKvmConfigXml(xml: string): {
  vcpusCurrent: number;
  vcpusMax: number;
  memoryKb: number;
  maxMemoryKb: number;
} {
  const vcpuMatch = /<vcpu\b([^>]*)>([^<]*)<\/vcpu>/.exec(xml);
  const vcpusMax = Number(vcpuMatch?.[2]?.trim()) || 0;
  const currentMatch = /current=['"](\d+)['"]/.exec(vcpuMatch?.[1] ?? '');
  const vcpusCurrent = currentMatch ? Number(currentMatch[1]) : vcpusMax;
  const memory = parseDomainMemory(xml, 'memory');
  const currentMemory = parseDomainMemory(xml, 'currentMemory');
  const maxMemory = parseDomainMemory(xml, 'maxMemory');
  return {
    vcpusCurrent,
    vcpusMax,
    memoryKb: currentMemory || memory,
    maxMemoryKb: maxMemory || memory,
  };
}

export async function updateKvmConfig(
  hostId: string,
  name: string,
  update: { vcpus?: number; memoryKb?: number },
): Promise<string> {
  if (!name.trim()) throw new Error('虚拟机名称不能为空。');
  if (update.vcpus === undefined && update.memoryKb === undefined) throw new Error('没有需要修改的配置。');
  const detail = await getKvmVmDetail(hostId, name);
  let config: ReturnType<typeof parseKvmConfigXml>;
  try {
    config = parseKvmConfigXml(detail.xml);
  } catch {
    throw new Error('无法解析虚拟机 XML 配置。');
  }
  const changes: string[] = [];

  if (update.vcpus !== undefined) {
    const vcpus = Number(update.vcpus);
    if (!Number.isInteger(vcpus) || vcpus < 1) throw new Error('vCPU 数量必须是正整数。');
    if (config.vcpusMax && vcpus > config.vcpusMax) {
      throw new Error(`当前最大 vCPU 为 ${config.vcpusMax}，不能设置为 ${vcpus}。`);
    }
    if (vcpus !== config.vcpusCurrent) {
      const result = await execSshHostCommand(hostId, `${VIRSH} setvcpus ${shellQuote(name)} ${vcpus} --config 2>&1`, 30_000);
      if (result.code !== 0) throw new Error(`修改 vCPU 失败：${commandError(result.stdout, result.stderr)}`);
      changes.push(`vCPU ${config.vcpusCurrent} → ${vcpus}`);
    }
  }

  if (update.memoryKb !== undefined) {
    const memoryKb = Number(update.memoryKb);
    if (!Number.isInteger(memoryKb) || memoryKb < 64 * 1024) throw new Error('内存至少为 64 MiB，且必须是整数 KiB。');
    if (config.maxMemoryKb && memoryKb > config.maxMemoryKb) {
      throw new Error(`当前最大内存为 ${Math.round(config.maxMemoryKb / 1024 / 1024)} GiB，不能设置为 ${Math.round(memoryKb / 1024 / 1024)} GiB。`);
    }
    if (memoryKb !== config.memoryKb) {
      const result = await execSshHostCommand(hostId, `${VIRSH} setmem ${shellQuote(name)} ${memoryKb} --config 2>&1`, 30_000);
      if (result.code !== 0) throw new Error(`修改内存失败：${commandError(result.stdout, result.stderr)}`);
      changes.push(`内存 ${Math.round(config.memoryKb / 1024)} MiB → ${Math.round(memoryKb / 1024)} MiB`);
    }
  }

  return changes.length ? `已更新持久配置：${changes.join('，')}。下次启动生效。` : '配置没有变化。';
}

export interface KvmConvertJob {
  id: string;
  hostId: string;
  vmName?: string;
  source: string;
  sourceFormat: string;
  target: string;
  targetFormat: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress?: number;
  message?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

const convertJobs = new Map<string, KvmConvertJob>();
const activeConvertControls = new Map<string, SshCommandStreamHandle>();
let lastJobsPersist = 0;

function kvmJobsFile(): string {
  return process.env.K8S_CONSOLE_KVM_JOBS_FILE || join(homedir(), '.k8s-console', 'kvm-jobs.json');
}

function persistConvertJobs(force = false): void {
  const now = Date.now();
  if (!force && now - lastJobsPersist < 1000) return;
  lastJobsPersist = now;
  try {
    const file = kvmJobsFile();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...convertJobs.values()], null, 2), 'utf8');
  } catch {
    /* 任务状态持久化失败不影响转换本身 */
  }
}

function loadConvertJobs(): void {
  try {
    const raw = readFileSync(kvmJobsFile(), 'utf8');
    const items = JSON.parse(raw);
    if (!Array.isArray(items)) return;
    let changed = false;
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || typeof item.hostId !== 'string') continue;
      const job = item as KvmConvertJob;
      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'failed';
        job.error = '服务重启，原转换任务状态已丢失。请检查目标文件并重新发起转换。';
        changed = true;
      }
      convertJobs.set(job.id, job);
    }
    if (changed) persistConvertJobs(true);
  } catch {
    /* 文件不存在或损坏时从空任务列表开始 */
  }
}

loadConvertJobs();

function findKvmDisk(xml: string, source: string): { source: string; sourceFormat: string; device: string; readonly: boolean } | null {
  for (const match of xml.matchAll(/<disk\b[\s\S]*?<\/disk>/g)) {
    const block = match[0];
    const sourceMatch = /<source\b[^>]*\bfile=['"]([^'"]+)['"]/.exec(block);
    if (!sourceMatch || sourceMatch[1] !== source) continue;
    const deviceMatch = /\bdevice=['"]([^'"]+)['"]/.exec(block);
    const formatMatch = /<driver\b[^>]*\btype=['"]([^'"]+)['"]/.exec(block);
    return {
      source: sourceMatch[1],
      sourceFormat: formatMatch?.[1] ?? '',
      device: deviceMatch?.[1] ?? 'disk',
      readonly: /<readonly\b/.test(block),
    };
  }
  return null;
}

function suggestedTarget(source: string, format: string): string {
  const dir = posix.dirname(source);
  const base = posix.basename(source);
  const stem = base.replace(/\.[^.]+$/, '');
  return posix.join(dir, `${stem}.converted.${format}`);
}

export function getKvmConvertJob(id: string): KvmConvertJob | undefined {
  return convertJobs.get(id);
}

export function cancelKvmConvertJob(id: string): KvmConvertJob | undefined {
  const job = convertJobs.get(id);
  if (!job) return undefined;
  if (job.status !== 'queued' && job.status !== 'running') return job;
  job.status = 'cancelled';
  job.message = '磁盘格式转换已取消。';
  job.error = undefined;
  job.updatedAt = new Date().toISOString();
  const control = activeConvertControls.get(id);
  activeConvertControls.delete(id);
  control?.cancel();
  persistConvertJobs(true);
  try {
    void execSshHostCommand(job.hostId, `rm -f -- ${shellQuote(job.target)}`, 10_000).catch(() => {});
  } catch {
    /* ignore cleanup errors */
  }
  return job;
}

export async function startKvmDiskConvert(
  hostId: string,
  name: string | undefined,
  source: string,
  targetFormat: string,
  targetPath = '',
): Promise<KvmConvertJob> {
  if (!source.trim()) throw new Error('磁盘路径不能为空。');
  const formats = new Set(['raw', 'qcow2', 'vmdk', 'vdi', 'vhdx', 'vpc']);
  if (!formats.has(targetFormat)) {
    throw new Error(`不支持的磁盘格式：${targetFormat}。可选格式：raw、qcow2、vmdk、vdi、vhdx、vpc。`);
  }
  const vmName = name?.trim() || undefined;
  let sourceFormat = '';
  let sourcePath = source.trim();
  if (vmName) {
    const detail = await getKvmVmDetail(hostId, vmName);
    const disk = findKvmDisk(detail.xml, sourcePath);
    if (!disk) throw new Error('该磁盘路径不属于当前虚拟机。');
    if (disk.device === 'cdrom' || disk.readonly) {
      throw new Error('只读磁盘或光驱不支持格式转换。');
    }
    sourceFormat = disk.sourceFormat;
    sourcePath = disk.source;
    const stateResult = await execSshHostCommand(hostId, `${VIRSH} domstate ${shellQuote(vmName)} 2>&1`, 15_000);
    const state = (stateResult.stdout || stateResult.stderr).trim();
    if (state !== 'shut off') {
      throw new Error(`虚拟机当前状态为「${state}」，请先关闭虚拟机后再转换磁盘格式。`);
    }
  }
  if (!posix.isAbsolute(sourcePath)) throw new Error('源磁盘必须是 KVM 主机上的绝对路径。');

  const target = targetPath.trim() ? posix.normalize(targetPath.trim()) : suggestedTarget(sourcePath, targetFormat);
  if (!posix.isAbsolute(target)) throw new Error('目标路径必须是 KVM 主机上的绝对路径。');
  if (target === sourcePath) throw new Error('目标路径不能和源磁盘相同。');

  const checkScript = [
    `test -f ${shellQuote(sourcePath)} || { echo 'SOURCE_MISSING'; exit 2; }`,
    `if [ -e ${shellQuote(target)} ]; then echo 'TARGET_EXISTS'; exit 3; fi`,
    `test -d ${shellQuote(posix.dirname(target))} || { echo 'TARGET_DIR_MISSING'; exit 4; }`,
  ].join('\n');
  const check = await execSshHostCommand(hostId, checkScript, 15_000);
  if (check.code !== 0) {
    const code = (check.stdout || check.stderr).trim();
    const messages: Record<string, string> = {
      SOURCE_MISSING: '源磁盘文件不存在。',
      TARGET_EXISTS: '目标文件已经存在，为避免覆盖已拒绝。',
      TARGET_DIR_MISSING: '目标目录不存在。',
    };
    throw new Error(messages[code] ?? `目标路径检查失败：${code || '未知错误'}`);
  }
  if (!sourceFormat) {
    const info = await execSshHostCommand(hostId, `qemu-img info --output=json ${shellQuote(sourcePath)} 2>&1`, 20_000);
    if (info.code !== 0) throw new Error(`无法读取磁盘格式：${commandError(info.stdout, info.stderr)}`);
    try {
      sourceFormat = String(JSON.parse(info.stdout)?.format ?? '');
    } catch {
      sourceFormat = '';
    }
  }

  const now = new Date().toISOString();
  const staleCutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [id, item] of convertJobs) {
    if ((item.status === 'completed' || item.status === 'failed') && new Date(item.updatedAt).getTime() < staleCutoff) {
      convertJobs.delete(id);
    }
  }
  const job: KvmConvertJob = {
    id: randomUUID(),
    hostId,
    vmName,
    source: sourcePath,
    sourceFormat,
    target,
    targetFormat,
    status: 'queued',
    createdAt: now,
    updatedAt: now,
  };
  convertJobs.set(job.id, job);
  persistConvertJobs(true);

  // qemu-img convert 可以持续很久，后台执行；前端通过 job id 轮询状态。
  void (async () => {
    job.status = 'running';
    job.progress = 0;
    job.updatedAt = new Date().toISOString();
    persistConvertJobs(true);
    let outputTail = '';
    const isCancelled = () => convertJobs.get(job.id)?.status === 'cancelled';
    try {
      const outcome = await new Promise<{ code: number | null; error?: Error }>((resolve) => {
        const handle = streamSshHostCommand(
          hostId,
          `qemu-img convert -p -O ${shellQuote(targetFormat)} ${shellQuote(sourcePath)} ${shellQuote(target)} 2>&1`,
          {
            onData: (chunk) => {
              outputTail += chunk;
              if (outputTail.length > 8192) outputTail = outputTail.slice(-2048);
              const matches = [...outputTail.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
              if (matches.length) {
                const progress = Math.min(100, Math.max(0, Number(matches[matches.length - 1][1])));
                if (Number.isFinite(progress) && progress !== job.progress) {
                  job.progress = progress;
                  job.updatedAt = new Date().toISOString();
                  persistConvertJobs();
                }
              }
            },
            onClose: (code, error) => {
              activeConvertControls.delete(job.id);
              resolve({ code, error });
            },
          },
          12 * 60 * 60 * 1000,
        );
        activeConvertControls.set(job.id, handle);
      });
      if (isCancelled()) return;
      if (outcome.error || outcome.code !== 0) {
        throw outcome.error ?? new Error(outputTail.trim() || 'qemu-img convert 失败');
      }
      job.status = 'completed';
      job.progress = 100;
      job.message = `转换完成：${sourcePath} → ${target}（${targetFormat}）。源磁盘保持不变，请自行确认是否替换虚拟机磁盘配置。`;
    } catch (err: any) {
      if (isCancelled()) return;
      job.status = 'failed';
      job.error = err?.message ?? String(err);
      // 失败时清理本次生成的半成品文件；目标路径已在启动前验证为不存在且不等于源磁盘。
      try {
        await execSshHostCommand(hostId, `rm -f -- ${shellQuote(target)}`, 10_000);
      } catch {
        /* ignore cleanup errors */
      }
    } finally {
      activeConvertControls.delete(job.id);
      if (isCancelled()) {
        try {
          await execSshHostCommand(hostId, `rm -f -- ${shellQuote(target)}`, 10_000);
        } catch {
          /* ignore cleanup errors */
        }
      }
      job.updatedAt = new Date().toISOString();
      persistConvertJobs(true);
    }
  })();

  return job;
}
