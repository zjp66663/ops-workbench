// 全局底部 Dock 状态持久化。
import { createPersistedState } from '../../core/persisted';

export interface DockState {
  open: boolean;
  tab: 'terminal' | 'portforward';
  height: number;
  maximized: boolean;
}

export const dockStore = createPersistedState<DockState>({
  key: 'k8s-console-global-dock',
  version: 1,
  defaultValue: () => ({ open: false, tab: 'terminal', height: 300, maximized: false }),
  migrate: {
    0: (value) => {
      if (!value || typeof value !== 'object') return { open: false, tab: 'terminal', height: 300, maximized: false };
      const raw = value as Partial<DockState>;
      return {
        open: raw.open === true,
        tab: raw.tab === 'portforward' ? 'portforward' : 'terminal',
        height: typeof raw.height === 'number' ? Math.max(160, Math.min(700, raw.height)) : 300,
        maximized: raw.maximized === true,
      };
    },
  },
  validate: (value): value is DockState =>
    Boolean(value) &&
    typeof (value as DockState).open === 'boolean' &&
    ((value as DockState).tab === 'terminal' || (value as DockState).tab === 'portforward') &&
    typeof (value as DockState).height === 'number' &&
    typeof (value as DockState).maximized === 'boolean',
});
