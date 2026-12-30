export interface ResourceDef {
  key: string;
  label: string;
  apiVersion: string;
  kind: string;
  plural: string;
  namespaced: boolean;
  category: 'workloads' | 'network' | 'config' | 'storage' | 'cluster' | 'custom';
  scalable?: boolean;
  restartable?: boolean;
}

export interface ClusterInfo {
  id: string;
  name: string;
  server: string;
  currentContext: string;
  contexts: Array<{ name: string; cluster: string; user: string; namespace: string }>;
}

export interface Meta {
  connected: boolean;
  demo: boolean;
  readOnly: boolean;
  activeClusterId: string | null;
  clusters: ClusterInfo[];
  contexts: Array<{ name: string; cluster: string; user: string; namespace: string }>;
  currentContext: string;
  server: string;
}

export interface ConnectResult extends Meta {
  probe: { ok: boolean; namespaces?: number; error?: string };
}

export interface MetricsResult {
  available: boolean;
  error?: string;
  nodes: any[];
  pods: any[];
}

export interface PortForwardInfo {
  id: string;
  namespace: string;
  pod: string;
  service?: string;
  targetPort: number;
  localPort: number;
  localUrl: string;
}

export interface HelmRelease {
  name: string;
  namespace: string;
  version: number;
  status: string;
  chart: string;
  chartVersion: string;
  appVersion: string;
  updated: string;
  description?: string;
}

export interface SecurityFinding {
  id: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  resourceKind: string;
  namespace?: string;
  name: string;
  message: string;
  recommendation?: string;
}

export interface SerialPortInfo {
  path: string;
  manufacturer: string;
  serialNumber: string;
  vendorId: string;
  productId: string;
}

export interface AccessResult {
  context: string;
  cluster: string;
  user: string;
  namespace: string;
  server: string;
  checks: Array<{ name: string; ok: boolean; detail?: string; error?: string }>;
}

export interface RestoreResult {
  results: Array<{ kind: string; name: string; namespace?: string; action: 'created' | 'replaced' | 'skipped' | 'failed'; error?: string }>;
  summary: { total: number; created: number; replaced: number; skipped: number; failed: number; dryRun: boolean };
}

export interface BackupOptions {
  namespaces?: '*' | string[];
  includeSecrets?: boolean;
  includeCustom?: boolean;
  includeStorage?: boolean;
  includeSystem?: boolean;
}

export interface SshHost {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
    auth: 'password' | 'key';
    group?: string;
    icon?: string;
    favorite?: boolean;
    tags?: string[];
    notes?: string;
    lastConnectedAt?: string;
  keyPath?: string;
  jumpHostId?: string;
  useAgent?: boolean;
  fingerprint?: string;
  hasSavedSecret?: boolean;
  updatedAt?: string;
}

