// SSH 主机管理与交互式终端。主机元数据保存在 ~/.k8s-console/ssh-hosts.json；
// 密码/私钥口令只在前端每次连接时提供，不写入磁盘（私钥认证除密钥文件路径）。

import { promises as fsp, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import * as ssh2 from 'ssh2';
import type { SFTPWrapper } from 'ssh2';
import type { WebSocket } from 'ws';

// ssh2 是 CJS 包，Node 直接按 ESM 加载时命名导出检测可能不完整，统一走 default。
const SshClient: typeof import('ssh2').Client = ((ssh2 as any).default ?? ssh2).Client;

function sshAgentPath(): string {
  return process.env.SSH_AUTH_SOCK
    || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : '');
}

export interface SshHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: 'password' | 'key';
  /** 可选分组（支持多级路径） */
  group?: string;
  /** 资产图标类型（server / linux / windows / database / network / cloud / web / container / monitor / serial） */
  icon?: string;
  /** 资产收藏 */
  favorite?: boolean;
  /** 资产标签 */
  tags?: string[];
  /** 资产备注 */
  notes?: string;
  /** 最近一次连接时间 */
  lastConnectedAt?: string;
  /** 私钥在本机的路径（仅 key 认证）。 */
  keyPath?: string;
  /** 通过另一台已保存 SSH 主机作为跳板连接（支持多级链）。 */
  jumpHostId?: string;
  /** 使用本机系统 SSH Agent 完成认证。 */
  useAgent?: boolean;
  /** 首次连接记录的主机密钥指纹（SHA256:...），之后连接时校验。 */
  fingerprint?: string;
  /** 是否有已保存的本机加密凭据（不返回明文）。 */
  hasSavedSecret?: boolean;
  updatedAt?: string;
}

export interface SecretCrypto {
  available: boolean;
  encrypt: (plain: string) => string;
  decrypt: (encrypted: string) => string;
}

let secretCrypto: SecretCrypto | null = null;

/** 由 Electron 主进程注入系统安全存储（Windows DPAPI 等）。 */
export function setSecretCrypto(provider: SecretCrypto | null): void {
  secretCrypto = provider;
}

export function getSecretCrypto(): SecretCrypto | null {
  return secretCrypto;
}

export function canStoreSecrets(): boolean {
  return Boolean(secretCrypto?.available);
}

interface SecretEntry {
  kind: 'password' | 'passphrase';
  value: string;
  updatedAt?: string;
}

function secretsFile(): string {
  return process.env.K8S_CONSOLE_SSH_SECRETS_FILE || join(homedir(), '.k8s-console', 'ssh-secrets.json');
}

function loadSecrets(): Record<string, SecretEntry> {
  try {
    const data = JSON.parse(readFileSync(secretsFile(), 'utf8'));
    return data?.hosts && typeof data.hosts === 'object' ? (data.hosts as Record<string, SecretEntry>) : {};
  } catch {
    return {};
  }
}

function saveSecrets(hosts: Record<string, SecretEntry>): void {
  const file = secretsFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, hosts }, null, 2), 'utf8');
}

function secretKindOf(host: SshHost): 'password' | 'passphrase' {
  return host.auth === 'key' ? 'passphrase' : 'password';
}

export function hasHostSecret(id: string, kind: 'password' | 'passphrase'): boolean {
  const entry = loadSecrets()[id];
  return Boolean(entry && entry.kind === kind);
}

function setHostSecret(id: string, kind: 'password' | 'passphrase', plain: string): void {
  if (!secretCrypto?.available) throw new Error('当前运行环境不支持安全保存凭据（仅桌面版可用）。');
  const hosts = loadSecrets();
  hosts[id] = { kind, value: secretCrypto.encrypt(plain), updatedAt: new Date().toISOString() };
  saveSecrets(hosts);
}

function clearHostSecret(id: string): void {
  const hosts = loadSecrets();
  if (hosts[id]) {
    delete hosts[id];
    saveSecrets(hosts);
  }
}

function getHostSecret(id: string, kind: 'password' | 'passphrase'): string | null {
  if (!secretCrypto?.available) return null;
  const entry = loadSecrets()[id];
  if (!entry || entry.kind !== kind) return null;
  try {
    return secretCrypto.decrypt(entry.value);
  } catch {
    return null;
  }
}

function withSavedSecret(host: SshHost): SshHost {
  return { ...host, hasSavedSecret: hasHostSecret(host.id, secretKindOf(host)) };
}

export function sshStateFile(): string {
  return process.env.K8S_CONSOLE_SSH_FILE || join(homedir(), '.k8s-console', 'ssh-hosts.json');
}

function loadStore(): SshHost[] {
  try {
    const raw = readFileSync(sshStateFile(), 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data?.hosts) ? (data.hosts as SshHost[]) : [];
  } catch {
    return [];
  }
}

function saveStore(hosts: SshHost[]): void {
  const file = sshStateFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, hosts }, null, 2), 'utf8');
}

export function listSshHosts(): SshHost[] {
  return loadStore().sort((a, b) => a.name.localeCompare(b.name)).map(withSavedSecret);
}

