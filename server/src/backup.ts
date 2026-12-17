// 集群资源备份/还原：导出选定命名空间与常见资源的清单（清理集群专属字段），
// 还原时按依赖顺序逐个应用；支持 JSON 归档与多文档 YAML。

import YAML from 'yaml';
import { Cluster, errorMessage, isNotFound } from './kube.ts';
import { resourceByKey, resourceByKind, type ResourceDef } from './resources.ts';

export const CRD_DEF: ResourceDef = {
  key: '__crds',
  label: 'CustomResourceDefinition',
  apiVersion: 'apiextensions.k8s.io/v1',
  kind: 'CustomResourceDefinition',
  plural: 'customresourcedefinitions',
  namespaced: false,
  category: 'custom',
};

const crdCache = new WeakMap<Cluster, { at: number; defs: ResourceDef[] }>();

export async function crdDefs(cluster: Cluster): Promise<ResourceDef[]> {
  const cached = crdCache.get(cluster);
  if (cached && Date.now() - cached.at < 60_000) return cached.defs;
  let items: any[] = [];
  try {
    items = await cluster.list(CRD_DEF, '');
  } catch {
    items = [];
  }
  const defs: ResourceDef[] = [];
  for (const crd of items) {
    const group = crd.spec?.group;
    const plural = crd.spec?.names?.plural;
    const kind = crd.spec?.names?.kind;
    const versions: any[] = crd.spec?.versions ?? [];
    const version = versions.find((v) => v.storage) ?? versions[0];
    if (!group || !plural || !kind || !version?.name) continue;
    defs.push({
      key: `crd:${group}:${plural}`,
      label: kind,
      apiVersion: `${group}/${version.name}`,
      kind,
      plural,
      namespaced: crd.spec?.scope === 'Namespaced',
      category: 'custom',
    });
  }
  defs.sort((a, b) => a.label.localeCompare(b.label) || a.apiVersion.localeCompare(b.apiVersion));
  crdCache.set(cluster, { at: Date.now(), defs });
  return defs;
}

export interface BackupOptions {
  namespaces: string[] | '*';
  includeSecrets: boolean;
  includeCustom: boolean;
  includeStorage: boolean;
  includeSystem: boolean;
  format: 'json' | 'yaml';
}

export interface BackupArchive {
  format: 'k8s-console-backup';
  version: 1;
  exportedAt: string;
  context: string;
  server: string;
  options: Omit<BackupOptions, 'format'>;
  items: any[];
}

const SYSTEM_NAMESPACES = new Set(['kube-system', 'kube-public', 'kube-node-lease']);
const NAMESPACED_KEYS = ['deployments', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'services', 'ingresses', 'configmaps', 'secrets', 'persistentvolumeclaims'];
const CLUSTER_STORAGE_KEYS = ['persistentvolumes', 'storageclasses'];

/** 清理集群专属字段，使清单可跨集群恢复。 */
export function cleanForBackup(obj: any): any {
  const copy = JSON.parse(JSON.stringify(obj ?? {}));
  delete copy.status;
  const meta = copy.metadata ?? {};
  for (const field of ['uid', 'resourceVersion', 'generation', 'creationTimestamp', 'managedFields', 'selfLink', 'ownerReferences']) {
    delete meta[field];
  }
  if (meta.annotations) {
    delete meta.annotations['kubectl.kubernetes.io/last-applied-configuration'];
    if (Object.keys(meta.annotations).length === 0) delete meta.annotations;
  }
  if (copy.kind === 'Service' && copy.spec) {
    delete copy.spec.clusterIP;
    delete copy.spec.clusterIPs;
    delete copy.spec.healthCheckNodePort;
    for (const port of copy.spec.ports ?? []) {
      delete port.nodePort;
      delete port.nodePort;
    }
  }
  if (copy.kind === 'Job' && copy.spec) delete copy.spec.selector;
  if (copy.kind === 'PersistentVolume' && copy.spec?.claimRef) {
    delete copy.spec.claimRef.uid;
    delete copy.spec.claimRef.resourceVersion;
  }
  return copy;
}

