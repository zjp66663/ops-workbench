// 资源列表搜索偏好：正则与大小写。按应用全局保存。
import { createPersistedState } from '../../core/persisted';

export interface ListSearchPrefs {
  regex: boolean;
  caseSensitive: boolean;
}

export const listSearchPrefsStore = createPersistedState<ListSearchPrefs>({
  key: 'k8s-console-list-search-prefs',
  version: 1,
  defaultValue: () => ({ regex: false, caseSensitive: false }),
  migrate: {
    0: (value) => {
      if (!value || typeof value !== 'object') return { regex: false, caseSensitive: false };
      const raw = value as Partial<ListSearchPrefs>;
      return {
        regex: raw.regex === true,
        caseSensitive: raw.caseSensitive === true,
      };
    },
  },
  validate: (value): value is ListSearchPrefs =>
    Boolean(value) &&
    typeof (value as ListSearchPrefs).regex === 'boolean' &&
    typeof (value as ListSearchPrefs).caseSensitive === 'boolean',
});