export function listSshKeyFiles(): Array<{ name: string; path: string; type: string }> {
  const directory = join(homedir(), '.ssh');
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.endsWith('.pub'))
      .map((entry) => {
        const file = join(directory, entry.name);
        let header = '';
        try {
          header = readFileSync(file, 'utf8').slice(0, 200);
        } catch {
          return null;
        }
        const match = /-----BEGIN ([A-Z0-9 ]+) PRIVATE KEY-----/.exec(header);
        if (!match && !/^(id_rsa|id_ed25519|id_ecdsa|id_dsa)$/.test(entry.name)) return null;
        return {
          name: entry.name,
          path: file,
          type: match?.[1] ?? 'PRIVATE KEY',
        };
      })
      .filter((item): item is { name: string; path: string; type: string } => Boolean(item))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export function exportSshConfig(password: string): any {
  if (!password || password.length < 4) throw new Error('备份密码至少需要 4 个字符。');
  const hosts = listSshHosts().map((host) => {
    const { hasSavedSecret: _secret, ...metadata } = host;
    return metadata;
  });
  const payload = JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    hosts,
    folders: listSshFolders(),
  });
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  return {
    format: 'ops-workbench-ssh-backup',
    version: 1,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

export function importSshConfig(password: string, envelope: any): { hosts: number; folders: number } {
  if (!password) throw new Error('请输入备份密码。');
  if (!envelope || envelope.format !== 'ops-workbench-ssh-backup' || envelope.version !== 1) {
    throw new Error('不是有效的运维工作台 SSH 备份文件。');
  }
  try {
    const key = scryptSync(password, Buffer.from(String(envelope.salt), 'base64'), 32);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(String(envelope.iv), 'base64'));
    decipher.setAuthTag(Buffer.from(String(envelope.tag), 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(String(envelope.data), 'base64')), decipher.final()]).toString('utf8');
    const payload = JSON.parse(plain);
    const folders = Array.isArray(payload?.folders) ? payload.folders.filter((item: any) => typeof item === 'string' && item.trim()) : [];
    for (const folder of folders) {
      try {
        createSshFolder(folder);
      } catch {
        /* 已存在的文件夹忽略 */
      }
    }
    const hosts = Array.isArray(payload?.hosts) ? payload.hosts : [];
    let imported = 0;
    for (const host of hosts) {
      if (!host || typeof host.host !== 'string' || typeof host.username !== 'string') continue;
      try {
        upsertSshHost(host);
        imported += 1;
      } catch {
        /* 跳过无效条目，避免一份备份阻断其他配置 */
      }
    }
    return { hosts: imported, folders: folders.length };
  } catch (error: any) {
    if (error?.message?.includes('Unsupported state') || error?.code === 'ERR_OSSL_BAD_DECRYPT') throw new Error('备份密码不正确或文件已损坏。');
    throw new Error(error?.message ?? String(error));
  }
}

export function importOpenSshConfig(): { imported: number; skipped: number; path: string } {
  const file = join(homedir(), '.ssh', 'config');
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new Error('未找到本机 OpenSSH 配置文件 ~/.ssh/config。');
  }
  const blocks: Array<{ alias: string; options: Record<string, string> }> = [];
  let current: { aliases: string[]; options: Record<string, string> } | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^(\S+)\s+(.+)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim().replace(/^"(.*)"$/, '$1');
    if (key === 'host') {
      if (current) blocks.push({ alias: current.aliases[0], options: current.options });
      current = { aliases: value.split(/\s+/), options: {} };
    } else if (current) {
      current.options[key] = value;
    }
  }
  if (current) blocks.push({ alias: current.aliases[0], options: current.options });
  const existing = loadStore();
  let imported = 0;
  let skipped = 0;
  for (const block of blocks) {
    if (!block || !block.alias || /[*?!]/.test(block.alias)) {
      skipped += 1;
      continue;
    }
    const alias = block.alias;
    const host = block.options.hostname || alias;
    const port = Number(block.options.port) || 22;
    const username = block.options.user || 'root';
    const identity = block.options.identityfile;
    const useAgent = block.options.forwardagent === 'yes';
    if (!host || !username || !Number.isInteger(port) || port < 1 || port > 65535) {
      skipped += 1;
      continue;
    }
    if (existing.some((item) => (
      item.name === alias
      || (item.host === host && item.port === port && item.username === username)
    ))) {
      skipped += 1;
      continue;
    }
    try {
      const saved = upsertSshHost({
        name: alias,
        host,
        port,
        username,
        auth: identity ? 'key' : 'password',
        ...(identity ? { keyPath: expandHome(identity) } : {}),
        group: 'OpenSSH',
        notes: block.options.proxyjump ? `OpenSSH ProxyJump: ${block.options.proxyjump}` : undefined,
        useAgent,
      });
      existing.push(saved);
      imported += 1;
    } catch {
      skipped += 1;
    }
  }
  return { imported, skipped, path: file };
}

// ---------------------------------------------------------------- 文件夹分类

function normalizeFolderPath(input: string): string {
  const parts = String(input ?? '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) throw new Error('请填写文件夹名称。');
  if (parts.some((part) => part === '.' || part === '..')) throw new Error('文件夹名称不合法。');
  return parts.join('/');
}

function tryNormalizeFolderPath(input: string): string {
  try {
    return normalizeFolderPath(input);
  } catch {
    return '';
  }
}

function folderPrefixes(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
}

function foldersFile(): string {
  return process.env.K8S_CONSOLE_SSH_FOLDERS_FILE || join(dirname(sshStateFile()), 'ssh-folders.json');
}

function loadFolderStore(): string[] {
  try {
    const data = JSON.parse(readFileSync(foldersFile(), 'utf8'));
    return Array.isArray(data?.folders) ? (data.folders as any[]).filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

function saveFolderStore(folders: string[]): void {
  const file = foldersFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, folders }, null, 2), 'utf8');
}

