// KVM 管理：通过已保存的 SSH 主机执行 virsh，直接复用 SSH 主机凭据和指纹校验。
import { execSshHostCommand } from './ssh.ts';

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
