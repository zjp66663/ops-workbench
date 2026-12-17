// 带版本号与迁移能力的本地持久化存储。
// 不依赖框架，供 SFTP 面板、命令面板最近使用记录等复用。

export interface PersistedOptions<T> {
  key: string;
  version: number;
  defaultValue: () => T;
  /** key 为旧版本号，迁移到 key + 1。 */
  migrate?: Record<number, (value: unknown) => unknown>;
  validate?: (value: unknown) => value is T;
}

export interface PersistedState<T> {
  key: string;
  read: () => T;
  write: (value: T) => void;
  clear: () => void;
}

export function createPersistedState<T>(options: PersistedOptions<T>): PersistedState<T> {
  const { key, version, defaultValue, migrate, validate } = options;

  const read = (): T => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return defaultValue();
      const parsed: unknown = JSON.parse(raw);
      let currentVersion = 0;
      let data: unknown = parsed;

      // 新格式：{ v: version, d: data }；旧格式没有版本号，按 0 处理并执行迁移。
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        Object.prototype.hasOwnProperty.call(parsed, 'v') &&
        Object.prototype.hasOwnProperty.call(parsed, 'd')
      ) {
        const envelope = parsed as { v?: unknown; d?: unknown };
        currentVersion = typeof envelope.v === 'number' ? envelope.v : 0;
        data = envelope.d;
      }

      while (currentVersion < version) {
        const step = migrate?.[currentVersion];
        if (!step) return defaultValue();
        data = step(data);
        currentVersion += 1;
      }
      if (currentVersion !== version) return defaultValue();
      if (validate && !validate(data)) return defaultValue();
      return data as T;
    } catch {
      return defaultValue();
    }
  };

  const write = (value: T): void => {
    try {
      localStorage.setItem(key, JSON.stringify({ v: version, d: value }));
    } catch {
      /* 存储不可用时退化为仅内存状态 */
    }
  };

  const clear = (): void => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  };

  return { key, read, write, clear };
}