/** 文件夹列表 = 已创建的空/非空文件夹 ∪ 主机上已有的分组名（包含所有父级路径）。 */
export function listSshFolders(): string[] {
  const names = new Set<string>();
  const add = (value: string) => {
    const clean = tryNormalizeFolderPath(value);
    if (clean) for (const prefix of folderPrefixes(clean)) names.add(prefix);
  };
  for (const folder of loadFolderStore()) add(folder);
  for (const host of loadStore()) if (host.group) add(host.group);
  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

export function createSshFolder(name: string): string[] {
  const clean = normalizeFolderPath(name);
  const folders = listSshFolders();
  if (folders.includes(clean)) throw new Error(`文件夹「${clean}」已存在。`);
  const stored = loadFolderStore().map(tryNormalizeFolderPath).filter(Boolean);
  for (const prefix of folderPrefixes(clean)) stored.push(prefix);
  const unique = [...new Set(stored)];
  saveFolderStore(unique);
  return listSshFolders();
}

export function renameSshFolder(from: string, to: string): string[] {
  const oldName = normalizeFolderPath(from);
  const newName = normalizeFolderPath(to);
  if (oldName === newName) return listSshFolders();
  const folders = listSshFolders();
  if (!folders.includes(oldName)) throw new Error('文件夹不存在。');
  if (newName.startsWith(`${oldName}/`)) throw new Error('不能把文件夹移动到自己的子目录。');
  if (listSshFolders().includes(newName)) throw new Error(`文件夹「${newName}」已存在。`);
  const isDescendant = (name: string) => name === oldName || name.startsWith(`${oldName}/`);
  const stored = loadFolderStore().map(tryNormalizeFolderPath).filter((name) => name && !isDescendant(name));
  for (const folder of folders.filter(isDescendant)) {
    stored.push(`${newName}${folder.slice(oldName.length)}`);
  }
  for (const prefix of folderPrefixes(newName)) stored.push(prefix);
  saveFolderStore([...new Set(stored)]);
  const hosts = loadStore();
  let changed = false;
  for (const host of hosts) {
    if (host.group && isDescendant(host.group)) {
      host.group = `${newName}${host.group.slice(oldName.length)}`;
      changed = true;
    }
  }
  if (changed) saveStore(hosts);
  return listSshFolders();
}

/** 删除文件夹只解除分类，不会删除其中的主机。 */
export function deleteSshFolder(name: string): string[] {
  const target = normalizeFolderPath(name);
  const isDescendant = (folder: string) => folder === target || folder.startsWith(`${target}/`);
  saveFolderStore(loadFolderStore().map(tryNormalizeFolderPath).filter((folder) => folder && !isDescendant(folder)));
  const hosts = loadStore();
  let changed = false;
  for (const host of hosts) {
    if (host.group && isDescendant(host.group)) {
      host.group = undefined;
      changed = true;
    }
  }
  if (changed) saveStore(hosts);
  return listSshFolders();
}

export function getSshHost(id: string): SshHost | undefined {
  return loadStore().find((h) => h.id === id);
}

export function upsertSshHost(input: any): SshHost {
  const name = String(input?.name ?? '').trim();
  const host = String(input?.host ?? '').trim();
  const username = String(input?.username ?? '').trim();
  const port = Number(input?.port ?? 22);
  const auth = input?.auth === 'key' ? 'key' : 'password';
  const group = typeof input?.group === 'string' && input.group.trim() ? normalizeFolderPath(input.group) : '';
  const icon = typeof input?.icon === 'string' ? input.icon.trim() : '';
  const favorite = input?.favorite === true;
  const tags: string[] = Array.isArray(input?.tags)
    ? Array.from(new Set<string>(input.tags.map((tag: unknown) => String(tag ?? '').trim()).filter(Boolean))).slice(0, 30)
    : [];
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 2000) : '';
  const lastConnectedAt = typeof input?.lastConnectedAt === 'string' ? input.lastConnectedAt.trim() : '';
  const keyPath = typeof input?.keyPath === 'string' ? input.keyPath.trim() : '';
  const jumpHostId = typeof input?.jumpHostId === 'string' ? input.jumpHostId.trim() : '';
  const useAgent = input?.useAgent === true;
  if (jumpHostId && input?.id && jumpHostId === String(input.id)) throw new Error('不能把当前主机设置为自己的跳板机。');
  if (!name) throw new Error('请填写主机名称。');
  if (!host) throw new Error('请填写主机地址（IP 或域名）。');
  if (!username) throw new Error('请填写登录用户名。');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1-65535 的整数。');
  if (auth === 'key' && !keyPath && !useAgent) throw new Error('私钥认证需要填写本机私钥文件路径。');
  const hasSavePasswordField = Object.prototype.hasOwnProperty.call(input ?? {}, 'savePassword');
  const savePassword = input?.savePassword === true;
  const rawSecret = auth === 'key' ? input?.passphrase : input?.password;
  const secretValue = typeof rawSecret === 'string' ? rawSecret : '';
  const previous = input?.id ? loadStore().find((h) => h.id === String(input.id)) : undefined;
  if (input?.id && !previous) throw new Error('主机不存在。');
  if (savePassword && secretValue && !canStoreSecrets()) {
    throw new Error('当前运行环境不支持安全保存凭据（仅桌面版可用）。');
  }
  if (!useAgent && savePassword && auth === 'password' && !secretValue && !(previous && hasHostSecret(previous.id, 'password'))) {
    throw new Error('已勾选保存密码，但未填写密码。');
  }

  const hosts = loadStore();
  const now = new Date().toISOString();
  const existing = input?.id ? hosts.find((h) => h.id === String(input.id)) : undefined;
  const identityChanged = Boolean(
    existing && (existing.host !== host || existing.port !== port || existing.username !== username || existing.auth !== auth),
  );
  if (existing) {
    existing.name = name;
    existing.host = host;
    existing.port = port;
    existing.username = username;
    existing.auth = auth;
    existing.group = group || undefined;
    existing.icon = icon || undefined;
    existing.favorite = favorite || undefined;
    existing.tags = tags.length ? tags : undefined;
    existing.notes = notes || undefined;
    if (lastConnectedAt) existing.lastConnectedAt = lastConnectedAt;
    existing.keyPath = auth === 'key' ? keyPath : undefined;
    existing.jumpHostId = jumpHostId || undefined;
    existing.useAgent = useAgent || undefined;
    existing.updatedAt = now;
    // 地址/端口变了，旧主机指纹不再适用
    if (existing.host !== host || existing.port !== port) existing.fingerprint = undefined;
    saveStore(hosts);
    if (identityChanged || (hasSavePasswordField && savePassword === false)) clearHostSecret(existing.id);
    if (savePassword && secretValue) setHostSecret(existing.id, auth === 'key' ? 'passphrase' : 'password', secretValue);
    invalidateSshHostPool(existing.id);
    return withSavedSecret(existing);
  }
  const created: SshHost = {
    id: `ssh-${randomUUID().slice(0, 8)}`,
    name,
    host,
    port,
    username,
    auth,
    group: group || undefined,
    icon: icon || undefined,
    favorite: favorite || undefined,
    tags: tags.length ? tags : undefined,
    notes: notes || undefined,
    lastConnectedAt: lastConnectedAt || undefined,
    keyPath: auth === 'key' ? keyPath : undefined,
    jumpHostId: jumpHostId || undefined,
    useAgent: useAgent || undefined,
    updatedAt: now,
  };
  hosts.push(created);
  saveStore(hosts);
  if (savePassword && secretValue) setHostSecret(created.id, auth === 'key' ? 'passphrase' : 'password', secretValue);
  return withSavedSecret(created);
}

export function removeSshHost(id: string): boolean {
  const hosts = loadStore();
  const index = hosts.findIndex((h) => h.id === id);
  if (index < 0) return false;
  hosts.splice(index, 1);
  saveStore(hosts);
  clearHostSecret(id);
  invalidateSshHostPool(id);
  return true;
}

