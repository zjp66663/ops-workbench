// SFTP 面板的持久化状态：书签、列宽、并行度。
// 使用版本化存储，旧的裸 JSON 数据通过 0 -> 1 迁移自动转换。
import { createPersistedState } from '../../core/persisted';

export interface ColSizes {
  size: number;
  type: number;
  time: number;
}

export const DEFAULT_COLS: ColSizes = { size: 78, type: 70, time: 128 };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const normalizeCols = (value: unknown): ColSizes | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<ColSizes>;
  if (
    typeof raw.size !== 'number' ||
    typeof raw.type !== 'number' ||
    typeof raw.time !== 'number' ||
    !Number.isFinite(raw.size) ||
    !Number.isFinite(raw.type) ||
    !Number.isFinite(raw.time)
  ) {
    return null;
  }
  return {
    size: clamp(raw.size, 48, 420),
    type: clamp(raw.type, 44, 420),
    time: clamp(raw.time, 76, 420),
  };
};

export const sftpRemoteBookmarksStore = createPersistedState<string[]>({
  key: 'k8s-sftp-remote-bookmarks',
  version: 1,
  defaultValue: () => [],
  migrate: {
    0: (value) =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(-40) : [],
  },
  validate: (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string'),
});

export const sftpColSizesStore = createPersistedState<ColSizes>({
  key: 'k8s-sftp-col-sizes',
  version: 1,
  defaultValue: () => ({ ...DEFAULT_COLS }),
  migrate: {
    0: (value) => normalizeCols(value) ?? { ...DEFAULT_COLS },
  },
  validate: (value): value is ColSizes => normalizeCols(value) !== null,
});

export const sftpParallelStore = createPersistedState<number>({
  key: 'k8s-sftp-parallel',
  version: 1,
  defaultValue: () => 3,
  migrate: {
    0: (value) => {
      const n = Number(value);
      return [1, 2, 3, 4].includes(n) ? n : 3;
    },
  },
  validate: (value): value is number => [1, 2, 3, 4].includes(value as number),
});
