export type SidebarKey = 'sshSidebar' | 'k8sSidebar' | 'kvmSidebar' | 'searchSidebar';

export interface SidebarPreference {
  width: number;
  collapsed: boolean;
}

export type LayoutPreferences = Record<SidebarKey, SidebarPreference>;

export const SIDEBAR_LIMITS: Record<SidebarKey, { min: number; max: number; defaultWidth: number }> = {
  sshSidebar: { min: 176, max: 360, defaultWidth: 220 },
  k8sSidebar: { min: 180, max: 360, defaultWidth: 220 },
  kvmSidebar: { min: 176, max: 360, defaultWidth: 220 },
  searchSidebar: { min: 176, max: 360, defaultWidth: 220 },
};

const KEY = 'k8s-console-layout-preferences-v1';

function clampWidth(key: SidebarKey, value: number): number {
  const limits = SIDEBAR_LIMITS[key];
  if (!Number.isFinite(value)) return limits.defaultWidth;
  return Math.min(limits.max, Math.max(limits.min, Math.round(value)));
}

function normalizeSidebar(key: SidebarKey, value: any): SidebarPreference {
  const limits = SIDEBAR_LIMITS[key];
  return {
    width: clampWidth(key, Number(value?.width)),
    collapsed: Boolean(value?.collapsed),
  };
}

export function defaultLayoutPreferences(): LayoutPreferences {
  return {
    sshSidebar: { width: SIDEBAR_LIMITS.sshSidebar.defaultWidth, collapsed: false },
    k8sSidebar: { width: SIDEBAR_LIMITS.k8sSidebar.defaultWidth, collapsed: false },
    kvmSidebar: { width: SIDEBAR_LIMITS.kvmSidebar.defaultWidth, collapsed: false },
    searchSidebar: { width: SIDEBAR_LIMITS.searchSidebar.defaultWidth, collapsed: false },
  };
}

export function loadLayoutPreferences(): LayoutPreferences {
  const fallback = defaultLayoutPreferences();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      sshSidebar: normalizeSidebar('sshSidebar', parsed?.sshSidebar),
      k8sSidebar: normalizeSidebar('k8sSidebar', parsed?.k8sSidebar),
      kvmSidebar: normalizeSidebar('kvmSidebar', parsed?.kvmSidebar),
      searchSidebar: normalizeSidebar('searchSidebar', parsed?.searchSidebar),
    };
  } catch {
    return fallback;
  }
}

export function saveLayoutPreferences(preferences: LayoutPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    /* ignore quota / private mode failures */
  }
}

export function clampSidebarWidth(key: SidebarKey, value: number): number {
  return clampWidth(key, value);
}