export function touchSshHost(id: string): SshHost | undefined {
  const hosts = loadStore();
  const host = hosts.find((item) => item.id === id);
  if (!host) return undefined;
  host.lastConnectedAt = new Date().toISOString();
  saveStore(hosts);
  return withSavedSecret(host);
}

export function forgetSshFingerprint(id: string): boolean {
  const hosts = loadStore();
  const target = hosts.find((h) => h.id === id);
  if (!target) return false;
  target.fingerprint = undefined;
  saveStore(hosts);
  invalidateSshHostPool(id);
  return true;
}

export async function testSshHostConnection(hostId: string): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
  usedJumpHost: boolean;
}> {
  const host = getSshHost(hostId);
  if (!host) return { ok: false, latencyMs: 0, message: 'SSH 主机不存在。', usedJumpHost: false };
  const started = Date.now();
  try {
    await acquireSharedSshClient(hostId);
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: 'SSH 连接成功。',
      usedJumpHost: Boolean(host.jumpHostId),
    };
  } catch (err: any) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err?.message ?? String(err),
      usedJumpHost: Boolean(host.jumpHostId),
    };
  }
}

function expandHome(input: string): string {
  if (input.startsWith('~')) return join(homedir(), input.slice(1).replace(/^[\\/]/, ''));
  return input;
}

