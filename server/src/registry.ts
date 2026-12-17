// 多集群登记表：每个条目是一份独立的 kubeconfig（可含多个 context）。
// 通过路径导入的条目会写入 ~/.k8s-console/clusters.json（只存路径和名称，不存凭据），
// 下次启动自动重新加载；粘贴/浏览器选文件导入的 kubeconfig 只保存在内存里。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Cluster, type ContextInfo } from './kube.ts';

export interface ClusterEntry {
  id: string;
  name: string;
  cluster: Cluster;
  /** kubeconfig 路径（仅路径导入的条目有），用于启动时自动重新加载。 */
  path?: string;
}

export interface ClusterInfo {
  id: string;
  name: string;
  server: string;
  currentContext: string;
  contexts: ContextInfo[];
}

export function defaultStateFile(): string {
  return join(homedir(), '.k8s-console', 'clusters.json');
}

export class ClusterRegistry {
  private entries: ClusterEntry[] = [];
  private activeId: string | null = null;
  private persistFile?: string;
  /** server|context -> 用户自定义的集群显示名，改过名之后再次添加同一集群时沿用。 */
  private names = new Map<string, string>();

  constructor(persistFile?: string) {
    this.persistFile = persistFile;
  }

  get active(): Cluster | null {
    return this.entries.find((e) => e.id === this.activeId)?.cluster ?? null;
  }

  get activeEntryId(): string | null {
    return this.activeId;
  }

  add(cluster: Cluster, opts: { name?: string; path?: string } = {}): ClusterEntry {
    const nameKey = this.keyOf(cluster);
    const hostname = (() => {
      try {
        return new URL(cluster.server).hostname;
      } catch {
        return '';
      }
    })();
    const contextName = (cluster.currentContext ?? '').trim();
    // 未指定名称时：context 不是泛泛的 "default" 就用它，否则用服务器主机名，避免多个集群都叫 default。
    let name =
      (opts.name ?? '').trim() ||
      this.names.get(nameKey) ||
      (contextName && contextName !== 'default' ? contextName : hostname || contextName || 'cluster');
    const names = new Set(this.entries.map((e) => e.name));
    if (names.has(name)) {
      let i = 2;
      while (names.has(`${name} (${i})`)) i += 1;
      name = `${name} (${i})`;
    }
    const entry: ClusterEntry = { id: `c-${randomUUID().slice(0, 8)}`, name, cluster, path: opts.path };
    this.entries.push(entry);
    this.activeId = entry.id;
    this.names.set(nameKey, name);
    this.persist();
    return entry;
  }

  rename(id: string, name: string): boolean {
    const entry = this.entries.find((e) => e.id === id);
    const trimmed = name.trim();
    if (!entry || !trimmed) return false;
    entry.name = trimmed;
    this.names.set(this.keyOf(entry.cluster), trimmed);
    this.persist();
    return true;
  }

  /** 同一 server + context 视为同一个集群，避免重复添加。 */
  findExisting(server: string, context: string): ClusterInfo | undefined {
    return this.list().find((c) => c.server === server && c.currentContext === context);
  }

  activate(id: string): boolean {
    if (!this.entries.some((e) => e.id === id)) return false;
    this.activeId = id;
    return true;
  }

  remove(id: string): boolean {
    const index = this.entries.findIndex((e) => e.id === id);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    if (this.activeId === id) this.activeId = this.entries[0]?.id ?? null;
    this.persist();
    return true;
  }

  list(): ClusterInfo[] {
    return this.entries.map((e) => ({
      id: e.id,
      name: e.name,
      server: e.cluster.server,
      currentContext: e.cluster.currentContext,
      contexts: e.cluster.contexts,
    }));
  }

  /** 从状态文件加载通过路径导入的集群；失败的单条静默跳过。 */
  loadFromDisk(): number {
    if (!this.persistFile || !existsSync(this.persistFile)) return 0;
    let loaded = 0;
    try {
      const data = JSON.parse(readFileSync(this.persistFile, 'utf8'));
      if (data?.names && typeof data.names === 'object') {
        for (const [k, v] of Object.entries(data.names)) {
          if (typeof v === 'string' && v.trim()) this.names.set(k, v.trim());
        }
      }
      const items: any[] = Array.isArray(data?.clusters) ? data.clusters : [];
      for (const item of items) {
        if (!item || typeof item.path !== 'string') continue;
        try {
          const cluster = Cluster.fromOptions({ kubeconfig: item.path });
          this.entries.push({
            id: `c-${randomUUID().slice(0, 8)}`,
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : cluster.currentContext,
            cluster,
            path: item.path,
          });
          this.names.set(this.keyOf(cluster), this.entries[this.entries.length - 1].name);
          loaded += 1;
        } catch {
          /* 路径失效或 kubeconfig 不可用时跳过 */
        }
      }
      if (loaded && !this.activeId) this.activeId = this.entries[0]?.id ?? null;
    } catch {
      /* 状态文件损坏时忽略 */
    }
    return loaded;
  }

  private persist(): void {
    if (!this.persistFile) return;
    try {
      mkdirSync(dirname(this.persistFile), { recursive: true });
      const clusters = this.entries
        .filter((e) => e.path)
        .map((e) => ({ name: e.name, path: e.path }));
      const names = Object.fromEntries(this.names);
      writeFileSync(this.persistFile, JSON.stringify({ version: 1, clusters, names }, null, 2), 'utf8');
    } catch {
      /* 写状态文件失败不影响当前会话 */
    }
  }

  private keyOf(cluster: Cluster): string {
    return `${cluster.server}|${cluster.currentContext}`;
  }
}
