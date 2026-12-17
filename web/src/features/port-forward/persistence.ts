// 端口转发规则持久化：按集群隔离；同时兼容早期全局 key 中的旧规则。
import { createPersistedState } from '../../core/persisted';

export interface PortForwardRule {
  id: string;
  mode: 'pod' | 'service';
  namespace: string;
  name: string;
  port: number;
  localPort?: number;
}

const isRule = (value: unknown): value is PortForwardRule => {
  if (!value || typeof value !== 'object') return false;
  const rule = value as Partial<PortForwardRule>;
  return (
    typeof rule.id === 'string' &&
    (rule.mode === 'pod' || rule.mode === 'service') &&
    typeof rule.namespace === 'string' &&
    typeof rule.name === 'string' &&
    typeof rule.port === 'number' &&
    Number.isInteger(rule.port) &&
    rule.port > 0 &&
    rule.port < 65536 &&
    (rule.localPort === undefined ||
      (typeof rule.localPort === 'number' &&
        Number.isInteger(rule.localPort) &&
        rule.localPort >= 0 &&
        rule.localPort < 65536))
  );
};

const validateRules = (value: unknown): value is PortForwardRule[] =>
  Array.isArray(value) && value.every(isRule);

const legacyPortForwardRulesStore = createPersistedState<PortForwardRule[]>({
  key: 'k8s-console-portforward-rules',
  version: 1,
  defaultValue: () => [],
  validate: validateRules,
});

export function createPortForwardRulesStore(clusterId: string | null | undefined) {
  if (!clusterId) return legacyPortForwardRulesStore;
  const scoped = createPersistedState<PortForwardRule[]>({
    key: `k8s-console-portforward-rules-${clusterId}`,
    version: 1,
    defaultValue: () => [],
    validate: validateRules,
  });
  // 第一次按集群读取时，兼容从全局旧 key 迁移。
  try {
    if (localStorage.getItem(scoped.key) == null) {
      const legacy = legacyPortForwardRulesStore.read();
      if (legacy.length) scoped.write(legacy);
    }
  } catch {
    /* ignore */
  }
  return scoped;
}