function fingerprintOf(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

/** 把浏览器 WebSocket 桥接到 SSH Shell。 */
export function handleSshWebSocket(ws: WebSocket, hostId: string): void {
  const send = (message: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const host = getSshHost(hostId);
  if (!host) {
    send({ type: 'error', message: `SSH 主机不存在：${hostId}` });
    ws.close();
    return;
  }
  send({ type: 'ready', auth: host.auth, hasSavedSecret: hasHostSecret(host.id, secretKindOf(host)) });

  let started = false;
  let conn: InstanceType<typeof SshClient> | null = null;
  let stream: any = null;
  let sftp: SFTPWrapper | null = null;
  let connectionClosed = false;
  let jumpClose: (() => void) | null = null;
  const cleanupJump = () => {
    try {
      jumpClose?.();
    } catch {
      /* ignore */
    }
    jumpClose = null;
  };
  const activeTransfers = new Map<string, { cancelled: boolean }>();
  let mismatch = false;
  let pendingFingerprint = '';
  const authTimer = setTimeout(() => {
    if (!started) {
      send({ type: 'error', message: '等待认证信息超时。' });
      ws.close();
    }
  }, 30_000);

  const start = (message: any) => {
    started = true;
    clearTimeout(authTimer);
    const config: any = {
      host: host.host,
      port: host.port,
      username: host.username,
      readyTimeout: 20_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
    };
    const useSaved = message?.useSaved === true;
    if (host.useAgent) {
      const agent = sshAgentPath();
      if (!agent) {
        send({ type: 'error', message: '未找到系统 SSH Agent，请启动 ssh-agent 或取消使用 Agent。' });
        ws.close();
        return;
      }
      config.agent = agent;
    } else if (host.auth === 'key') {
      try {
        const file = expandHome(host.keyPath || '');
        if (!file || !existsSync(file)) throw new Error(`私钥文件不存在：${host.keyPath || '(空)'}`);
        config.privateKey = readFileSync(file);
        if (useSaved) {
          const saved = getHostSecret(host.id, 'passphrase');
          if (saved === null) throw new Error('已保存的私钥口令无法读取，请手动输入。');
          if (saved) config.passphrase = saved;
        } else if (typeof message?.passphrase === 'string' && message.passphrase) {
          config.passphrase = message.passphrase;
        }
      } catch (err: any) {
        send({ type: 'error', message: err.message ?? String(err) });
        ws.close();
        return;
      }
    } else {
      if (useSaved) {
        const saved = getHostSecret(host.id, 'password');
        if (!saved) {
          send({ type: 'error', message: '已保存的密码无法读取，请手动输入密码。' });
          ws.close();
          return;
        }
        config.password = saved;
      } else {
        if (typeof message?.password !== 'string' || !message.password) {
          send({ type: 'error', message: '请输入 SSH 密码。' });
          ws.close();
          return;
        }
        config.password = message.password;
      }
    }
    config.hostVerifier = (key: Buffer) => {
      const fp = fingerprintOf(Buffer.isBuffer(key) ? key : Buffer.from(String(key)));
      if (host.fingerprint && host.fingerprint !== fp) {
        mismatch = true;
        return false;
      }
      pendingFingerprint = fp;
      return true;
    };

    const connectTarget = () => {
      conn = new SshClient();
    conn.on('ready', () => {
      if (pendingFingerprint && host.fingerprint !== pendingFingerprint) {
        try {
          const hosts = loadStore();
          const target = hosts.find((h) => h.id === host.id);
          if (target) {
            target.fingerprint = pendingFingerprint;
            saveStore(hosts);
          }
        } catch {
          /* 指纹保存失败不影响连接 */
        }
      }
      conn!.sftp((sftpErr, client) => {
        if (sftpErr) {
          send({ type: 'sftp:error', reqId: null, message: `SFTP 子系统不可用：${sftpErr.message}` });
          return;
        }
        sftp = client;
        send({ type: 'sftp:ready' });
      });
      conn!.shell({ term: 'xterm-256color', cols: 120, rows: 30 }, (err, s) => {
        if (err) {
          send({ type: 'error', message: `打开 Shell 失败：${err.message}` });
          ws.close();
          return;
        }
        stream = s;
        send({ type: 'connected' });
        s.on('data', (chunk: Buffer) => send({ type: 'data', data: chunk.toString('utf8') }));
        s.on('close', () => {
          send({ type: 'exit', clean: !connectionClosed });
          if (ws.readyState === ws.OPEN) ws.close();
        });
        s.on('error', (err: Error) => {
          send({ type: 'error', message: err.message });
          ws.close();
        });
      });
    });
    conn.on('error', (err: Error) => {
      send({
        type: 'error',
        message: mismatch ? '主机密钥指纹与上次记录不一致，已拒绝连接（可在该主机设置里清除指纹后重连）。' : err.message ?? String(err),
      });
      if (ws.readyState === ws.OPEN) ws.close();
    });
    conn.on('close', () => {
      connectionClosed = true;
      cleanupJump();
      if (ws.readyState === ws.OPEN) ws.close();
    });
    conn.connect(config);
    };
    const jumpHostId = host.jumpHostId;
    if (jumpHostId) {
      void (async () => {
        try {
          const jump = await openJumpChain(jumpHostId);
          jumpClose = jump.close;
          config.sock = await forwardSshStream(jump.client, host.host, host.port);
          connectTarget();
        } catch (err: any) {
          cleanupJump();
          send({ type: 'error', message: err?.message ?? String(err) });
          if (ws.readyState === ws.OPEN) ws.close();
        }
      })();
    } else {
      connectTarget();
    }
  };

  const handleSftp = (message: any) => {
    const reqId = message.reqId ?? null;
    const ok = (data?: any) => send({ type: 'sftp:result', reqId, ...(data !== undefined ? { data } : {}) });
    const fail = (err: any) => send({ type: 'sftp:error', reqId, message: err?.message ?? String(err) });
    if (!sftp) {
      fail('SFTP 子系统尚未就绪。');
      return;
    }
    const sftpConn = sftp;
    const TRANSFER_CHUNK = 32 * 1024;
    const TRANSFER_CONCURRENCY = 64;
    const sftpOpen = (target: string, flags: string) =>
      new Promise<any>((resolve, reject) =>
        sftpConn.open(target, flags as any, (err: any, handle: any) => (err ? reject(err) : resolve(handle))),
      );
    const sftpClose = (handle: any) =>
      new Promise<void>((resolve, reject) => sftpConn.close(handle, (err: any) => (err ? reject(err) : resolve())));
    const sftpWrite = (handle: any, buffer: Buffer, offset: number, length: number, position: number) =>
      new Promise<void>((resolve, reject) =>
        sftpConn.write(handle, buffer, offset, length, position, (err: any) => (err ? reject(err) : resolve())),
      );
    const sftpRead = (handle: any, buffer: Buffer, offset: number, length: number, position: number) =>
      new Promise<number>((resolve, reject) =>
        sftpConn.read(handle, buffer, offset, length, position, (err: any, bytesRead: number) =>
          err ? reject(err) : resolve(Number(bytesRead) || 0),
        ),
      );
    const sftpStat = (target: string) =>
      new Promise<any>((resolve, reject) =>
        sftpConn.stat(target, (err: any, stats: any) => (err ? reject(err) : resolve(stats))),
      );
    const sftpUnlink = (target: string) =>
      new Promise<void>((resolve, reject) => sftpConn.unlink(target, (err: any) => (err ? reject(err) : resolve())));

    const pushFile = async (rid: number | null, localPath: string, remotePath: string, transferId: string) => {
      const active = { cancelled: false };
      if (transferId) activeTransfers.set(transferId, active);
      let localHandle: any = null;
      let remoteHandle: any = null;
      try {
        const stat = statSync(localPath);
        if (!stat.isFile()) throw new Error('本地路径不是文件。');
        const total = stat.size;
        localHandle = await fsp.open(localPath, 'r');
        remoteHandle = await sftpOpen(remotePath, 'w');
        let nextOffset = 0;
        let loaded = 0;
        let failed: any = null;
        let lastProgressAt = 0;
        const sendProgress = () => {
          const now = Date.now();
          if (now - lastProgressAt > 120 || loaded >= total) {
            lastProgressAt = now;
            send({ type: 'sftp:progress', reqId: rid, transferId, loaded, total, direction: 'upload' });
          }
        };
        const worker = async () => {
          for (;;) {
            if (active.cancelled || failed) return;
            const offset = nextOffset;
            if (offset >= total) return;
            const length = Math.min(TRANSFER_CHUNK, total - offset);
            nextOffset += length;
            const buffer = Buffer.allocUnsafe(length);
            try {
              let read = 0;
              while (read < length) {
                const result = await localHandle.read(buffer, read, length - read, offset + read);
                if (!result.bytesRead) throw new Error('本地文件读取结束。');
                read += result.bytesRead;
              }
              if (active.cancelled) return;
              await sftpWrite(remoteHandle, buffer, 0, length, offset);
              loaded += length;
              sendProgress();
            } catch (err) {
              failed = err;
              return;
            }
          }
        };
        await Promise.all(Array.from({ length: TRANSFER_CONCURRENCY }, () => worker()));
        if (active.cancelled) throw new Error('传输已取消');
        if (failed) throw failed;
        await sftpClose(remoteHandle);
        remoteHandle = null;
        await localHandle.close();
        localHandle = null;
        ok({ size: total, path: remotePath });
      } catch (err: any) {
        try {
          await localHandle?.close();
        } catch {
          /* ignore */
        }
        try {
          if (remoteHandle) await sftpClose(remoteHandle);
        } catch {
          /* ignore */
        }
        if (active.cancelled) {
          try {
            await sftpUnlink(remotePath);
          } catch {
            /* ignore */
          }
          fail('传输已取消');
        } else {
          fail(err);
        }
      } finally {
        if (transferId) activeTransfers.delete(transferId);
      }
    };

    const pullFile = async (rid: number | null, remotePath: string, localPath: string, transferId: string) => {
      const active = { cancelled: false };
      if (transferId) activeTransfers.set(transferId, active);
      let localHandle: any = null;
      let remoteHandle: any = null;
      try {
        const stats = await sftpStat(remotePath);
        const total = Number(stats?.size ?? 0);
        remoteHandle = await sftpOpen(remotePath, 'r');
        localHandle = await fsp.open(localPath, 'w');
        let nextOffset = 0;
        let loaded = 0;
        let failed: any = null;
        let lastProgressAt = 0;
        const sendProgress = () => {
          const now = Date.now();
          if (now - lastProgressAt > 120 || loaded >= total) {
            lastProgressAt = now;
            send({ type: 'sftp:progress', reqId: rid, transferId, loaded, total, direction: 'download' });
          }
        };
        const worker = async () => {
          for (;;) {
            if (active.cancelled || failed) return;
            const offset = nextOffset;
            if (offset >= total) return;
            const length = Math.min(TRANSFER_CHUNK, total - offset);
            nextOffset += length;
            const buffer = Buffer.allocUnsafe(length);
            try {
              let read = 0;
              while (read < length) {
                const bytesRead = await sftpRead(remoteHandle, buffer, read, length - read, offset + read);
                if (!bytesRead) break;
                read += bytesRead;
              }
              if (!read) continue;
              await localHandle.write(buffer, 0, read, offset);
              loaded += read;
              sendProgress();
            } catch (err) {
              failed = err;
              return;
            }
          }
        };
        await Promise.all(Array.from({ length: TRANSFER_CONCURRENCY }, () => worker()));
        if (active.cancelled) throw new Error('传输已取消');
        if (failed) throw failed;
        await sftpClose(remoteHandle);
        remoteHandle = null;
        await localHandle.close();
        localHandle = null;
        ok({ size: total, path: localPath });
      } catch (err: any) {
        try {
          await localHandle?.close();
        } catch {
          /* ignore */
        }
        try {
          if (remoteHandle) await sftpClose(remoteHandle);
        } catch {
          /* ignore */
        }
        if (active.cancelled) {
          try {
            await fsp.unlink(localPath);
          } catch {
            /* ignore */
          }
          fail('传输已取消');
        } else {
          fail(err);
        }
      } finally {
        if (transferId) activeTransfers.delete(transferId);
      }
    };
    const path = typeof message.path === 'string' ? message.path : '';
    switch (message.type) {
      case 'sftp:realpath': {
        sftp.realpath(path || '.', (err: any, abs: string) => (err ? fail(err) : ok(abs)));
        break;
      }
      case 'sftp:list': {
        sftp.readdir(path || '.', (err: any, list: any[]) => {
          if (err) return fail(err);
          const entries = (list ?? []).map((entry: any) => {
            const mode = entry.attrs?.mode ?? 0;
            const type = mode & 0o170000;
            return {
              name: entry.filename,
              longname: entry.longname,
              size: entry.attrs?.size ?? 0,
              mtime: entry.attrs?.mtime ?? 0,
              mode,
              isDir: type === 0o040000,
              isLink: type === 0o120000,
            };
          });
          ok(entries);
        });
        break;
      }
      case 'sftp:mkdir': {
        if (!path) return fail('缺少目录路径。');
        sftp.mkdir(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:rmdir': {
        if (!path) return fail('缺少目录路径。');
        sftp.rmdir(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:unlink': {
        if (!path) return fail('缺少文件路径。');
        sftp.unlink(path, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:rename': {
        const from = typeof message.from === 'string' ? message.from : path;
        const to = typeof message.to === 'string' ? message.to : '';
        if (!from || !to) return fail('缺少重命名路径。');
        sftp.rename(from, to, (err: any) => (err ? fail(err) : ok()));
        break;
      }
      case 'sftp:download': {
        if (!path) return fail('缺少文件路径。');
        sftp.stat(path, (statErr: any, stats: any) => {
          if (statErr) return fail(statErr);
          if ((stats.size ?? 0) > 30 * 1024 * 1024) return fail('文件超过 30MB，请用命令行工具下载。');
          sftp!.readFile(path, (readErr: any, data: Buffer) => {
            if (readErr) return fail(readErr);
            ok({ name: path.split('/').filter(Boolean).pop() ?? path, size: data.length, data: data.toString('base64') });
          });
        });
        break;
      }
      case 'sftp:upload': {
        if (!path) return fail('缺少目标路径。');
        const data = Buffer.from(String(message.data ?? ''), 'base64');
        if (data.length > 30 * 1024 * 1024) return fail('文件超过 30MB，请用命令行工具上传。');
        sftp.writeFile(path, data, (err: any) => (err ? fail(err) : ok({ size: data.length })));
        break;
      }
      case 'sftp:write': {
        if (!path) return fail('缺少文件路径。');
        const data = Buffer.from(String(message.data ?? ''), 'utf8');
        sftp.writeFile(path, data, (err: any) => (err ? fail(err) : ok({ size: data.length })));
        break;
      }
      case 'sftp:push': {
        const localPath = typeof message.localPath === 'string' ? message.localPath : '';
        const remotePath = typeof message.remotePath === 'string' ? message.remotePath : '';
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        if (!localPath || !remotePath) {
          fail('缺少本地或远程文件路径。');
          break;
        }
        void pushFile(reqId, localPath, remotePath, transferId);
        break;
      }
      case 'sftp:pull': {
        const localPath = typeof message.localPath === 'string' ? message.localPath : '';
        const remotePath = typeof message.remotePath === 'string' ? message.remotePath : '';
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        if (!localPath || !remotePath) {
          fail('缺少本地或远程文件路径。');
          break;
        }
        void pullFile(reqId, remotePath, localPath, transferId);
        break;
      }
      case 'sftp:cancel': {
        const transferId = typeof message.transferId === 'string' ? message.transferId : '';
        const active = transferId ? activeTransfers.get(transferId) : undefined;
        if (active) active.cancelled = true;
        ok({ cancelled: Boolean(active) });
        break;
      }
      default:
        fail(`不支持的 SFTP 操作：${message.type}`);
    }
  };

  // AI 命令通过独立的非交互 exec 通道执行：拿到干净的 stdout/stderr 与退出码，不污染交互终端
  const handleAiExec = (message: any) => {
    const reqId = message.reqId ?? null;
    const command = typeof message.command === 'string' ? message.command : '';
    const timeoutMs = Math.max(1000, Math.min(300_000, Number(message.timeoutMs) || 60_000));
    const replyError = (error: string) =>
      send({ type: 'ai:exec:result', reqId, ok: false, error, output: '', exitCode: null, timedOut: false });
    if (!conn) return replyError('SSH 连接未就绪。');
    if (!command.trim()) return replyError('命令为空。');
    conn.exec(command, { pty: false }, (err: any, stream: any) => {
      if (err) return replyError(err?.message ?? String(err));
      let stdout = '';
      let stderr = '';
      let exitCode: number | null = null;
      let timedOut = false;
      let finished = false;
      let timer: NodeJS.Timeout | null = null;
      const append = (current: string, chunk: Buffer) => (current + chunk.toString('utf8')).slice(-300_000);
      const finish = () => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        try {
          stream.close();
        } catch {
          /* ignore */
        }
        const combined = `${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}`.trim();
        send({ type: 'ai:exec:result', reqId, ok: true, output: combined, exitCode, timedOut });
      };
      stream.on('data', (chunk: Buffer) => {
        stdout = append(stdout, chunk);
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        stderr = append(stderr, chunk);
      });
      stream.on('exit', (code: number | null) => {
        if (typeof code === 'number') exitCode = code;
      });
      stream.on('close', finish);
      stream.on('error', (streamErr: Error) => {
        stderr = append(stderr, Buffer.from(`\n[error] ${streamErr.message}`));
        finish();
      });
      timer = setTimeout(() => {
        timedOut = true;
        try {
          stream.signal('INT');
        } catch {
          /* ignore */
        }
        setTimeout(() => {
          try {
            stream.close();
          } catch {
            /* ignore */
          }
          finish();
        }, 1500);
      }, timeoutMs);
    });
  };

  ws.on('message', (raw) => {
    let message: any;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!started) {
      if (message?.type === 'auth') start(message);
      return;
    }
    if (message?.type === 'ai:exec') {
      handleAiExec(message);
      return;
    }
    if (typeof message?.type === 'string' && message.type.startsWith('sftp:')) {
      handleSftp(message);
      return;
    }
    if (!stream) return;
    if (message?.type === 'input' && typeof message.data === 'string') {
      stream.write(message.data);
    } else if (message?.type === 'resize') {
      const cols = Math.max(20, Math.min(400, Number(message.cols) || 120));
      const rows = Math.max(5, Math.min(200, Number(message.rows) || 30));
      try {
        stream.setWindow(rows, cols, 0, 0);
      } catch {
        /* ignore */
      }
    } else if (message?.type === 'disconnect') {
      try {
        conn?.end();
      } catch {
        /* ignore */
      }
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
  });
  ws.on('close', () => {
    clearTimeout(authTimer);
    try {
      sftp?.end();
    } catch {
      /* ignore */
    }
    try {
      stream?.end?.();
    } catch {
      /* ignore */
    }
    try {
      conn?.end();
    } catch {
      /* ignore */
    }
    cleanupJump();
  });
}

export interface SshExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

type SharedSshClient = InstanceType<typeof SshClient>;

interface SharedSshClientEntry {
  client: SharedSshClient;
  lastUsed: number;
  jumpClose?: () => void;
}

const sharedSshClients = new Map<string, SharedSshClientEntry>();
const pendingSshClients = new Map<string, Promise<SharedSshClient>>();

function buildSharedSshConfig(host: SshHost): { config: any; mismatch: () => boolean } {
  const config: any = {
    host: host.host,
    port: host.port,
    username: host.username,
    readyTimeout: 15_000,
    keepaliveInterval: 15_000,
    keepaliveCountMax: 3,
  };
  if (host.useAgent) {
    const agent = sshAgentPath();
    if (!agent) throw new Error('未找到系统 SSH Agent，请启动 ssh-agent 或取消使用 Agent。');
    config.agent = agent;
  } else if (host.auth === 'key') {
    const file = expandHome(host.keyPath || '');
    if (!file || !existsSync(file)) throw new Error(`私钥文件不存在：${host.keyPath || '(空)'}`);
    config.privateKey = readFileSync(file);
    const saved = getHostSecret(host.id, 'passphrase');
    if (saved) config.passphrase = saved;
  } else {
    const saved = getHostSecret(host.id, 'password');
    if (!saved) throw new Error('该 SSH 主机没有保存密码。请先在连接模块编辑主机并保存密码后再使用此功能。');
    config.password = saved;
  }
  let mismatch = false;
  config.hostVerifier = (key: Buffer) => {
    const fp = fingerprintOf(Buffer.isBuffer(key) ? key : Buffer.from(String(key)));
    if (host.fingerprint && host.fingerprint !== fp) {
      mismatch = true;
      return false;
    }
    return true;
  };
  return { config, mismatch: () => mismatch };
}

function connectSshClient(config: any, mismatch: () => boolean): Promise<SharedSshClient> {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        conn.end();
      } catch {
        /* ignore */
      }
      reject(new Error('SSH 连接超时。'));
    }, 20_000);
    conn.on('ready', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(conn);
    });
    conn.on('error', (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(mismatch()
        ? '主机密钥指纹与上次记录不一致，已拒绝连接。请在 SSH 主机设置里清除指纹后重连。'
        : err?.message ?? String(err)));
    });
    conn.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('SSH 连接提前关闭。'));
    });
    conn.connect(config);
  });
}