export interface KvmVm {
  name: string;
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

export interface LocalSearchStatus {
  supported: boolean;
  running: boolean;
  indexing: boolean;
  indexedCount: number;
  roots: string[];
  indexFile: string;
  indexUpdatedAt: string | null;
  error?: string;
}

export interface LocalSearchResult {
  path: string;
  name: string;
  size: number;
  modified: string;
  isDirectory: boolean;
  extension: string;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseUrl: string;
  downloadUrl: string;
  sha256?: string;
  notes: string;
  publishedAt: string;
}

export interface LocalRoot {
  name: string;
  path: string;
  kind: string;
}

export interface LocalEntry {
  name: string;
  path: string;
  isDir: boolean;
  isLink: boolean;
  size: number;
  mtime: number;
}

export interface AiConfig {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  secureStorage: boolean;
  providers?: AiProviderConfig[];
  activeProviderId?: string;
  activeModelId?: string;
}

export interface AiModelConfig {
  id: string;
  name: string;
  enabled: boolean;
}

export interface AiProviderConfig {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  hasApiKey: boolean;
  models: AiModelConfig[];
}

export interface AiProviderInput {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  apiKey?: string;
  clearApiKey?: boolean;
  models: AiModelConfig[];
}

export interface AiConfigPayload {
  providers?: AiProviderInput[];
  activeProviderId?: string;
  activeModelId?: string;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

export interface AiToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: AiToolCall[];
  tool_call_id?: string;
}

const params = new URLSearchParams(location.search);
const urlToken = params.get('token');
if (urlToken) localStorage.setItem('k8s-console-token', urlToken);
const TOKEN = urlToken ?? localStorage.getItem('k8s-console-token') ?? '';

function withToken(path: string): string {
  if (!TOKEN) return path;
  return path + (path.includes('?') ? '&' : '?') + `token=${encodeURIComponent(TOKEN)}`;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (TOKEN) headers.authorization = `Bearer ${TOKEN}`;
  if (init.body) headers['content-type'] = 'application/json';
  const res = await fetch(path, { ...init, headers });
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      message = JSON.parse(text).error ?? text;
    } catch {
      /* keep raw text */
    }
    throw new Error(message || `${res.status} ${res.statusText}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export const api = {
  meta: () => request<Meta>('/api/meta'),
  connectKubeconfig: (payload: { name?: string; path?: string; content?: string }) =>
    request<ConnectResult>('/api/kubeconfig', { method: 'POST', body: JSON.stringify(payload) }),
  activateCluster: (id: string) => request<Meta>(`/api/clusters/${encodeURIComponent(id)}/activate`, { method: 'POST', body: '{}' }),
  removeCluster: (id: string) => request<Meta>(`/api/clusters/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  renameCluster: (id: string, name: string) =>
    request<Meta>(`/api/clusters/${encodeURIComponent(id)}/rename`, { method: 'POST', body: JSON.stringify({ name }) }),
  catalog: () => request<{ resources: ResourceDef[] }>('/api/catalog'),
  crds: () => request<{ resources: ResourceDef[] }>('/api/crds'),
  metrics: () => request<MetricsResult>('/api/metrics'),
  portForwards: () => request<{ items: PortForwardInfo[] }>('/api/portforward'),
  helmReleases: () => request<{ items: HelmRelease[]; error?: string }>('/api/helm/releases'),
  securityScan: () => request<{ findings: SecurityFinding[] }>('/api/security/scan'),
  localSearchStatus: () => request<LocalSearchStatus>('/api/local-search/status'),
  startLocalSearchIndex: () => request<LocalSearchStatus>('/api/local-search/start', { method: 'POST' }),
  localSearch: (query: string, limit = 100, path = '') =>
      request<{ results: LocalSearchResult[]; count: number; query: string; source: 'native' }>(
        `/api/local-search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}&path=${encodeURIComponent(path)}`,
      ),
    kvmVms: (hostId: string) =>
      request<{ vms: KvmVm[] }>(`/api/kvm/vms?hostId=${encodeURIComponent(hostId)}`),
    kvmVm: (hostId: string, name: string) =>
      request<KvmVmDetail>(`/api/kvm/vm?hostId=${encodeURIComponent(hostId)}&name=${encodeURIComponent(name)}`),
    kvmAction: (payload: { hostId: string; name: string; action: string }) =>
      request<{ message: string }>('/api/kvm/action', { method: 'POST', body: JSON.stringify(payload) }),
    kvmSnapshot: (payload: { hostId: string; name: string; action: 'create' | 'revert' | 'delete'; snapshot: string; description?: string }) =>
      request<{ message: string }>('/api/kvm/snapshot', { method: 'POST', body: JSON.stringify(payload) }),
    kvmAutostart: (payload: { hostId: string; name: string; autostart: boolean }) =>
      request<{ message: string }>('/api/kvm/autostart', { method: 'POST', body: JSON.stringify(payload) }),
    kvmUpdateConfig: (payload: { hostId: string; name: string; vcpus?: number; memoryKb?: number }) =>
      request<{ message: string }>('/api/kvm/config', { method: 'POST', body: JSON.stringify(payload) }),
    kvmConvertDisk: (payload: {
      hostId: string;
      name?: string;
      disk: string;
      targetFormat: string;
      targetPath?: string;
    }) =>
      request<KvmConvertJob>('/api/kvm/disk-convert', { method: 'POST', body: JSON.stringify(payload) }),
    kvmConvertJob: (id: string) =>
      request<KvmConvertJob>(`/api/kvm/disk-convert/job?id=${encodeURIComponent(id)}`),
    kvmCancelConvertJob: (id: string) =>
      request<KvmConvertJob>('/api/kvm/disk-convert/cancel', {
        method: 'POST',
        body: JSON.stringify({ id }),
      }),
  addPortForward: (payload: {
    namespace: string;
    pod?: string;
    targetPort?: number;
    service?: string;
    servicePort?: number;
    localPort?: number;
  }) =>
    request<PortForwardInfo>('/api/portforward', { method: 'POST', body: JSON.stringify(payload) }),
  removePortForward: (id: string) =>
    request<{ stopped: string }>(`/api/portforward/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  access: () => request<AccessResult>('/api/access'),
  backup: (payload: BackupOptions, format: 'json' | 'yaml' = 'json'): Promise<any> => {
    if (format === 'yaml') {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (TOKEN) headers.authorization = `Bearer ${TOKEN}`;
      return fetch('/api/backup', { method: 'POST', headers, body: JSON.stringify({ ...payload, format: 'yaml' }) }).then(async (res) => {
        if (!res.ok) throw new Error(await res.text());
        return res.text();
      });
    }
    return request<any>('/api/backup', { method: 'POST', body: JSON.stringify({ ...payload, format: 'json' }) });
  },
  restore: (payload: { content: string; mode: 'apply' | 'skip'; dryRun: boolean }) =>
    request<RestoreResult>('/api/restore', { method: 'POST', body: JSON.stringify(payload) }),
  sshHosts: () => request<{ hosts: SshHost[]; folders?: string[]; secureStorage?: boolean }>('/api/ssh/hosts'),
  sshTest: (hostId: string) =>
    request<{ ok: boolean; latencyMs: number; message: string; usedJumpHost: boolean }>(
      '/api/ssh/test',
      { method: 'POST', body: JSON.stringify({ hostId }) },
    ),
  sshKeys: () => request<{ keys: Array<{ name: string; path: string; type: string }> }>('/api/ssh/keys'),
  sshExportConfig: (password: string) =>
    request<{ format: string; version: number; kdf: string; salt: string; iv: string; tag: string; data: string }>(
      '/api/ssh/config/export',
      { method: 'POST', body: JSON.stringify({ password }) },
    ),
  sshImportConfig: (password: string, envelope: unknown) =>
    request<{ hosts: number; folders: number }>(
      '/api/ssh/config/import',
      { method: 'POST', body: JSON.stringify({ password, envelope }) },
    ),
  sshImportOpenSsh: () =>
    request<{ imported: number; skipped: number; path: string }>(
      '/api/ssh/config/import-openssh',
      { method: 'POST', body: '{}' },
    ),
      touchSshHost: (id: string) =>
        request<{ host: SshHost }>(`/api/ssh/hosts/${encodeURIComponent(id)}/touch`, { method: 'POST', body: '{}' }),
      connectionSecret: (id: string) =>
        request<{ id: string; available: boolean; hasSecret: boolean; value: string | null }>(
          `/api/connection-secret?id=${encodeURIComponent(id)}`,
        ),
      updateCheck: (force = false) => request<UpdateInfo>(`/api/update/check?force=${force ? '1' : '0'}`),
      saveConnectionSecret: (id: string, value: string) =>
        request<{ id: string; available: boolean; hasSecret: boolean; value: null }>('/api/connection-secret', {
          method: 'POST',
          body: JSON.stringify({ id, value }),
        }),
    localRoots: () => request<{ roots: LocalRoot[] }>('/api/sftp/local/roots'),
    localList: (path: string) =>
      request<{ path: string; parent: string | null; entries: LocalEntry[] }>(
        `/api/sftp/local/list?path=${encodeURIComponent(path)}`,
      ),
    localRead: (path: string) =>
      request<{ name: string; size: number; data: string }>(`/api/sftp/local/read?path=${encodeURIComponent(path)}`),
    localWrite: (path: string, data: string) =>
      request<{ path: string; size: number }>('/api/sftp/local/write', {
        method: 'POST',
        body: JSON.stringify({ path, data }),
      }),
    localMkdir: (path: string) =>
      request<{ path: string }>('/api/sftp/local/mkdir', { method: 'POST', body: JSON.stringify({ path }) }),
    localRename: (from: string, to: string) =>
      request<{ path: string }>('/api/sftp/local/rename', { method: 'POST', body: JSON.stringify({ from, to }) }),
    localRemove: (path: string) =>
      request<{ path: string }>('/api/sftp/local/remove', { method: 'POST', body: JSON.stringify({ path }) }),
  sshCreateFolder: (name: string) =>
    request<{ folders: string[] }>('/api/ssh/folders', { method: 'POST', body: JSON.stringify({ name }) }),
  sshRenameFolder: (from: string, to: string) =>
    request<{ folders: string[] }>('/api/ssh/folders/rename', { method: 'POST', body: JSON.stringify({ from, to }) }),
  sshDeleteFolder: (name: string) =>
    request<{ folders: string[] }>('/api/ssh/folders/delete', { method: 'POST', body: JSON.stringify({ name }) }),
  aiConfig: () => request<AiConfig>('/api/ai/config'),
  aiSaveConfig: (payload: AiConfigPayload) =>
    request<AiConfig>('/api/ai/config', { method: 'POST', body: JSON.stringify(payload) }),
  aiChat: (payload: { messages: AiChatMessage[]; context: string; auto?: boolean; full?: boolean; providerId?: string; modelId?: string }) =>
    request<{ content: string; tool_calls?: AiToolCall[] }>('/api/ai/chat', { method: 'POST', body: JSON.stringify(payload) }),
  aiChatStream: async (
    payload: { messages: AiChatMessage[]; context: string; auto?: boolean; full?: boolean; providerId?: string; modelId?: string },
    handlers: { onDelta?: (delta: string) => void; signal?: AbortSignal } = {},
  ): Promise<{ content: string; tool_calls: AiToolCall[] }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (TOKEN) headers.authorization = `Bearer ${TOKEN}`;
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, stream: true }),
      signal: handlers.signal,
    });
    if (!res.ok) throw new Error(await res.text());
    if (!res.body) {
      const data = (await res.json()) as { content?: string; tool_calls?: AiToolCall[] };
      if (data.content) handlers.onDelta?.(data.content);
      return { content: data.content ?? '', tool_calls: data.tool_calls ?? [] };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let toolCalls: AiToolCall[] = [];
    let finished = false;
    const handleBlock = (block: string) => {
      for (const line of block.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const raw = trimmed.slice(5).trim();
        if (!raw) continue;
        let event: any;
        try {
          event = JSON.parse(raw);
        } catch {
          continue;
        }
        if (event.type === 'delta' && typeof event.content === 'string') {
          content += event.content;
          handlers.onDelta?.(event.content);
        } else if (event.type === 'error') {
          throw new Error(String(event.message ?? 'AI 流式请求失败'));
        } else if (event.type === 'done') {
          if (typeof event.content === 'string' && event.content) content = event.content;
          toolCalls = Array.isArray(event.tool_calls) ? event.tool_calls : [];
          finished = true;
        }
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        handleBlock(block);
      }
    }
    if (buffer.trim()) handleBlock(buffer);
    if (!finished && !content && !toolCalls.length) throw new Error('AI 请求没有返回内容。');
    return { content, tool_calls: toolCalls };
  },
  aiAudit: (payload: { host: string; username: string; command: string; risk: string; approved: boolean; permission?: string }) =>
    request<{ ok: boolean }>('/api/ai/audit', { method: 'POST', body: JSON.stringify(payload) }),
  saveSshHost: (
    payload: Partial<SshHost> & {
      name: string;
      host: string;
      username: string;
      auth: 'password' | 'key';
      password?: string;
      passphrase?: string;
      savePassword?: boolean;
    },
  ) =>
    request<{ host: SshHost }>('/api/ssh/hosts', { method: 'POST', body: JSON.stringify(payload) }),
  removeSshHost: (id: string) => request<{ deleted: string }>(`/api/ssh/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  forgetSshFingerprint: (id: string) =>
    request<{ ok: boolean }>(`/api/ssh/hosts/${encodeURIComponent(id)}/forget-fingerprint`, { method: 'POST', body: '{}' }),
    sshWsUrl: (hostId: string) => withToken(`/api/ssh/ws?hostId=${encodeURIComponent(hostId)}`),
    localTerminalWsUrl: () => withToken('/api/local-terminal/ws'),
    telnetWsUrl: (host: string, port: number) =>
      withToken(`/api/telnet/ws?host=${encodeURIComponent(host)}&port=${encodeURIComponent(String(port))}`),
    serialWsUrl: (path: string, baudRate: number, dataBits = 8, stopBits = 1, parity = 'none') =>
      withToken(
        `/api/serial/ws?path=${encodeURIComponent(path)}&baudRate=${encodeURIComponent(String(baudRate))}&dataBits=${dataBits}&stopBits=${stopBits}&parity=${encodeURIComponent(parity)}`,
      ),
      vncWsUrl: (host: string, port: number) =>
        withToken(`/api/vnc/ws?host=${encodeURIComponent(host)}&port=${encodeURIComponent(String(port))}`),
      kvmVncWsUrl: (hostId: string, name: string) =>
        withToken(`/api/kvm/vnc/ws?hostId=${encodeURIComponent(hostId)}&name=${encodeURIComponent(name)}`),
    sshTunnelWsUrl: () => withToken('/api/ssh-tunnel/ws'),
    serialPorts: () => request<{ ports: SerialPortInfo[] }>('/api/serial/ports'),
  namespaces: () => request<{ namespaces: string[]; default: string }>('/api/namespaces'),
  switchContext: (name: string) => request<{ currentContext: string }>('/api/context', { method: 'POST', body: JSON.stringify({ name }) }),
  list: (key: string, namespace: string, opts: { labelSelector?: string; fieldSelector?: string } = {}) => {
    const params = new URLSearchParams({ namespace });
    if (opts.labelSelector) params.set('labelSelector', opts.labelSelector);
    if (opts.fieldSelector) params.set('fieldSelector', opts.fieldSelector);
    return request<{ items: any[] }>(`/api/resources/${encodeURIComponent(key)}?${params.toString()}`);
  },
  read: (key: string, name: string, namespace: string) =>
    request<{ object: any }>(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}?namespace=${encodeURIComponent(namespace)}`),
  yaml: async (key: string, name: string, namespace: string): Promise<string> => {
    const headers: Record<string, string> = TOKEN ? { authorization: `Bearer ${TOKEN}` } : {};
    const res = await fetch(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}/yaml?namespace=${encodeURIComponent(namespace)}`, { headers });
    if (!res.ok) throw new Error(await res.text());
    return res.text();
  },
  events: (key: string, name: string, namespace: string) =>
    request<{ items: any[] }>(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}/events?namespace=${encodeURIComponent(namespace)}`),
  saveYaml: (key: string, name: string, namespace: string, yaml: string) =>
    request<{ action: string }>(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}/yaml?namespace=${encodeURIComponent(namespace)}`, {
      method: 'PUT',
      body: JSON.stringify({ yaml }),
    }),
  apply: (yaml: string) => request<{ action: string; kind?: string; name?: string }>('/api/apply', { method: 'POST', body: JSON.stringify({ yaml }) }),
  scale: (key: string, name: string, namespace: string, replicas: number) =>
    request(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}/scale?namespace=${encodeURIComponent(namespace)}`, {
      method: 'POST',
      body: JSON.stringify({ replicas }),
    }),
  restart: (key: string, name: string, namespace: string) =>
    request(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}/restart?namespace=${encodeURIComponent(namespace)}`, { method: 'POST', body: '{}' }),
  cordon: (name: string, unschedulable: boolean) =>
    request(`/api/resources/nodes/${encodeURIComponent(name)}/cordon`, { method: 'POST', body: JSON.stringify({ unschedulable }) }),
  remove: (key: string, name: string, namespace: string) =>
    request(`/api/resources/${encodeURIComponent(key)}/${encodeURIComponent(name)}?namespace=${encodeURIComponent(namespace)}`, { method: 'DELETE' }),
  watchUrl: (key: string, namespace: string) => withToken(`/api/watch?key=${encodeURIComponent(key)}&namespace=${encodeURIComponent(namespace)}`),
  logsUrl: (pod: string, namespace: string, container: string, follow: boolean, tailLines: number) =>
    withToken(
      `/api/logs?pod=${encodeURIComponent(pod)}&namespace=${encodeURIComponent(namespace)}&container=${encodeURIComponent(container)}&follow=${follow ? 1 : 0}&tailLines=${tailLines}`,
    ),
  execUrl: (pod: string, namespace: string, container: string, shell: string) =>
    withToken(
      `/api/exec?pod=${encodeURIComponent(pod)}&namespace=${encodeURIComponent(namespace)}&container=${encodeURIComponent(container)}&shell=${encodeURIComponent(shell)}`,
    ),
};
