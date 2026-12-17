// K8s 工作区标签页持久化（按集群隔离）。
import { createPersistedState } from '../../core/persisted';

export function workspaceTabsStore(clusterId: string) {
  return createPersistedState<string[]>({
    key: `k8s-console-workspace-tabs-${clusterId}`,
    version: 1,
    defaultValue: () => [],
    migrate: {
      0: (value) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []),
    },
    validate: (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string'),
  });
}