function forwardSshStream(client: SharedSshClient, host: string, port: number): Promise<any> {
  return new Promise((resolve, reject) => {
    client.forwardOut('127.0.0.1', 0, host, port, (err, stream) => {
      if (err) reject(new Error(`打开跳板机转发失败：${err.message}`));
      else resolve(stream);
    });
  });
}

async function openJumpChain(hostId: string, visited = new Set<string>()): Promise<{ client: SharedSshClient; close: () => void }> {
  const jump = getSshHost(hostId);
  if (!jump) throw new Error('跳板机不存在。');
  if (visited.has(jump.id)) throw new Error('跳板机配置存在循环引用。');
  const nextVisited = new Set(visited);
  nextVisited.add(jump.id);
  const built = buildSharedSshConfig(jump);
  let parent: { client: SharedSshClient; close: () => void } | null = null;
  try {
    if (jump.jumpHostId) {
      parent = await openJumpChain(jump.jumpHostId, nextVisited);
      built.config.sock = await forwardSshStream(parent.client, jump.host, jump.port);
    }
    const client = await connectSshClient(built.config, built.mismatch);
    return {
      client,
      close: () => {
        try {
          client.end();
        } catch {
          /* ignore */
        }
        parent?.close();
      },
    };
  } catch (err) {
    parent?.close();
    throw err;
  }
}