export async function buildBackup(cluster: Cluster, options: BackupOptions): Promise<{ archive: BackupArchive; yaml: string }> {
  let allowed: Set<string>;
  if (options.namespaces === '*') {
    const namespaceItems = await cluster.list(resourceByKey('namespaces')!, '');
    allowed = new Set(
      namespaceItems
        .map((n) => String(n.metadata?.name ?? ''))
        .filter((name) => name && (options.includeSystem || !SYSTEM_NAMESPACES.has(name))),
    );
  } else {
    allowed = new Set(options.namespaces.filter(Boolean));
  }
  const namespaceAllowed = (namespace?: string) => !namespace || allowed.has(namespace);
  const items: any[] = [];
  const pushItem = (item: any, def: ResourceDef) => {
    const cleaned = cleanForBackup(item);
    if (!cleaned.apiVersion) cleaned.apiVersion = def.apiVersion;
    if (!cleaned.kind) cleaned.kind = def.kind;
    items.push(cleaned);
  };

  for (const key of NAMESPACED_KEYS) {
    if (key === 'secrets' && !options.includeSecrets) continue;
    if (key === 'persistentvolumeclaims' && !options.includeStorage) continue;
    const def = resourceByKey(key)!;
    let list: any[];
    try {
      list = await cluster.list(def, '*');
    } catch (err) {
      throw new Error(`导出 ${def.kind} 失败：${errorMessage(err)}`);
    }
    for (const item of list) {
      if (!namespaceAllowed(item.metadata?.namespace)) continue;
      pushItem(item, def);
    }
  }

  const namespaceDef = resourceByKey('namespaces')!;
  const namespaces = await cluster.list(namespaceDef, '');
  for (const item of namespaces) {
    if (allowed.has(String(item.metadata?.name ?? ''))) pushItem(item, namespaceDef);
  }

  if (options.includeStorage) {
    for (const key of CLUSTER_STORAGE_KEYS) {
      const def = resourceByKey(key)!;
      let list: any[];
      try {
        list = await cluster.list(def, '');
      } catch (err) {
        throw new Error(`导出 ${def.kind} 失败：${errorMessage(err)}`);
      }
      for (const item of list) pushItem(item, def);
    }
  }

  if (options.includeCustom) {
    let crdItems: any[] = [];
    try {
      crdItems = await cluster.list(CRD_DEF, '');
    } catch (err) {
      throw new Error(`导出 CRD 失败：${errorMessage(err)}`);
    }
    for (const item of crdItems) pushItem(item, CRD_DEF);
    const defs = await crdDefs(cluster);
    for (const def of defs) {
      let list: any[];
      try {
        list = await cluster.list(def, def.namespaced ? '*' : '');
      } catch {
        // 某些 CRD 的实例可能因权限或版本问题无法列出，跳过该类型
        continue;
      }
      for (const item of list) {
        if (def.namespaced && !namespaceAllowed(item.metadata?.namespace)) continue;
        pushItem(item, def);
      }
    }
  }

  const archive: BackupArchive = {
    format: 'k8s-console-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    context: cluster.currentContext,
    server: cluster.server,
    options: {
      namespaces: options.namespaces,
      includeSecrets: options.includeSecrets,
      includeCustom: options.includeCustom,
      includeStorage: options.includeStorage,
      includeSystem: options.includeSystem,
    },
    items,
  };
  const yaml =
    `# k8s-console backup\n# exportedAt: ${archive.exportedAt}\n# context: ${archive.context}\n# items: ${items.length}\n---\n` +
    items.map((item) => YAML.stringify(item, { lineWidth: 0 })).join('---\n');
  return { archive, yaml };
}

const RESTORE_PRIORITY: Record<string, number> = {
  Namespace: 0,
  CustomResourceDefinition: 1,
  StorageClass: 2,
  PersistentVolume: 3,
  ConfigMap: 10,
  Secret: 11,
  ServiceAccount: 12,
  PersistentVolumeClaim: 13,
  Service: 14,
  Ingress: 15,
  Deployment: 20,
  StatefulSet: 21,
  DaemonSet: 22,
  CronJob: 23,
  Job: 24,
};

export interface RestoreResultItem {
  kind: string;
  name: string;
  namespace?: string;
  action: 'created' | 'replaced' | 'skipped' | 'failed';
  error?: string;
}

export interface RestoreSummary {
  total: number;
  created: number;
  replaced: number;
  skipped: number;
  failed: number;
  dryRun: boolean;
}

