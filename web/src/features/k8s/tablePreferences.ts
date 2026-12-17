// K8s 资源表格列宽偏好：按视图保存。
import { createPersistedState } from '../../core/persisted';

type ViewWidths = Record<string, Record<string, number>>;

const normalize = (value: unknown): ViewWidths => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: ViewWidths = {};
  for (const [view, widths] of Object.entries(value as Record<string, unknown>)) {
    if (!widths || typeof widths !== 'object' || Array.isArray(widths)) continue;
    const record: Record<string, number> = {};
    for (const [label, width] of Object.entries(widths as Record<string, unknown>)) {
      if (typeof width === 'number' && Number.isFinite(width)) {
        record[label] = Math.max(60, Math.min(600, width));
      }
    }
    out[view] = record;
  }
  return out;
};

export const tableWidthsStore = createPersistedState<ViewWidths>({
  key: 'k8s-console-table-widths',
  version: 1,
  defaultValue: () => ({}),
  migrate: {
    0: (value) => normalize(value),
  },
  validate: (value): value is ViewWidths => Boolean(value) && typeof value === 'object' && !Array.isArray(value),
});