/** SSH 主机配置发生变化时，关闭并清除 KVM 共用的 SSH 连接。 */
export function invalidateSshHostPool(hostId: string): void {
  const entry = sharedSshClients.get(hostId);
  if (entry) {
    sharedSshClients.delete(hostId);
    try {
      entry.client.end();
    } catch {
      /* ignore */
    }
    try {
      entry.jumpClose?.();
    } catch {
      /* ignore */
    }
  }
}

export function acquireSharedSshClient(hostId: string): Promise<SharedSshClient> {
  const cached = sharedSshClients.get(hostId);
  if (cached?.client) {
    cached.lastUsed = Date.now();
    return Promise.resolve(cached.client);
  }
  const pending = pendingSshClients.get(hostId);
  if (pending) return pending;

  const host = getSshHost(hostId);
  if (!host) return Promise.reject(new Error(`SSH 主机不存在：${hostId}`));
  const promise = (async () => {
    let jump: { client: SharedSshClient; close: () => void } | null = null;
    try {
      const built = buildSharedSshConfig(host);
      if (host.jumpHostId) {
        jump = await openJumpChain(host.jumpHostId);
        built.config.sock = await forwardSshStream(jump.client, host.host, host.port);
      }
      const conn = await connectSshClient(built.config, built.mismatch);
      const removeCurrent = () => {
        const current = sharedSshClients.get(hostId);
        if (current?.client !== conn) return;
        sharedSshClients.delete(hostId);
        try {
          current.jumpClose?.();
        } catch {
          /* ignore */
        }
      };
      conn.on('close', removeCurrent);
      conn.on('error', removeCurrent);
      sharedSshClients.set(hostId, { client: conn, lastUsed: Date.now(), jumpClose: jump?.close });
      return conn;
    } catch (err) {
      try {
        jump?.close();
      } catch {
        /* ignore */
      }
      throw err;
    }
  })();
  pendingSshClients.set(hostId, promise);
  const cleanup = () => {
    if (pendingSshClients.get(hostId) === promise) pendingSshClients.delete(hostId);
  };
  void promise.then(cleanup, cleanup);
  return promise;
}