function parseRestoreItems(content: string): any[] {
  const trimmed = content.trim();
  if (!trimmed) throw new Error('备份内容为空。');
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed?.items)) {
      return parsed.items.filter((item: any) => !(item?.kind && String(item.kind).endsWith('List'))).concat(
        parsed.items.filter((item: any) => item?.kind && String(item.kind).endsWith('List')).flatMap((l: any) => l.items ?? []),
      );
    }
    if (parsed?.kind && String(parsed.kind).endsWith('List') && Array.isArray(parsed.items)) return parsed.items;
    if (parsed?.kind) return [parsed];
    throw new Error('不是有效的 k8s-console 备份归档。');
  }
  const docs: any[] = [];
  for (const doc of YAML.parseAllDocuments(trimmed)) {
    const value = doc.toJSON();
    if (!value) continue;
    if (value.kind && String(value.kind).endsWith('List') && Array.isArray(value.items)) docs.push(...value.items);
    else docs.push(value);
  }
  return docs;
}

export async function restoreBackup(
  cluster: Cluster,
  content: string,
  mode: 'apply' | 'skip',
  dryRun: boolean,
): Promise<{ results: RestoreResultItem[]; summary: RestoreSummary }> {
  const rawItems = parseRestoreItems(content);
  const defCache = new Map<string, ResourceDef | undefined>();
  const findDef = async (obj: any): Promise<ResourceDef | undefined> => {
    const fixed = resourceByKind(obj.kind);
    if (fixed) return fixed;
    const cacheKey = `${obj.kind}|${obj.apiVersion ?? ''}`;
    if (defCache.has(cacheKey)) return defCache.get(cacheKey);
    const defs = await crdDefs(cluster);
    const apiVersion = String(obj.apiVersion ?? '');
    const match = defs.find(
      (d) => d.kind === obj.kind && (!apiVersion || d.apiVersion === apiVersion || d.apiVersion.split('/')[0] === apiVersion.split('/')[0]),
    );
    defCache.set(cacheKey, match);
    return match;
  };

  const sorted = [...rawItems].sort((a, b) => {
    const pa = RESTORE_PRIORITY[a?.kind] ?? 90;
    const pb = RESTORE_PRIORITY[b?.kind] ?? 90;
    return pa - pb;
  });

  const results: RestoreResultItem[] = [];
  for (const raw of sorted) {
    if (!raw || typeof raw !== 'object' || !raw.kind) continue;
    const obj = cleanForBackup(raw);
    const name = String(obj.metadata?.name ?? '');
    const base = { kind: String(obj.kind), name };
    if (!name) {
      results.push({ ...base, action: 'failed', error: '缺少 metadata.name' });
      continue;
    }
    let def: ResourceDef | undefined;
    try {
      def = await findDef(obj);
    } catch (err) {
      results.push({ ...base, action: 'failed', error: errorMessage(err) });
      continue;
    }
    if (!def) {
      results.push({ ...base, action: 'failed', error: `不支持的资源类型：${obj.kind} ${obj.apiVersion ?? ''}`.trim() });
      continue;
    }
    const namespace = def.namespaced ? String(obj.metadata?.namespace ?? 'default') : undefined;
    if (def.namespaced) obj.metadata.namespace = namespace;
    else delete obj.metadata.namespace;

    try {
      let existing: any | undefined;
      try {
        existing = await cluster.read(def, name, namespace ?? '');
      } catch (err) {
        if (!isNotFound(err)) throw err;
      }

      // 命名空间已存在时不覆盖其内容，避免影响正在运行的工作负载。
      if (obj.kind === 'Namespace' && existing) {
        results.push({ ...base, action: 'skipped' });
        continue;
      }
      if (existing && mode === 'skip') {
        results.push({ ...base, namespace, action: 'skipped' });
        continue;
      }
      const applied = await cluster.apply(obj, def, dryRun);
      results.push({ ...base, namespace, action: applied.action });
    } catch (err) {
      results.push({ ...base, namespace, action: 'failed', error: errorMessage(err) });
    }
  }

  const summary: RestoreSummary = {
    total: results.length,
    created: results.filter((r) => r.action === 'created').length,
    replaced: results.filter((r) => r.action === 'replaced').length,
    skipped: results.filter((r) => r.action === 'skipped').length,
    failed: results.filter((r) => r.action === 'failed').length,
    dryRun,
  };
  return { results, summary };
}
