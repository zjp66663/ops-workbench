// Resource catalog shared by the API and the UI. Keep this list small and explicit:
// every entry is a built-in Kubernetes kind the console knows how to list, watch,
// edit and act on.

export type Category = 'workloads' | 'network' | 'config' | 'storage' | 'cluster' | 'custom';

export interface ResourceDef {
  /** Stable URL key used by the SPA, e.g. "pods". */
  key: string;
  /** Singular display name. */
  label: string;
  /** Group/version used by the dynamic client and discovery, e.g. "apps/v1". */
  apiVersion: string;
  kind: string;
  plural: string;
  namespaced: boolean;
  category: Category;
  scalable?: boolean;
  restartable?: boolean;
}

export const RESOURCES: ResourceDef[] = [
  { key: 'pods', label: 'Pod', apiVersion: 'v1', kind: 'Pod', plural: 'pods', namespaced: true, category: 'workloads' },
  { key: 'deployments', label: 'Deployment', apiVersion: 'apps/v1', kind: 'Deployment', plural: 'deployments', namespaced: true, category: 'workloads', scalable: true, restartable: true },
  { key: 'statefulsets', label: 'StatefulSet', apiVersion: 'apps/v1', kind: 'StatefulSet', plural: 'statefulsets', namespaced: true, category: 'workloads', scalable: true, restartable: true },
  { key: 'daemonsets', label: 'DaemonSet', apiVersion: 'apps/v1', kind: 'DaemonSet', plural: 'daemonsets', namespaced: true, category: 'workloads', restartable: true },
  { key: 'replicasets', label: 'ReplicaSet', apiVersion: 'apps/v1', kind: 'ReplicaSet', plural: 'replicasets', namespaced: true, category: 'workloads', scalable: true },
  { key: 'jobs', label: 'Job', apiVersion: 'batch/v1', kind: 'Job', plural: 'jobs', namespaced: true, category: 'workloads' },
  { key: 'cronjobs', label: 'CronJob', apiVersion: 'batch/v1', kind: 'CronJob', plural: 'cronjobs', namespaced: true, category: 'workloads' },
  { key: 'services', label: 'Service', apiVersion: 'v1', kind: 'Service', plural: 'services', namespaced: true, category: 'network' },
  { key: 'ingresses', label: 'Ingress', apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', plural: 'ingresses', namespaced: true, category: 'network' },
  { key: 'configmaps', label: 'ConfigMap', apiVersion: 'v1', kind: 'ConfigMap', plural: 'configmaps', namespaced: true, category: 'config' },
  { key: 'secrets', label: 'Secret', apiVersion: 'v1', kind: 'Secret', plural: 'secrets', namespaced: true, category: 'config' },
  { key: 'persistentvolumeclaims', label: 'PVC', apiVersion: 'v1', kind: 'PersistentVolumeClaim', plural: 'persistentvolumeclaims', namespaced: true, category: 'storage' },
  { key: 'persistentvolumes', label: 'PV', apiVersion: 'v1', kind: 'PersistentVolume', plural: 'persistentvolumes', namespaced: false, category: 'storage' },
  { key: 'storageclasses', label: 'StorageClass', apiVersion: 'storage.k8s.io/v1', kind: 'StorageClass', plural: 'storageclasses', namespaced: false, category: 'storage' },
  { key: 'nodes', label: 'Node', apiVersion: 'v1', kind: 'Node', plural: 'nodes', namespaced: false, category: 'cluster' },
  { key: 'namespaces', label: 'Namespace', apiVersion: 'v1', kind: 'Namespace', plural: 'namespaces', namespaced: false, category: 'cluster' },
  { key: 'events', label: 'Event', apiVersion: 'v1', kind: 'Event', plural: 'events', namespaced: true, category: 'cluster' },
];

export const RESOURCE_MAP: Map<string, ResourceDef> = new Map(RESOURCES.map((r) => [r.key, r]));

export function resourceByKey(key: string): ResourceDef | undefined {
  return RESOURCE_MAP.get(key);
}

export function resourceByKind(kind: string): ResourceDef | undefined {
  return RESOURCES.find((r) => r.kind === kind);
}

/** Kubernetes REST path used by watch streams. */
export function watchPath(def: ResourceDef, namespace?: string): string {
  const base = def.apiVersion === 'v1' ? '/api/v1' : `/apis/${def.apiVersion}`;
  if (def.namespaced && namespace && namespace !== '*') {
    return `${base}/namespaces/${encodeURIComponent(namespace)}/${def.plural}`;
  }
  return `${base}/${def.plural}`;
}