/**
 * 通过已保存的 SSH 主机配置执行一条非交互命令。
 * 同一台主机复用一条 SSH 连接，KVM 管理不需要每次操作都重新认证。
 */
export function execSshHostCommand(hostId: string, command: string, timeoutMs = 30_000): Promise<SshExecResult> {
  return new Promise((resolve, reject) => {
    void (async () => {
      let client: SharedSshClient;
      try {
        client = await acquireSharedSshClient(hostId);
      } catch (err: any) {
        reject(new Error(err?.message ?? String(err)));
        return;
      }
      let stream: any = null;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          stream?.close();
        } catch {
          /* ignore */
        }
        fn();
      };
      const timer = setTimeout(() => {
        invalidateSshHostPool(hostId);
        finish(() => reject(new Error('SSH 命令执行超时。')));
      }, timeoutMs);
      client.exec(command, (err, channel) => {
        if (err) {
          invalidateSshHostPool(hostId);
          finish(() => reject(new Error(`执行 SSH 命令失败：${err.message}`)));
          return;
        }
        stream = channel;
        let stdout = '';
        let stderr = '';
        channel.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        channel.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        channel.on('error', (streamErr: Error) => {
          finish(() => reject(new Error(streamErr.message)));
        });
        channel.on('close', (code: number | null) => {
          const entry = sharedSshClients.get(hostId);
          if (entry) entry.lastUsed = Date.now();
          finish(() => resolve({ stdout, stderr, code }));
        });
      });
    })().catch((err) => reject(new Error(err?.message ?? String(err))));
  });
}

export interface SshCommandStreamHandle {
  cancel: () => void;
}

/**
 * 流式执行 SSH 命令，用于 qemu-img 转换进度等需要实时输出的场景。
 * 连接仍复用同一主机的共享 SSH 连接。
 */
export function streamSshHostCommand(
  hostId: string,
  command: string,
  handlers: {
    onData?: (chunk: string) => void;
    onClose?: (code: number | null, error?: Error) => void;
  },
  timeoutMs = 12 * 60 * 60 * 1000,
): SshCommandStreamHandle {
  let stream: any = null;
  let cancelled = false;
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  const finish = (code: number | null, error?: Error) => {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    handlers.onClose?.(code, error);
  };
  const handle: SshCommandStreamHandle = {
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      try {
        stream?.signal?.('INT');
      } catch {
        /* ignore */
      }
      try {
        stream?.close();
      } catch {
        /* ignore */
      }
      finish(null, new Error('cancelled'));
    },
  };
  void (async () => {
    let client: SharedSshClient;
    try {
      client = await acquireSharedSshClient(hostId);
    } catch (err: any) {
      finish(null, new Error(err?.message ?? String(err)));
      return;
    }
    if (cancelled) {
      finish(null, new Error('cancelled'));
      return;
    }
    timer = setTimeout(() => {
      invalidateSshHostPool(hostId);
      finish(null, new Error('SSH 命令执行超时。'));
    }, timeoutMs);
    client.exec(command, (err, channel) => {
      if (err) {
        invalidateSshHostPool(hostId);
        finish(null, new Error(`执行 SSH 命令失败：${err.message}`));
        return;
      }
      if (cancelled) {
        try {
          channel.close();
        } catch {
          /* ignore */
        }
        finish(null, new Error('cancelled'));
        return;
      }
      stream = channel;
      channel.on('data', (chunk: Buffer) => handlers.onData?.(chunk.toString('utf8')));
      channel.stderr.on('data', (chunk: Buffer) => handlers.onData?.(chunk.toString('utf8')));
      channel.on('error', (streamErr: Error) => finish(null, new Error(streamErr.message)));
      channel.on('close', (code: number | null) => finish(code));
    });
  })().catch((err) => finish(null, new Error(err?.message ?? String(err))));
  return handle;
}

export interface SshForwardConnection {
  stream: any;
  close: () => void;
}

/**
 * 通过已保存的 SSH 主机打开一个到远端地址的 TCP 转发通道。
 * 复用同一主机的 SSH 长连接，供 KVM VNC 控制台使用。
 */
export function openSshHostForward(
  hostId: string,
  remoteHost: string,
  remotePort: number,
  timeoutMs = 20_000,
): Promise<SshForwardConnection> {
  return new Promise((resolve, reject) => {
    void (async () => {
      let client: SharedSshClient;
      try {
        client = await acquireSharedSshClient(hostId);
      } catch (err: any) {
        reject(new Error(err?.message ?? String(err)));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('SSH 转发连接超时。'));
      }, timeoutMs);
      client.forwardOut('127.0.0.1', 0, remoteHost, remotePort, (err, stream) => {
        if (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          invalidateSshHostPool(hostId);
          reject(new Error(`打开转发失败：${err.message}`));
          return;
        }
        if (settled) {
          try {
            stream.close();
          } catch {
            /* ignore */
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        const entry = sharedSshClients.get(hostId);
        if (entry) entry.lastUsed = Date.now();
        resolve({
          stream,
          close: () => {
            try {
              stream.close();
            } catch {
              /* ignore */
            }
            const current = sharedSshClients.get(hostId);
            if (current) current.lastUsed = Date.now();
          },
        });
      });
    })().catch((err) => reject(new Error(err?.message ?? String(err))));
  });
}
