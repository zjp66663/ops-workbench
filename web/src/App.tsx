import { lazy, Suspense, isValidElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { api, type ConnectResult, type Meta, type MetricsResult, type ResourceDef, type SshHost } from './api';
import { columnsFor } from './columns';
import { Dashboard } from './Dashboard';
import { Icon, RESOURCE_ICONS } from './icons';
import { AssetIcon, FolderIcon, StarIcon } from './assetIcons';
import { buildSshFolderTree, normalizeFolderPath, type SshFolderNode } from './features/terminal/folderTree';
import { SettingsDialog } from './SettingsDialog';
import { AppHeader, type AppMode } from './components/AppHeader';
import { AppLockScreen } from './features/security/AppLockScreen';
import { CommandPalette } from './features/command-palette/CommandPalette';
import { SshHosts } from './SshHosts';
import { SshHostDialog } from './SshHostDialog';
import { NewConnectionDialog } from './features/terminal/NewConnectionDialog';
import { SshTunnelDialog } from './features/terminal/SshTunnelDialog';
import { SshTunnelPanel } from './features/terminal/SshTunnelPanel';
import { registerCommands, type AppCommand } from './core/commands';
import { workspaceTabsStore } from './features/k8s/workspaceTabs';
import { listSearchPrefsStore } from './features/k8s/listPreferences';
import { tableWidthsStore } from './features/k8s/tablePreferences';
import {
  NamespaceMultiSelect,
  namespaceValueLabel,
  parseNamespaceValue,
} from './features/k8s/NamespaceMultiSelect';
import {
  terminalWorkspaceStore,
  type TerminalSessionOptions,
  type TerminalSessionRecord,
} from './features/terminal/persistence';
import { dedupeFolderConnections, folderConnectionsStore, type FolderConnection } from './features/terminal/folderConnections';
import { copyText, downloadText } from './clipboard';
import { PromptHost, promptText } from './PromptDialog';
import { applySettings, loadClusterState, loadSettings, resolvedTheme, saveClusterState, saveSettings, type Settings } from './settings';
import { terminalAppearanceFromSettings } from './features/terminal/appearance';
import appIcon from './assets/app-icon.png';
import { SidebarResizeHandle } from './components/SidebarResizeHandle';
import { SplitResizeHandle } from './components/SplitResizeHandle';
import {
  SIDEBAR_LIMITS,
  loadLayoutPreferences,
  saveLayoutPreferences,
  type LayoutPreferences,
  type SidebarKey,
} from './features/layout/layoutPreferences';

const VncPanel = lazy(() => import('./features/terminal/VncPanel').then((module) => ({ default: module.VncPanel })));
const KvmManager = lazy(() => import('./features/kvm/KvmManager').then((module) => ({ default: module.KvmManager })));
const LocalSearch = lazy(() => import('./features/search/LocalSearch').then((module) => ({ default: module.LocalSearch })));
const SshTerminal = lazy(() => import('./SshTerminal').then((module) => ({ default: module.SshTerminal })));
const LocalTerminal = lazy(() => import('./features/terminal/LocalTerminal').then((module) => ({ default: module.LocalTerminal })));
const SocketTerminal = lazy(() => import('./features/terminal/SocketTerminal').then((module) => ({ default: module.SocketTerminal })));
const GlobalDock = lazy(() => import('./features/dock/GlobalDock').then((module) => ({ default: module.GlobalDock })));
const Detail = lazy(() => import('./Detail').then((module) => ({ default: module.Detail })));
const BackupDialog = lazy(() => import('./BackupDialog').then((module) => ({ default: module.BackupDialog })));
const ClustersView = lazy(() => import('./ClustersView').then((module) => ({ default: module.ClustersView })));
const PortForwardManager = lazy(() => import('./features/port-forward/PortForwardManager').then((module) => ({ default: module.PortForwardManager })));
const HelmReleases = lazy(() => import('./features/helm/HelmReleases').then((module) => ({ default: module.HelmReleases })));
const SecurityCenter = lazy(() => import('./features/security/SecurityCenter').then((module) => ({ default: module.SecurityCenter })));
const HostDetailPanel = lazy(() => import('./features/assets/HostDetailPanel').then((module) => ({ default: module.HostDetailPanel })));
const FolderConnectionDetailPanel = lazy(() => import('./features/assets/FolderConnectionDetailPanel').then((module) => ({ default: module.FolderConnectionDetailPanel })));

const CATEGORY_LABEL: Record<string, string> = {
  workloads: '工作负载',
  network: '网络',
  config: '配置与存储',
  storage: '配置与存储',
  cluster: '集群',
  custom: '自定义资源',
};

function nodeToText(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join(' ');
  if (isValidElement(node)) return nodeToText((node.props as { children?: unknown })?.children);
  return '';
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// 侧栏分组顺序：集群信息放最前（节点/命名空间/事件），其它分组依次排后。
const GROUP_ORDER = ['集群', '工作负载', '网络', '配置与存储', '自定义资源'];

const RESOURCE_ZH: Record<string, string> = {
  nodes: '节点',
  namespaces: '命名空间',
  events: '事件',
};

const labelOf = (r: ResourceDef | null | undefined): string => (r ? RESOURCE_ZH[r.key] ?? r.label : '');

const EMPTY_META: Meta = {
  connected: false,
  demo: false,
  readOnly: false,
  activeClusterId: null,
  clusters: [],
  contexts: [],
  currentContext: '',
  server: '',
};

const MODE_KEY = 'k8s-console-mode';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`请求超时（${Math.round(ms / 1000)} 秒）`)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

interface Toast {
  id: number;
  kind: 'ok' | 'err';
  text: string;
}

type SshSession = TerminalSessionRecord;

function clampMenuPosition(x: number, y: number, width = 220, height = 280) {
  const margin = 8;
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
  };
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [catalog, setCatalog] = useState<ResourceDef[]>([]);
  const [bootError, setBootError] = useState('');
    const [mode, setMode] = useState<AppMode>(() => {
      const stored = localStorage.getItem(MODE_KEY);
      return stored === 'ssh' || stored === 'kvm' || stored === 'search' ? stored : 'k8s';
  });
  const [view, setView] = useState<string>(() => {
    const stored = localStorage.getItem(MODE_KEY);
      if (stored === 'ssh') return '__ssh';
      if (stored === 'kvm') return '__kvm';
      if (stored === 'search') return '__local-search';
    return loadSettings().defaultView === 'pods' ? 'pods' : 'overview';
  });
  const [dashRefresh, setDashRefresh] = useState(0);
  const [ns, setNs] = useState('default');
  const [namespaces, setNamespaces] = useState<string[]>(['default']);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [searchRegex, setSearchRegex] = useState(() => listSearchPrefsStore.read().regex);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(() => listSearchPrefsStore.read().caseSensitive);
  const [tableWidths, setTableWidths] = useState<Record<string, Record<string, number>>>(() => tableWidthsStore.read());
  const [sort, setSort] = useState<{ key: string; label: string; dir: 1 | -1 } | null>(null);
  const [selected, setSelected] = useState<any | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [liveState, setLiveState] = useState<'live' | 'off'>('off');
  const [metrics, setMetrics] = useState<MetricsResult | null>(null);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [locked, setLocked] = useState(() => Boolean(loadSettings().lock));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [portForwardOpen, setPortForwardOpen] = useState(false);
  const [k8sTabs, setK8sTabs] = useState<string[]>([]);
  const [k8sTabMenu, setK8sTabMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [sshHosts, setSshHosts] = useState<SshHost[]>([]);
  const [sshFolders, setSshFolders] = useState<string[]>([]);
  const [folderConnections, setFolderConnections] = useState<FolderConnection[]>(() => dedupeFolderConnections(folderConnectionsStore.read()));
  const [collapsedSshFolders, setCollapsedSshFolders] = useState<Set<string>>(new Set());
  const [draggingHostId, setDraggingHostId] = useState<string | null>(null);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [sshQuery, setSshQuery] = useState('');
  const [sshSecureStorage, setSshSecureStorage] = useState(false);
  const [sshDialog, setSshDialog] = useState<{ host?: SshHost; group?: string } | null>(null);
  const [sshSessions, setSshSessions] = useState<SshSession[]>(() => terminalWorkspaceStore.read().sessions);
  const openingSshHostIds = useRef(new Set<string>());
  const openingFolderIds = useRef(new Set<string>());
  const [activeSshId, setActiveSshId] = useState<string | null>(() => {
    const workspace = terminalWorkspaceStore.read();
    return workspace.activeId && workspace.sessions.some((item) => item.id === workspace.activeId)
      ? workspace.activeId
      : workspace.sessions[workspace.sessions.length - 1]?.id ?? null;
  });
  const [sshSplit, setSshSplit] = useState<{ id: string; host: SshHost } | null>(null);
  const [sshSplitDir, setSshSplitDir] = useState<'vertical' | 'horizontal'>('vertical');
  const [sshSplitRatio, setSshSplitRatio] = useState(0.5);
  const [sshSyncInput, setSshSyncInput] = useState(false);
  const [sshBroadcastTargets, setSshBroadcastTargets] = useState<string[]>([]);
  const [sshBroadcastMenu, setSshBroadcastMenu] = useState<{ x: number; y: number } | null>(null);
  const [sshPicker, setSshPicker] = useState(false);
  const [sshMaximized, setSshMaximized] = useState(false);
  const [layoutPrefs, setLayoutPrefs] = useState<LayoutPreferences>(loadLayoutPreferences);
  const [newSessionMenu, setNewSessionMenu] = useState<{ x: number; y: number; folder?: string } | null>(null);
  const [sshFolderMenu, setSshFolderMenu] = useState<{ x: number; y: number; folder: string } | null>(null);
  const [sshHostMenu, setSshHostMenu] = useState<{ x: number; y: number; host: SshHost } | null>(null);
  const [sshDetailHostId, setSshDetailHostId] = useState<string | null>(null);
  const [folderDetailConnectionId, setFolderDetailConnectionId] = useState<string | null>(null);
  const [folderConnectionMenu, setFolderConnectionMenu] = useState<{ x: number; y: number; connection: FolderConnection } | null>(null);
  const [connectionDialog, setConnectionDialog] = useState<{
    kind: 'telnet' | 'serial' | 'vnc' | 'tunnel';
    folder?: string;
    connection?: FolderConnection;
  } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const lastK8sViewRef = useRef('overview');

  useEffect(() => {
    applySettings(settings);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    listSearchPrefsStore.write({ regex: searchRegex, caseSensitive: searchCaseSensitive });
  }, [searchRegex, searchCaseSensitive]);

  useEffect(() => {
    tableWidthsStore.write(tableWidths);
  }, [tableWidths]);

  useEffect(() => {
    const persistedSessions = sshSessions.map((session) => {
      if (session.kind === 'vnc' && session.options?.vnc?.password) {
        return {
          ...session,
          options: {
            ...session.options,
            vnc: { ...session.options.vnc, password: undefined },
          },
        };
      }
      if (session.kind === 'tunnel' && session.options?.tunnel?.password) {
        return {
          ...session,
          options: {
            ...session.options,
            tunnel: { ...session.options.tunnel, password: undefined },
          },
        };
      }
      return session;
    });
    terminalWorkspaceStore.write({ sessions: persistedSessions, activeId: activeSshId });
  }, [sshSessions, activeSshId]);

  useEffect(() => {
    saveLayoutPreferences(layoutPrefs);
  }, [layoutPrefs]);

  useEffect(() => {
    const persisted = folderConnections.map((connection) => {
      const options = connection.options ?? {};
      const cleanOptions = {
        ...options,
        ...(options.vnc?.password ? { vnc: { ...options.vnc, password: undefined } } : {}),
        ...(options.tunnel?.password ? { tunnel: { ...options.tunnel, password: undefined } } : {}),
      };
      return { ...connection, options: cleanOptions };
    });
    folderConnectionsStore.write(persisted);
  }, [folderConnections]);

  useEffect(() => {
    if (settings.theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applySettings(settings);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [settings]);

  useEffect(() => {
    if (!settings.lock && locked) setLocked(false);
  }, [settings.lock, locked]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === '/' && !typing) {
        event.preventDefault();
        if (view !== 'overview') searchRef.current?.focus();
      }
      if (event.key === 'Escape') {
        setSelected(null);
        setPaletteOpen(false);
        setNewSessionMenu(null);
        setSshFolderMenu(null);
        setSshHostMenu(null);
        setFolderConnectionMenu(null);
        setK8sTabMenu(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  const toast = useCallback((kind: 'ok' | 'err', text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4200);
  }, []);

  const def = catalog.find((r) => r.key === view) ?? null;
  const isOverview = view === 'overview';
  const isClustersView = view === '__clusters';
  const isHelmView = view === '__helm';
  const isSecurityView = view === '__security';
  const isSshView = view === '__ssh';
  const isSpecialView = isClustersView || isSshView || isHelmView || isSecurityView;
  const isSshMode = mode === 'ssh';
  const activeSidebarKey: SidebarKey =
    mode === 'ssh' ? 'sshSidebar' : mode === 'kvm' ? 'kvmSidebar' : mode === 'search' ? 'searchSidebar' : 'k8sSidebar';
  const activeSidebar = layoutPrefs[activeSidebarKey];
  const sshTerminalExpanded = isSshMode && sshSessions.length > 0 && sshMaximized && !sshPicker;
  const toggleSidebar = () => {
    setLayoutPrefs((prev) => ({
      ...prev,
      [activeSidebarKey]: {
        ...prev[activeSidebarKey],
        collapsed: !prev[activeSidebarKey].collapsed,
      },
    }));
  };
  const isKvmMode = mode === 'kvm';
  const isSearchMode = mode === 'search';
  const connected = Boolean(meta?.connected);
  const readOnly = meta?.readOnly ?? false;
  const activeClusterId = meta?.activeClusterId ?? null;
  const nsParts = parseNamespaceValue(ns);
  const primaryNamespace = nsParts.includes('*') ? 'default' : nsParts[0] || 'default';
  const namespaceColumnVisible = ns === '*' || ns.includes(',');

  const stateClusterRef = useRef<string | null>(null);
  const k8sTabsRef = useRef<string[]>([]);
  const tabsClusterRef = useRef<string | null>(null);

  const loadSshHosts = useCallback(async () => {
    try {
      const res = await api.sshHosts();
      setSshHosts(res.hosts ?? []);
      setSshFolders(res.folders ?? [...new Set((res.hosts ?? []).map((h) => h.group).filter(Boolean) as string[])]);
      setSshSecureStorage(Boolean(res.secureStorage));
    } catch {
      setSshHosts([]);
    }
  }, []);

  useEffect(() => {
    const onHostsUpdated = () => {
      void loadSshHosts();
    };
    window.addEventListener('k8s-console-ssh-hosts-updated', onHostsUpdated);
    return () => window.removeEventListener('k8s-console-ssh-hosts-updated', onHostsUpdated);
  }, [loadSshHosts]);

  const touchSshHost = (host: SshHost) => {
    void api.touchSshHost(host.id)
      .then((result) => {
        setSshHosts((prev) => prev.map((item) => (item.id === result.host.id ? result.host : item)));
      })
      .catch(() => {});
  };

  const toggleSshFavorite = async (host: SshHost) => {
    try {
      const result = await api.saveSshHost({ ...host, favorite: !host.favorite });
      setSshHosts((prev) => prev.map((item) => (item.id === result.host.id ? result.host : item)));
      toast('ok', result.host.favorite ? `已收藏「${host.name}」` : `已取消收藏「${host.name}」`);
    } catch (err: any) {
      toast('err', err?.message ?? String(err));
    }
  };

  const openSshHostDetail = (host: SshHost) => {
    setSshHostMenu(null);
    setSshDetailHostId(host.id);
  };

  const loadMeta = useCallback(async (): Promise<{ meta: Meta; namespaces: string[]; ns: string }> => {
    const [m, c] = await Promise.all([api.meta(), api.catalog()]);
    let catalogList: ResourceDef[] = c.resources;
    let namespaceList: string[] = ['default'];
    let resolvedNs = 'default';
    // 先用本地服务返回的元信息渲染界面；集群网络请求全部异步化并带超时，
    // 网络不可达时不会再卡在“正在加载…”。
    setMeta(m);
    setCatalog(catalogList);
    if (m.connected) {
      const saved = m.activeClusterId ? loadClusterState(m.activeClusterId) : null;
      const [nsResult, crdResult] = await Promise.allSettled([
        withTimeout(api.namespaces(), 4500),
        withTimeout(api.crds(), 4500),
      ]);
      if (nsResult.status === 'fulfilled') {
        namespaceList = nsResult.value.namespaces;
        const savedNs = saved?.ns;
        const savedParts = savedNs ? parseNamespaceValue(savedNs) : [];
        const validSaved =
          savedNs === '*' ||
          (savedParts.length > 0 && !savedParts.includes('*') && savedParts.every((name) => namespaceList.includes(name)));
        resolvedNs = savedNs && validSaved ? savedNs : nsResult.value.default;
      } else {
        resolvedNs = saved?.ns || 'default';
        const savedParts = resolvedNs === '*' ? [] : parseNamespaceValue(resolvedNs);
        namespaceList = [...new Set(['default', ...savedParts])];
      }
      if (crdResult.status === 'fulfilled') {
        catalogList = [...c.resources, ...(crdResult.value.resources ?? [])];
      }
      if (m.activeClusterId && stateClusterRef.current !== m.activeClusterId) {
        stateClusterRef.current = m.activeClusterId;
        if (
          localStorage.getItem(MODE_KEY) !== 'ssh' &&
          saved?.view &&
          (['overview', '__clusters', '__helm', '__security'].includes(saved.view) ||
            catalogList.some((r) => r.key === saved.view))
        ) {
          setView(saved.view);
        }
      }
      setNamespaces(namespaceList);
      setNs(resolvedNs);
      setCatalog(catalogList);
    } else {
      stateClusterRef.current = null;
      setNamespaces(['default']);
      setItems([]);
      setMetrics(null);
    }
    return { meta: m, namespaces: namespaceList, ns: resolvedNs };
  }, []);

  useEffect(() => {
    void loadSshHosts();
  }, [loadMeta, loadSshHosts]);

  useEffect(() => {
    if (mode === 'k8s' && !meta) loadMeta().catch((err) => setBootError(err.message));
  }, [mode, meta, loadMeta]);

  const switchMode = useCallback(
      (next: AppMode) => {
      if (next === mode) return;
      localStorage.setItem(MODE_KEY, next);
      setMode(next);
      setSelected(null);
      setQuery('');
      setSort(null);
      setPaletteOpen(false);
      setSshSplit(null);
      setSshSyncInput(false);
      setSshPicker(false);
      setSshMaximized(false);
          if (next === 'kvm') {
            if (mode === 'k8s') lastK8sViewRef.current = view;
            setView('__kvm');
            void loadSshHosts();
          } else if (next === 'search') {
            if (mode === 'k8s') lastK8sViewRef.current = view;
            setView('__local-search');
          } else if (next === 'ssh') {
        if (view !== '__ssh') lastK8sViewRef.current = view;
        setView('__ssh');
        void loadSshHosts();
      } else {
        setView(lastK8sViewRef.current || 'overview');
      }
    },
      [mode, view, loadSshHosts],
  );

  useEffect(() => {
    if (mode === 'k8s' && view !== '__ssh' && !isClustersView) lastK8sViewRef.current = view;
  }, [mode, view, isClustersView]);

  const openView = useCallback(
    (key: string) => {
      setView(key);
      setSelected(null);
      setQuery('');
      setSort(null);
      if (key === 'overview') setDashRefresh((k) => k + 1);
      if (key === '__ssh') {
        setSshPicker(true);
        setSshMaximized(false);
        void loadSshHosts();
      }
      if (key === '__clusters') void loadMeta().catch(() => {});
    },
    [loadMeta, loadSshHosts],
  );

  // K8s 工作区标签：按集群持久化，支持关闭当前/其他/右侧/全部。
  useEffect(() => {
    const clusterId = meta?.activeClusterId ?? null;
    if (!clusterId) {
      tabsClusterRef.current = null;
      k8sTabsRef.current = [];
      setK8sTabs([]);
      return;
    }
    tabsClusterRef.current = clusterId;
    const saved = workspaceTabsStore(clusterId).read();
    const next =
      mode === 'k8s' && view && view !== '__ssh' && !saved.includes(view) ? [...saved, view] : saved;
    k8sTabsRef.current = next;
    setK8sTabs(next);
    if (next.length !== saved.length) workspaceTabsStore(clusterId).write(next);
  }, [meta?.activeClusterId]);

  useEffect(() => {
    const clusterId = meta?.activeClusterId ?? null;
    if (!clusterId || tabsClusterRef.current !== clusterId) return;
    if (mode !== 'k8s' || !view || view === '__ssh') return;
    const current = k8sTabsRef.current;
    if (current.includes(view)) return;
    const next = [...current, view];
    k8sTabsRef.current = next;
    setK8sTabs(next);
    workspaceTabsStore(clusterId).write(next);
  }, [view, mode, meta?.activeClusterId]);

  useEffect(() => {
    if (!k8sTabMenu) return;
    const dismiss = () => setK8sTabMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [k8sTabMenu]);

  useEffect(() => {
    if (!newSessionMenu) return;
    const dismiss = () => setNewSessionMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [newSessionMenu]);

  useEffect(() => {
    if (!sshFolderMenu) return;
    const dismiss = () => setSshFolderMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [sshFolderMenu]);

  useEffect(() => {
    if (!sshHostMenu) return;
    const dismiss = () => setSshHostMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [sshHostMenu]);

  useEffect(() => {
    if (!folderConnectionMenu) return;
    const dismiss = () => setFolderConnectionMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [folderConnectionMenu]);

  useEffect(() => {
    if (!sshBroadcastMenu) return;
    const dismiss = () => setSshBroadcastMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [sshBroadcastMenu]);

  const applyK8sTabs = (next: string[]) => {
    k8sTabsRef.current = next;
    setK8sTabs(next);
    if (tabsClusterRef.current) workspaceTabsStore(tabsClusterRef.current).write(next);
  };

  const closeK8sTab = (key: string) => {
    const current = k8sTabsRef.current;
    const index = current.indexOf(key);
    const next = current.filter((item) => item !== key);
    applyK8sTabs(next);
    if (view === key) {
      const fallback = next[Math.min(Math.max(index, 0), next.length - 1)] || 'overview';
      openView(fallback);
    }
  };

  const closeOtherK8sTabs = (key: string) => {
    applyK8sTabs(k8sTabsRef.current.includes(key) ? [key] : []);
    if (view !== key) openView(key);
  };

  const closeRightK8sTabs = (key: string) => {
    const current = k8sTabsRef.current;
    const index = current.indexOf(key);
    if (index < 0) return;
    const next = current.slice(0, index + 1);
    applyK8sTabs(next);
    if (!next.includes(view)) openView(key);
  };

  const closeAllK8sTabs = () => {
    applyK8sTabs([]);
    openView('overview');
  };

  const labelForWorkspaceTab = (key: string) => {
    if (key === 'overview') return '集群概览';
    if (key === '__clusters') return 'K8s 集群';
    if (key === '__helm') return 'Helm 发布';
    if (key === '__security') return '安全中心';
    if (key === '__ssh') return '连接';
    const resource = catalog.find((item) => item.key === key);
    return resource ? labelOf(resource) : key;
  };

  const openSshSession = (host: SshHost, reconnect = false) => {
    const matches = findSshSessions(host);
    const existing = matches[0];
    if (existing) {
      if (reconnect) {
        setSshSessions((prev) => prev.filter((session) => !matches.some((match) => match.id === session.id)));
      } else {
      setMode('ssh');
      localStorage.setItem(MODE_KEY, 'ssh');
      setView('__ssh');
      setSshPicker(false);
      setSshSplit(null);
      setSshSyncInput(false);
      setSshMaximized(false);
      setActiveSshId(existing.id);
      return;
      }
    }
    if (!reconnect && openingSshHostIds.current.has(host.id)) return;
    openingSshHostIds.current.delete(host.id);
    openingSshHostIds.current.add(host.id);
    window.setTimeout(() => openingSshHostIds.current.delete(host.id), 700);
    touchSshHost(host);
    setMode('ssh');
    localStorage.setItem(MODE_KEY, 'ssh');
    setView('__ssh');
    setSshSplit(null);
    setSshSyncInput(false);
    setSshPicker(false);
    const id = `ssh-${host.id}-${Date.now()}`;
    setSshSessions((prev) => [...prev, { id, host }]);
    setActiveSshId(id);
  };

  const closeSshSession = (id: string) => {
    setSshSplit(null);
    setSshSyncInput(false);
    const next = sshSessions.filter((s) => s.id !== id);
    setSshSessions(next);
    setSshBroadcastTargets((prev) => prev.filter((target) => target !== id));
    if (activeSshId === id) setActiveSshId(next.length ? next[next.length - 1].id : null);
  };

  const openLocalTerminal = () => {
    setMode('ssh');
    localStorage.setItem(MODE_KEY, 'ssh');
    setView('__ssh');
    setSshPicker(false);
    setSshSplit(null);
    setSshSyncInput(false);
    const now = Date.now();
    const id = `local-${now}`;
    const localHost: SshHost = {
      id: `local-${now}`,
      name: '本地终端',
      host: 'localhost',
      port: 0,
      username: 'local',
      auth: 'password',
    };
    setSshSessions((prev) => [...prev, { id, host: localHost, kind: 'local' }]);
    setActiveSshId(id);
    setSshMaximized(false);
  };

  const openCustomSession = (
    kind: 'telnet' | 'serial' | 'vnc' | 'tunnel',
    host: SshHost,
    options: TerminalSessionOptions,
    folder?: string,
    sourceConnectionId?: string,
  ) => {
    setMode('ssh');
    localStorage.setItem(MODE_KEY, 'ssh');
    setView('__ssh');
    setSshPicker(false);
    setSshSplit(null);
    setSshSyncInput(false);
    const id = `${kind}-${Date.now()}`;
    setSshSessions((prev) => [...prev, { id, host, kind, options, ...(sourceConnectionId ? { sourceConnectionId } : {}) }]);
    setActiveSshId(id);
    setSshMaximized(false);
    if (folder) {
      const connection: FolderConnection = { id: `conn-${Date.now()}`, folder, kind, host, options };
      if (kind === 'vnc' && options.vnc?.savePassword && options.vnc.password) {
        void api.saveConnectionSecret(connection.id, options.vnc.password).catch((err: any) => {
          toast('err', `保存 VNC 密码失败：${err?.message ?? String(err)}`);
        });
      }
      setFolderConnections((prev) => [connection, ...prev.filter((item) => item.id !== connection.id)]);
      setCollapsedSshFolders((prev) => {
        const next = new Set(prev);
        next.delete(folder);
        return next;
      });
    }
  };

  const openFolderConnection = async (connection: FolderConnection, newTab = false, reconnect = false) => {
    if (!newTab) {
      if (!reconnect && openingFolderIds.current.has(connection.id)) return;
      openingFolderIds.current.delete(connection.id);
      openingFolderIds.current.add(connection.id);
      window.setTimeout(() => openingFolderIds.current.delete(connection.id), 1200);
      const matches = findFolderSessions(connection);
      const existing = matches[0];
      if (existing) {
        if (reconnect) {
          setSshSessions((prev) => prev.filter((session) => !matches.some((match) => match.id === session.id)));
        } else {
        if (!existing.sourceConnectionId) {
          setSshSessions((prev) => prev.map((session) => (
            session.id === existing.id ? { ...session, sourceConnectionId: connection.id } : session
          )));
        }
        setMode('ssh');
        localStorage.setItem(MODE_KEY, 'ssh');
        setView('__ssh');
        setSshPicker(false);
        setSshSplit(null);
        setSshSyncInput(false);
        setActiveSshId(existing.id);
        setSshMaximized(false);
        return;
        }
      }
    }
    if (connection.kind === 'vnc' && connection.options.vnc?.savePassword) {
      let password = connection.options.vnc.password;
      try {
        const secret = await api.connectionSecret(connection.id);
        if (secret.value) password = secret.value;
      } catch (err: any) {
        toast('err', `读取 VNC 密码失败：${err?.message ?? String(err)}`);
      }
      openCustomSession('vnc', connection.host, {
        ...connection.options,
        vnc: { ...connection.options.vnc, password },
      }, undefined, connection.id);
      return;
    }
    if (connection.kind === 'tunnel' && connection.options?.tunnel) {
      const tunnel = connection.options.tunnel;
      const password = window.prompt(`输入 ${tunnel.username}@${tunnel.host} 的 SSH 密码：`, '');
      if (password === null) return;
      openCustomSession('tunnel', connection.host, {
        ...connection.options,
        tunnel: { ...tunnel, password },
      }, undefined, connection.id);
      return;
    }
    openCustomSession(connection.kind, connection.host, connection.options, undefined, connection.id);
  };

  const folderConnectionIconKind = (connection: FolderConnection) =>
    connection.kind === 'vnc' ? 'monitor' : connection.kind === 'serial' ? 'serial' : connection.kind === 'tunnel' ? 'network' : 'server';

  const toggleFolderFavorite = (connection: FolderConnection) => {
    const nextFavorite = !connection.favorite;
    setFolderConnections((prev) => prev.map((item) => (
      item.id === connection.id ? { ...item, favorite: nextFavorite } : item
    )));
    toast('ok', nextFavorite ? `已收藏「${connection.host.name}」` : `已取消收藏「${connection.host.name}」`);
  };

  const toggleSshBroadcastTarget = (id: string) => {
    setSshBroadcastTargets((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const editFolderConnection = async (connection: FolderConnection) => {
    let next = connection;
    if (connection.kind === 'vnc' && connection.options.vnc?.savePassword) {
      try {
        const secret = await api.connectionSecret(connection.id);
        if (secret.value) {
          next = {
            ...connection,
            options: { ...connection.options, vnc: { ...connection.options.vnc, password: secret.value } },
          };
        }
      } catch (err: any) {
        toast('err', `读取 VNC 密码失败：${err?.message ?? String(err)}`);
      }
    }
    setConnectionDialog({ kind: next.kind, folder: next.folder, connection: next });
  };

  const removeFolderConnection = (id: string) => {
    const connection = folderConnections.find((item) => item.id === id);
    if (connection?.kind === 'vnc') {
      void api.saveConnectionSecret(id, '').catch(() => {});
    }
    setFolderConnections((prev) => prev.filter((item) => item.id !== id));
  };
  const saveFolderConnection = (
    connection: FolderConnection,
    kind: FolderConnection['kind'],
    host: SshHost,
    options: TerminalSessionOptions,
  ) => {
    if (kind === 'vnc') {
      const vnc = options.vnc;
      const save = Boolean(vnc?.savePassword && vnc.password);
      void api.saveConnectionSecret(connection.id, save && vnc?.password ? vnc.password : '').catch((err: any) => {
        toast('err', `保存 VNC 密码失败：${err?.message ?? String(err)}`);
      });
    }
    setFolderConnections((prev) => prev.map((item) => (
      item.id === connection.id ? { ...item, kind, host, options } : item
    )));
    toast('ok', `已更新连接「${host.name}」`);
  };
  const folderConnectionAddress = (connection: Pick<FolderConnection, 'kind' | 'host' | 'options'>) => {
    const options = connection.options;
    if (connection.kind === 'vnc') return `${options.vnc?.host ?? connection.host.host}:${options.vnc?.port ?? connection.host.port}`;
    if (connection.kind === 'telnet') return `${options.telnet?.host ?? connection.host.host}:${options.telnet?.port ?? connection.host.port}`;
    if (connection.kind === 'serial') return options.serial?.path ?? connection.host.host;
    if (connection.kind === 'tunnel') {
      return `${options.tunnel?.username ?? connection.host.username}@${options.tunnel?.host ?? connection.host.host}:${options.tunnel?.port ?? connection.host.port}`;
    }
    return `${connection.host.host}:${connection.host.port}`;
  };
  const findSshSessions = (host: SshHost) => sshSessions.filter((session) => {
    if (session.host.id === host.id) return true;
    if (session.kind && session.kind !== 'ssh') return false;
    return session.host.host === host.host
      && session.host.port === host.port
      && session.host.username === host.username;
  });
  const findFolderSessions = (connection: FolderConnection) => {
    const connectionAddress = folderConnectionAddress(connection);
    return sshSessions.filter((session) => {
      if (session.sourceConnectionId === connection.id) return true;
      const sessionKind = session.kind
        ?? (session.options?.vnc ? 'vnc' : session.options?.telnet ? 'telnet' : session.options?.serial ? 'serial' : session.options?.tunnel ? 'tunnel' : undefined);
      if (sessionKind !== connection.kind) return false;
      return folderConnectionAddress({
        kind: connection.kind,
        host: session.host,
        options: session.options ?? {},
      }) === connectionAddress;
    });
  };

  // 记住每个集群上次的视图与命名空间。
  useEffect(() => {
    if (mode !== 'k8s' || view === '__ssh') return;
    if (!meta?.connected || !meta.activeClusterId) return;
    if (stateClusterRef.current !== meta.activeClusterId) return;
    saveClusterState(meta.activeClusterId, { view, ns });
  }, [mode, meta?.connected, meta?.activeClusterId, view, ns]);

  const loadList = useCallback(async (key: string, namespace: string) => {
    setLoading(true);
    setError('');
    try {
      const parts = parseNamespaceValue(namespace);
      if (parts.includes('*')) {
        const res = await api.list(key, '*');
        setItems(res.items ?? []);
      } else if (parts.length <= 1) {
        const res = await api.list(key, parts[0]);
        setItems(res.items ?? []);
      } else {
        const results = await Promise.all(parts.map((part) => api.list(key, part)));
        const seen = new Set<string>();
        const merged: any[] = [];
        for (const result of results) {
          for (const item of result.items ?? []) {
            const itemKey = item.metadata?.uid ?? `${item.metadata?.namespace}/${item.metadata?.name}`;
            if (!seen.has(itemKey)) {
              seen.add(itemKey);
              merged.push(item);
            }
          }
        }
        setItems(merged);
      }
    } catch (err: any) {
      setItems([]);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!connected || !def) return;
    void loadList(def.key, ns);
  }, [connected, def, ns, loadList, activeClusterId]);

  // 资源用量：概览与 Pod 列表显示 CPU/内存（依赖 metrics-server）。
  useEffect(() => {
    if (!connected || !(view === 'overview' || view === 'pods')) {
      setMetrics(null);
      return;
    }
    let alive = true;
    const load = () => {
      api
        .metrics()
        .then((m) => alive && setMetrics(m))
        .catch(() => alive && setMetrics({ available: false, nodes: [], pods: [] }));
    };
    void load();
    const timer = window.setInterval(load, 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [connected, view, activeClusterId, dashRefresh, ns]);

  // 实时更新：收到 watch 事件后去抖刷新当前列表。
  useEffect(() => {
    if (!connected || !def || view === 'events' || !settings.liveRefresh) {
      setLiveState('off');
      return;
    }
    const parts = parseNamespaceValue(ns);
    const targets = parts.includes('*') ? ['*'] : parts;
    const sources = targets.map((target) => new EventSource(api.watchUrl(def.key, target)));
    let timer: number | undefined;
    let closed = false;
    const onMessage = () => {
      if (closed) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void loadList(def.key, ns), 350);
    };
    for (const es of sources) {
      es.onopen = () => setLiveState('live');
      es.onmessage = onMessage;
      es.onerror = () => setLiveState('off');
      es.addEventListener('end', () => setLiveState('off'));
    }
    return () => {
      closed = true;
      window.clearTimeout(timer);
      for (const es of sources) es.close();
    };
  }, [connected, def, ns, loadList, view, activeClusterId, settings.liveRefresh]);

  const switchContext = async (name: string) => {
    try {
      await api.switchContext(name);
      const r = await loadMeta();
      setSelected(null);
      setDashRefresh((k) => k + 1);
      if (r.meta.connected && def) await loadList(view, r.ns);
      toast('ok', `已切换到上下文：${name}`);
    } catch (err: any) {
      toast('err', err.message);
    }
  };

  const switchCluster = async (id: string) => {
    if (id === activeClusterId) return;
    try {
      await api.activateCluster(id);
      const r = await loadMeta();
      setSelected(null);
      setDashRefresh((k) => k + 1);
      if (r.meta.connected && def) await loadList(view, r.ns);
      const c = r.meta.clusters.find((x) => x.id === id);
      toast('ok', `已切换到集群「${c?.name ?? id}」`);
    } catch (err: any) {
      toast('err', err.message);
    }
  };

  const removeCluster = async (id: string, name: string) => {
    if (!window.confirm(`确定从控制台移除集群「${name}」吗？\n（只移除控制台里的登记，不会影响集群本身）`)) return;
    try {
      await api.removeCluster(id);
      const r = await loadMeta();
      setSelected(null);
      if (r.meta.connected) {
        setDashRefresh((k) => k + 1);
        if (def) await loadList(view, r.ns);
      }
      toast('ok', `已移除集群「${name}」`);
    } catch (err: any) {
      toast('err', err.message);
    }
  };

  const renameCluster = async (id: string, current: string) => {
    const name = await promptText({
      title: '重命名集群',
      label: '只改控制台里显示的名称',
      initialValue: current,
    });
    if (name === null || name === current) return;
    try {
      const m = await api.renameCluster(id, name);
      setMeta(m);
      toast('ok', `已重命名为「${name}」`);
    } catch (err: any) {
      toast('err', err.message);
    }
  };

  const afterConnect = useCallback(
    async (result: ConnectResult) => {
      setConnectOpen(false);
      const r = await loadMeta();
      setSelected(null);
      setDashRefresh((k) => k + 1);
      if (r.meta.connected && def) await loadList(view, r.ns);
      if (result.probe?.ok) {
        const added = r.meta.clusters.find((c) => c.id === r.meta.activeClusterId);
        toast('ok', `已连接集群${added ? `「${added.name}」` : ''}：发现 ${result.probe.namespaces ?? 0} 个命名空间`);
      } else {
        toast('err', `已连接集群，但探测失败：${result.probe?.error ?? '未知错误'}`);
      }
    },
    [loadList, loadMeta, toast, view],
  );

  const columns = useMemo(
    () => (def ? columnsFor(def.key, namespaceColumnVisible || !def.namespaced, metrics) : []),
    [def, namespaceColumnVisible, metrics],
  );

  const paletteViews = useMemo(
    () =>
      isSearchMode
        ? [{ key: '__local-search', label: '本地文件搜索', group: '工具', icon: 'search' }]
        : isKvmMode
        ? [{ key: '__kvm', label: '虚拟机管理', group: 'KVM', icon: 'kvm' }]
        : isSshMode
        ? [{ key: '__ssh', label: '连接', group: '连接', icon: 'connection' }]
        : [
            { key: 'overview', label: '集群概览', group: '集群', icon: 'overview' },
            { key: '__clusters', label: 'K8s 集群', group: '集群', icon: 'cluster' },
            { key: '__helm', label: 'Helm 发布', group: '集群', icon: 'backup' },
            { key: '__security', label: '安全中心', group: '集群', icon: 'warning' },
            ...catalog.map((r) => ({
              key: r.key,
              label: labelOf(r),
              group: CATEGORY_LABEL[r.category] ?? r.category,
              icon: RESOURCE_ICONS[r.key] ?? 'pods',
            })),
          ],
    [catalog, isKvmMode, isSearchMode, isSshMode],
  );

  const handlePaletteAction = useCallback(
    (action: string) => {
      switch (action) {
        case 'create':
          if (!readOnly) setCreateOpen(true);
          break;
        case 'refresh':
          if (view === 'overview') setDashRefresh((k) => k + 1);
          else if (view === '__ssh') void loadSshHosts();
          else if (view === '__clusters') void loadMeta().catch(() => {});
          else void loadList(view, ns);
          break;
        case 'connect':
          setConnectOpen(true);
          break;
        case 'ssh':
          setSshDialog({});
          break;
        case 'backup':
          setBackupOpen(true);
          break;
        case 'settings':
          setSettingsOpen(true);
          break;
        case 'theme':
      setSettings((prev) => ({ ...prev, theme: resolvedTheme(prev.theme) === 'dark' ? 'white' : 'dark' }));
          break;
      }
    },
    [loadList, loadMeta, loadSshHosts, ns, readOnly, view],
  );

  // 命令注册表：功能模块只注册命令，命令面板负责搜索、最近使用和触发。
  useEffect(() => {
    const commands: AppCommand[] = [];
    const actions =
      mode === 'search'
        ? [
            { id: 'theme', label: '切换深色 / 浅色主题', icon: 'sun', keywords: 'theme dark light' },
            { id: 'settings', label: '打开设置', icon: 'settings', keywords: 'settings preferences' },
          ]
      : mode === 'kvm'
        ? [
            { id: 'ssh', label: '添加 SSH 主机', icon: 'terminal', keywords: 'ssh host add kvm' },
            { id: 'theme', label: '切换深色 / 浅色主题', icon: 'sun', keywords: 'theme dark light' },
            { id: 'settings', label: '打开设置', icon: 'settings', keywords: 'settings preferences' },
          ]
      : mode === 'ssh'
        ? [
            { id: 'ssh', label: '添加 SSH 主机', icon: 'terminal', keywords: 'ssh host add connect' },
            { id: 'refresh', label: '刷新当前视图', icon: 'refresh', keywords: 'reload refresh' },
            { id: 'theme', label: '切换深色 / 浅色主题', icon: 'sun', keywords: 'theme dark light' },
            { id: 'settings', label: '打开设置', icon: 'settings', keywords: 'settings preferences' },
          ]
        : [
            { id: 'create', label: '创建资源（YAML）', icon: 'plus', keywords: 'create new yaml apply' },
            { id: 'refresh', label: '刷新当前视图', icon: 'refresh', keywords: 'reload refresh' },
            { id: 'connect', label: '添加 K8s 集群', icon: 'cluster', keywords: 'cluster kubeconfig add connect' },
            { id: 'backup', label: '备份与还原', icon: 'backup', keywords: 'backup restore export import yaml json' },
            { id: 'theme', label: '切换深色 / 浅色主题', icon: 'sun', keywords: 'theme dark light' },
            { id: 'settings', label: '打开设置', icon: 'settings', keywords: 'settings preferences' },
          ];
    for (const action of actions) {
      commands.push({
        id: `action:${action.id}`,
        group: '操作',
        label: action.label,
        icon: action.icon,
        keywords: action.keywords,
        run: () => handlePaletteAction(action.id),
      });
    }
    commands.push({
      id: 'terminal:local',
      group: '终端',
      label: '打开本地终端',
      hint: '本机 PowerShell / PTY',
      icon: 'terminal',
      keywords: 'local terminal pty powershell bash 本地终端',
      run: () => openLocalTerminal(),
    });
    if (mode !== 'ssh') {
      commands.push({
        id: 'portforward:manage',
        group: '网络',
        label: '端口转发管理',
        hint: 'Pod / Service 端口转发',
        icon: 'services',
        keywords: 'port forward 端口转发 tunnel',
        run: () => setPortForwardOpen(true),
      });
    }
    for (const viewItem of paletteViews) {
      commands.push({
        id: `view:${viewItem.key}`,
        group: '资源',
        label: viewItem.label,
        hint: viewItem.group,
        icon: viewItem.icon,
        keywords: `${viewItem.key} ${viewItem.group}`,
        run: () => openView(viewItem.key),
      });
    }
    if (mode !== 'ssh' && meta) {
      for (const cluster of meta.clusters) {
        commands.push({
          id: `cluster:${cluster.id}`,
          group: '集群',
          label: cluster.name,
          hint: cluster.server,
          icon: 'shell',
          keywords: `${cluster.currentContext} ${cluster.server}`,
          run: () => switchCluster(cluster.id),
        });
      }
      for (const namespace of ['*', ...namespaces]) {
        commands.push({
          id: `ns:${namespace}`,
          group: '命名空间',
          label: namespace === '*' ? '全部命名空间' : namespace,
          hint: '切换当前命名空间',
          icon: 'namespaces',
          keywords: namespace === '*' ? 'all namespaces' : namespace,
          run: () => setNs(namespace),
        });
      }
    }
    if (mode === 'ssh') {
      for (const host of sshHosts) {
        commands.push({
          id: `ssh:${host.id}`,
          group: '连接',
          label: host.name,
          hint: `${host.username}@${host.host}:${host.port}`,
          icon: 'terminal',
          keywords: `${host.host} ${host.username} ${host.group ?? ''} ssh`,
          run: () => openSshSession(host),
        });
      }
    }
    return registerCommands(commands);
  }, [mode, meta, namespaces, sshHosts, paletteViews, handlePaletteAction, openView, openSshSession, switchCluster, openLocalTerminal]);

  const visible = useMemo(() => {
    const rawNeedle = query.trim();
    const needle = searchCaseSensitive ? rawNeedle : rawNeedle.toLowerCase();
    let regex: RegExp | null = null;
    if (rawNeedle && searchRegex) {
      try {
        regex = new RegExp(rawNeedle, searchCaseSensitive ? '' : 'i');
      } catch {
        regex = null;
      }
    }
    const filtered = rawNeedle
      ? items.filter((o) => {
          const text = `${o.metadata?.name ?? ''} ${o.metadata?.namespace ?? ''} ${JSON.stringify(o.spec ?? {})} ${JSON.stringify(o.status ?? {})}`;
          if (searchRegex) {
            return regex ? regex.test(text) : (searchCaseSensitive ? text : text.toLowerCase()).includes(needle);
          }
          return (searchCaseSensitive ? text : text.toLowerCase()).includes(needle);
        })
      : items;
    if (!sort) return filtered;
    const col = columns.find((c) => c.label === sort.label);
    if (!col) return filtered;
    const value = (o: any) => (col.sort ? col.sort(o) : String(col.render(o) ?? ''));
    return [...filtered].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sort.dir;
      return String(av).localeCompare(String(bv)) * sort.dir;
    });
  }, [items, query, sort, columns, searchRegex, searchCaseSensitive]);

  const exportCsv = () => {
    if (!columns.length) return;
    const rows = [
      columns.map((column) => column.label),
      ...visible.map((object) =>
        columns.map((column) => nodeToText(column.render(object)) || String(column.sort?.(object) ?? '')),
      ),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
    const exportNamespace = parseNamespaceValue(ns).includes('*')
      ? 'all'
      : parseNamespaceValue(ns).join('+').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const filename = `${def?.key ?? 'resources'}-${exportNamespace}-${new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[:T]/g, '-')}.csv`;
    downloadText(filename, csv, 'text/csv;charset=utf-8');
    toast('ok', `已导出 ${visible.length} 条到 ${filename}`);
  };

  const currentTableWidths = tableWidths[view] ?? {};
  const startColumnResize = (event: ReactPointerEvent<HTMLElement>, label: string, baseWidth: number) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = currentTableWidths[label] ?? baseWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const width = Math.max(60, Math.min(600, startWidth + moveEvent.clientX - startX));
      setTableWidths((prev) => ({
        ...prev,
        [view]: { ...(prev[view] ?? {}), [label]: width },
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'col-resize';
  };

  if (bootError) {
    return (
      <div className="boot-error">
        <h1>运维工作台</h1>
        <p className="error-text">无法访问后端服务：{bootError}</p>
        <p className="muted">请确认服务已启动（<code>npm run demo</code> 或 <code>npm start</code>），并检查地址与访问令牌。</p>
      </div>
    );
  }

  if (!meta && !isSshMode && !isKvmMode && !isSearchMode) {
    return <div className="boot-error"><p className="muted">正在加载…</p></div>;
  }

  const grouped = catalog.reduce<Record<string, ResourceDef[]>>((acc, r) => {
    const label = CATEGORY_LABEL[r.category] ?? r.category;
    (acc[label] = acc[label] ?? []).push(r);
    return acc;
  }, {});
  const activeClusterName = meta?.clusters.find((c) => c.id === activeClusterId)?.name ?? meta?.currentContext ?? '';
  const refreshCurrent = () => {
    if (isSshMode) void loadSshHosts();
    else if (isClustersView) void loadMeta().catch((err) => toast('err', err.message));
    else if (isOverview) setDashRefresh((k) => k + 1);
    else if (connected) void loadList(view, ns);
  };

  const removeSshHost = (host: SshHost) => {
    if (!window.confirm(`删除 SSH 主机「${host.name}」？`)) return;
    void api
      .removeSshHost(host.id)
      .then(() => {
        toast('ok', '已删除 SSH 主机');
        void loadSshHosts();
      })
      .catch((err: any) => toast('err', err.message ?? String(err)));
  };

  const importOpenSshConfig = () => {
    void api.sshImportOpenSsh()
      .then((result) => {
        toast('ok', `已导入 ${result.imported} 台 OpenSSH 主机，跳过 ${result.skipped} 项`);
        void loadSshHosts();
      })
      .catch((err: any) => toast('err', err.message ?? String(err)));
  };

  const openSshSessionInNewTab = (host: SshHost) => {
    touchSshHost(host);
    setMode('ssh');
    localStorage.setItem(MODE_KEY, 'ssh');
    setView('__ssh');
    setSshPicker(false);
    setSshSplit(null);
    setSshSyncInput(false);
    const id = `ssh-${host.id}-${Date.now()}`;
    setSshSessions((prev) => [...prev, { id, host }]);
    setActiveSshId(id);
    setSshMaximized(false);
  };

  const openHostContextMenu = (event: ReactMouseEvent, host: SshHost) => {
    event.preventDefault();
    event.stopPropagation();
    setSshHostMenu({ ...clampMenuPosition(event.clientX, event.clientY, 250, 400), host });
  };

  const sshHostsElement = (
    <SshHosts
      hosts={sshHosts}
      onAdd={() => setSshDialog({})}
      onEdit={(host) => setSshDialog({ host })}
      onConnect={(host) => openSshSession(host)}
      onReconnect={(host) => openSshSession(host, true)}
        onRemove={removeSshHost}
        onContextMenu={openHostContextMenu}
        onToggleFavorite={(host) => void toggleSshFavorite(host)}
        onDetails={openSshHostDetail}
        onImport={importOpenSshConfig}
        extraConnectionCount={folderConnections.length}
    />
  );

  const sshFolderTree = buildSshFolderTree(sshFolders, sshHosts, folderConnections, sshQuery);
  const sshBroadcastRecipients = sshBroadcastTargets.filter((id) => (
    sshSessions.some((session) => session.id === id) || sshSplit?.id === id
  ));
  const sshFavoriteHosts = sshHosts.filter((host) => host.favorite);
  const favoriteFolderConnections = folderConnections.filter((connection) => connection.favorite);
  const sshRecentHosts = sshHosts
    .filter((host) => host.lastConnectedAt && !host.favorite)
    .sort((a, b) => new Date(b.lastConnectedAt ?? 0).getTime() - new Date(a.lastConnectedAt ?? 0).getTime())
    .slice(0, 5);
  const sshDetailHost = sshDetailHostId ? sshHosts.find((host) => host.id === sshDetailHostId) ?? null : null;
  const folderDetailConnection = folderDetailConnectionId ? folderConnections.find((connection) => connection.id === folderDetailConnectionId) ?? null : null;

  const toggleSshFolder = (key: string) => {
    setCollapsedSshFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const addSshFolder = async (parent?: string) => {
    const value = await promptText({
      title: parent ? `在「${parent}」下新建文件夹` : '新建文件夹',
      label: parent ? '输入子文件夹名称' : '输入文件夹名称，支持使用 / 创建多级目录',
      placeholder: parent ? '例如 数据库' : '例如 生产/数据库',
    });
    if (!value) return;
    const name = parent ? `${parent}/${value}` : value;
    try {
      await api.sshCreateFolder(name);
      setCollapsedSshFolders((prev) => {
        const next = new Set(prev);
        let current = '';
        for (const part of normalizeFolderPath(name).split('/')) {
          current = current ? `${current}/${part}` : part;
          next.delete(current);
        }
        return next;
      });
      toast('ok', `已新建文件夹「${normalizeFolderPath(name)}」`);
      void loadSshHosts();
    } catch (err: any) {
      toast('err', err.message ?? String(err));
    }
  };
  const renameSshFolder = async (from: string) => {
    const to = await promptText({ title: '重命名文件夹', initialValue: from, label: '支持移动路径，例如 生产/数据库' });
    const target = normalizeFolderPath(to ?? '');
    const source = normalizeFolderPath(from);
    if (!target || target === source) return;
    try {
      await api.sshRenameFolder(source, target);
      toast('ok', '已重命名文件夹');
      setFolderConnections((prev) => prev.map((connection) => {
        if (connection.folder === source) return { ...connection, folder: target };
        if (connection.folder.startsWith(`${source}/`)) return { ...connection, folder: `${target}${connection.folder.slice(source.length)}` };
        return connection;
      }));
      void loadSshHosts();
    } catch (err: any) {
      toast('err', err.message ?? String(err));
    }
  };
  const deleteSshFolder = (name: string) => {
    if (!window.confirm(`删除文件夹「${name}」？\n文件夹及其子文件夹内的 SSH 主机会移到未分组；其他连接会从列表移除。`)) return;
    void api
      .sshDeleteFolder(name)
        .then(() => {
          toast('ok', '已删除文件夹');
          for (const connection of folderConnections) {
            if ((connection.folder === name || connection.folder.startsWith(`${name}/`)) && connection.kind === 'vnc') {
              void api.saveConnectionSecret(connection.id, '').catch(() => {});
            }
          }
          setFolderConnections((prev) => prev.filter((connection) => connection.folder !== name && !connection.folder.startsWith(`${name}/`)));
        void loadSshHosts();
      })
      .catch((err: any) => toast('err', err.message ?? String(err)));
  };
  const moveSshHostToFolder = async (hostId: string, folder: string) => {
    const host = sshHosts.find((h) => h.id === hostId);
    if (!host || (host.group ?? '') === folder) return;
    try {
      await api.saveSshHost({
        id: host.id,
        name: host.name,
        host: host.host,
        port: host.port,
        username: host.username,
        auth: host.auth,
        keyPath: host.keyPath,
        group: folder || undefined,
      });
      toast('ok', folder ? `已移动到文件夹「${folder}」` : '已移到未分组');
      await loadSshHosts();
    } catch (err: any) {
      toast('err', err.message ?? String(err));
    }
  };
  const folderDragProps = (key: string, folder: string) => ({
    onDragOver: (e: ReactDragEvent<HTMLDivElement>) => {
      const dt = e.dataTransfer;
      if (!dt) return;
      if (!draggingHostId && !Array.from(dt.types ?? []).includes('text/plain')) return;
      e.preventDefault();
      dt.dropEffect = 'move';
      if (dragOverFolder !== key) setDragOverFolder(key);
    },
    onDragLeave: () => {
      if (dragOverFolder === key) setDragOverFolder(null);
    },
    onDrop: (e: ReactDragEvent<HTMLDivElement>) => {
      e.preventDefault();
      const id = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || draggingHostId;
      setDragOverFolder(null);
      setDraggingHostId(null);
      if (id) void moveSshHostToFolder(id, folder);
    },
  });

  const renderSshFolderNode = (node: SshFolderNode): ReactNode => {
    const collapsed = collapsedSshFolders.has(node.name);
    const { hosts, connections } = node;
    return (
      <div className="ssh-folder" key={node.name}>
        <div
          className={`ssh-folder-row ${dragOverFolder === node.name ? 'drag-over' : ''}`}
          {...folderDragProps(node.name, node.name)}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setSshFolderMenu({ ...clampMenuPosition(event.clientX, event.clientY, 220, 220), folder: node.name });
          }}
        >
          <button
            className="ssh-folder-toggle"
            title={collapsed ? '展开' : '折叠'}
            aria-label={`${collapsed ? '展开' : '折叠'}文件夹 ${node.name}`}
            onClick={() => toggleSshFolder(node.name)}
          >
            {collapsed ? '▸' : '▾'}
          </button>
          <span className="ssh-folder-glyph"><FolderIcon size={14} /></span>
          <span className="ssh-folder-name" title={node.name}>{node.label}</span>
          <span className="ssh-folder-count">{node.total}</span>
          <button className="ssh-folder-act" title="新建子文件夹" aria-label={`在 ${node.name} 下新建文件夹`} onClick={() => void addSshFolder(node.name)}>＋</button>
          <button className="ssh-folder-act" title="重命名文件夹" aria-label={`重命名文件夹 ${node.name}`} onClick={() => void renameSshFolder(node.name)}>✎</button>
          <button className="ssh-folder-act" title="删除文件夹" aria-label={`删除文件夹 ${node.name}`} onClick={() => void deleteSshFolder(node.name)}>×</button>
        </div>
        {!collapsed && (
          <div className="ssh-folder-children">
            {hosts.map((host) => (
              <button
                key={host.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', host.id);
                  e.dataTransfer.effectAllowed = 'move';
                  setDraggingHostId(host.id);
                }}
                onDragEnd={() => {
                  setDraggingHostId(null);
                  setDragOverFolder(null);
                }}
                className={`nav-item ssh-host-item ${draggingHostId === host.id ? 'dragging' : ''}`}
                title={`${host.username}@${host.host}:${host.port}（可拖动到文件夹）`}
                onClick={() => openSshSession(host)}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  if (findSshSessions(host).length) openSshSession(host, true);
                }}
                onContextMenu={(event) => openHostContextMenu(event, host)}
              >
                <AssetIcon kind="auto" host={host} size={18} />
                <span>{host.name}</span>
              </button>
            ))}
            {connections.map((connection) => (
              <div
                key={connection.id}
                className="nav-item ssh-host-item folder-connection"
                role="button"
                tabIndex={0}
                title={connection.host.name}
                onClick={() => void openFolderConnection(connection)}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  if (findFolderSessions(connection).length) void openFolderConnection(connection, false, true);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    void openFolderConnection(connection);
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
            setFolderConnectionMenu({ ...clampMenuPosition(event.clientX, event.clientY, 230, 320), connection });
                }}
              >
                <AssetIcon
                  kind={folderConnectionIconKind(connection)}
                  host={connection.host}
                  size={18}
                />
                <span>{connection.host.name}</span>
                {connection.favorite && <StarIcon size={12} filled />}
                <button
                  className="ssh-folder-act"
                  title="删除连接"
                  aria-label={`删除连接 ${connection.host.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    removeFolderConnection(connection.id);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
            {node.children.map((child) => renderSshFolderNode(child))}
            {hosts.length === 0 && connections.length === 0 && node.children.length === 0 && (
              <div className="ssh-folder-empty">空文件夹</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const appHeader = (
    <AppHeader
      mode={mode}
      onSwitch={switchMode}
      theme={resolvedTheme(settings.theme)}
      onToggleTheme={() => setSettings({ ...settings, theme: resolvedTheme(settings.theme) === 'dark' ? 'white' : 'dark' })}
      onOpenPalette={() => setPaletteOpen(true)}
      onOpenSettings={() => setSettingsOpen(true)}
      onLock={settings.lock ? () => setLocked(true) : undefined}
      showSidebarToggle={mode !== 'ssh' || !sshTerminalExpanded}
      sidebarCollapsed={activeSidebar.collapsed}
      onToggleSidebar={toggleSidebar}
    />
  );
  const terminalAppearance = terminalAppearanceFromSettings(settings, resolvedTheme(settings.theme));
  const appGridStyle = sshTerminalExpanded
    ? undefined
    : activeSidebar.collapsed
      ? { gridTemplateColumns: isSshMode ? 'minmax(0, 1fr)' : '92px minmax(0, 1fr)' }
      : { gridTemplateColumns: isSshMode ? `${activeSidebar.width}px minmax(0, 1fr)` : `92px ${activeSidebar.width}px minmax(0, 1fr)` };
  const workspacePanelStyle = { '--workspace-sidebar-width': `${activeSidebar.width}px` } as CSSProperties;

  if (mode === 'kvm') {
    return (
      <div className="app-shell">
        {appHeader}
        <div className={`app kvm-mode ${activeSidebar.collapsed ? 'sidebar-collapsed' : ''}`} style={workspacePanelStyle}>
          <main className="main">
            <Suspense fallback={<div className="kvm-loading">正在加载 KVM 模块…</div>}>
              <KvmManager hosts={sshHosts} onAddHost={() => setSshDialog({})} onToast={toast} />
            </Suspense>
          </main>
          {!activeSidebar.collapsed && (
            <SidebarResizeHandle
              left={activeSidebar.width}
              width={activeSidebar.width}
              min={SIDEBAR_LIMITS[activeSidebarKey].min}
              max={SIDEBAR_LIMITS[activeSidebarKey].max}
              defaultWidth={SIDEBAR_LIMITS[activeSidebarKey].defaultWidth}
              onChange={(width) => {
                setLayoutPrefs((prev) => ({
                  ...prev,
                  [activeSidebarKey]: { ...prev[activeSidebarKey], width },
                }));
              }}
            />
          )}
        </div>
        {sshDialog && (
          <SshHostDialog
            host={sshDialog.host}
            hosts={sshHosts}
            initialGroup={sshDialog.group}
            secureStorage={sshSecureStorage}
            folders={sshFolders}
            onClose={() => setSshDialog(null)}
            onSaved={(host) => {
              setSshDialog(null);
              toast('ok', `已保存 SSH 主机「${host.name}」`);
              void loadSshHosts();
            }}
            onChanged={() => void loadSshHosts()}
            onError={(message) => toast('err', message)}
          />
        )}
        {settingsOpen && <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} />}
        {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
        <PromptHost />
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'search') {
    return (
      <div className="app-shell">
        {appHeader}
        <div className={`app search-mode ${activeSidebar.collapsed ? 'sidebar-collapsed' : ''}`} style={workspacePanelStyle}>
          <main className="main">
            <Suspense fallback={<div className="kvm-loading">正在加载本地搜索…</div>}>
              <LocalSearch />
            </Suspense>
          </main>
          {!activeSidebar.collapsed && (
            <SidebarResizeHandle
              left={activeSidebar.width}
              width={activeSidebar.width}
              min={SIDEBAR_LIMITS[activeSidebarKey].min}
              max={SIDEBAR_LIMITS[activeSidebarKey].max}
              defaultWidth={SIDEBAR_LIMITS[activeSidebarKey].defaultWidth}
              onChange={(width) => {
                setLayoutPrefs((prev) => ({
                  ...prev,
                  [activeSidebarKey]: { ...prev[activeSidebarKey], width },
                }));
              }}
            />
          )}
        </div>
        {settingsOpen && <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} />}
        {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
        <PromptHost />
        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {appHeader}
      <div
        className={`app ${isSshMode ? 'ssh-mode' : ''} ${sshTerminalExpanded ? 'terminal-expanded' : ''} ${activeSidebar.collapsed ? 'sidebar-collapsed' : ''}`}
        style={appGridStyle}
      >
      <aside className="cluster-rail" aria-label={isSshMode ? '连接' : 'K8s 集群'}>
        {isSshMode ? (
          <>
        <div className="rail-title">连接</div>
            {sshHosts.map((h) => (
              <div key={h.id} className="rail-item">
                <button
                  className="rail-main"
                  title={`${h.username}@${h.host}:${h.port}`}
                  onClick={() => openSshSession(h)}
                >
                  <AssetIcon kind="auto" host={h} size={28} className="rail-asset-icon" />
                  <span className="rail-name">{h.name}</span>
                </button>
              </div>
            ))}
            <button className="rail-add" title="添加 SSH 主机" aria-label="添加 SSH 主机" onClick={() => setSshDialog({})}>＋ SSH</button>
          </>
        ) : (
        <>
        <div className="rail-title">K8s</div>
        {meta!.clusters.map((c) => (
          <div key={c.id} className={`rail-item ${c.id === activeClusterId ? 'active' : ''}`}>
            <button className="rail-main" title={`${c.name}\n${c.server}`} onClick={() => void switchCluster(c.id)}>
              <span className="rail-avatar">{c.name.slice(0, 1).toUpperCase()}</span>
              <span className="rail-name">{c.name}</span>
            </button>
            <button
              className="rail-rename"
              title="重命名集群"
              aria-label={`重命名集群 ${c.name}`}
              onClick={() => void renameCluster(c.id, c.name)}
            >
              ✎
            </button>
            <button
              className="rail-remove"
              title="移除集群"
              aria-label={`移除集群 ${c.name}`}
              onClick={() => void removeCluster(c.id, c.name)}
            >
              ×
            </button>
          </div>
        ))}
        <button className="rail-add" title="添加 K8s 集群" aria-label="添加 K8s 集群" onClick={() => setConnectOpen(true)}>＋ K8s</button>
        </>
        )}
      </aside>

      <aside className="sidebar">
          {!isSshMode && connected && meta && meta.contexts.length > 1 && (
          <div className="side-block">
            <div className="side-label">上下文</div>
            <select className="field" value={meta.currentContext} onChange={(e) => void switchContext(e.target.value)} title={meta.currentContext}>
              {meta.contexts.map((c) => (
                <option key={c.name} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
        )}
        {!isSshMode && connected && meta && <div className="side-hint side-server" title={meta.server}>{meta.server}</div>}

        {!isSshMode && connected && (
          <div className="side-block">
            <div className="side-label">命名空间</div>
            <NamespaceMultiSelect value={ns} namespaces={namespaces} onChange={setNs} />
          </div>
        )}

        <nav className="nav">
          {isSshMode ? (
            <div className="nav-group ssh-nav">
                  <div className="ssh-quick-bar">
                    <button
                      className={`ssh-quick-btn ${sshSessions.length > 0 && !sshPicker ? '' : 'active'}`}
                      title="全部主机"
                      aria-label="全部主机"
                      onClick={() => {
                        setSshPicker(true);
                        setSshMaximized(false);
                        setView('__ssh');
                        void loadSshHosts();
                      }}
                    >
                      <Icon name="overview" size={15} />
                    </button>
                    <button
                      className={`ssh-quick-btn ${sshSessions.some((s) => s.kind === 'local' && s.id === activeSshId) ? 'active' : ''}`}
                      title="打开本机 PowerShell 终端"
                      aria-label="本地终端"
                      onClick={openLocalTerminal}
                    >
                      <Icon name="terminal" size={15} />
                    </button>
                    <button
                      className="ssh-quick-btn"
                      title="新建 Telnet / 串口 / VNC 连接"
                      aria-label="新建连接"
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        setNewSessionMenu(clampMenuPosition(rect.right + 6, rect.bottom + 4, 190, 260));
                      }}
                    >
                      <Icon name="plus" size={15} />
                    </button>
                    <span className="ssh-quick-spacer" />
                    <button className="nav-title-add" title="新建文件夹" aria-label="新建文件夹" onClick={() => void addSshFolder()}>
                      <Icon name="folderPlus" size={15} />
                    </button>
                  </div>
                  <input
                    className="side-search"
                    placeholder="搜索主机 / IP / 分组"
                    value={sshQuery}
                    onChange={(e) => setSshQuery(e.target.value)}
                  />
              {(sshFavoriteHosts.length > 0 || favoriteFolderConnections.length > 0) && (
                <div className="asset-quick-section">
                  <div className="asset-quick-heading">
                    <span>收藏</span><span>{sshFavoriteHosts.length + favoriteFolderConnections.length}</span>
                  </div>
                  {sshFavoriteHosts.map((host) => (
                    <button
                      key={`favorite-${host.id}`}
                      className="nav-item ssh-host-item asset-quick-host"
                      onClick={() => openSshSession(host)}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        if (findSshSessions(host).length) openSshSession(host, true);
                      }}
                      onContextMenu={(event) => openHostContextMenu(event, host)}
                    >
                      <AssetIcon kind="auto" host={host} size={18} />
                      <span>{host.name}</span>
                      <StarIcon size={13} filled />
                    </button>
                  ))}
                  {favoriteFolderConnections.map((connection) => (
                    <button
                      key={`favorite-${connection.id}`}
                      className="nav-item ssh-host-item asset-quick-host"
                      onClick={() => void openFolderConnection(connection)}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        if (findFolderSessions(connection).length) void openFolderConnection(connection, false, true);
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setFolderConnectionMenu({ ...clampMenuPosition(event.clientX, event.clientY, 230, 320), connection });
                      }}
                    >
                      <AssetIcon kind={folderConnectionIconKind(connection)} host={connection.host} size={18} />
                      <span>{connection.host.name}</span>
                      <StarIcon size={13} filled />
                    </button>
                  ))}
                </div>
              )}
              {sshRecentHosts.length > 0 && (
                <div className="asset-quick-section">
                  <div className="asset-quick-heading">
                    <span>最近连接</span><span>{sshRecentHosts.length}</span>
                  </div>
                  {sshRecentHosts.map((host) => (
                    <button
                      key={`recent-${host.id}`}
                      className="nav-item ssh-host-item asset-quick-host"
                      onClick={() => openSshSession(host)}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        if (findSshSessions(host).length) openSshSession(host, true);
                      }}
                      onContextMenu={(event) => openHostContextMenu(event, host)}
                    >
                      <AssetIcon kind="auto" host={host} size={18} />
                      <span>{host.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {sshFolderTree.roots.map((node) => renderSshFolderNode(node))}
              {sshFolderTree.ungrouped.length > 0 && (
                <div className="ssh-folder" key="__ungrouped">
                  <div className={`ssh-folder-row ${dragOverFolder === '__ungrouped' ? 'drag-over' : ''}`} {...folderDragProps('__ungrouped', '')}>
                    <button
                      className="ssh-folder-toggle"
                      title={collapsedSshFolders.has('__ungrouped') ? '展开' : '折叠'}
                      onClick={() => toggleSshFolder('__ungrouped')}
                    >
                      {collapsedSshFolders.has('__ungrouped') ? '▸' : '▾'}
                    </button>
                    <span className="ssh-folder-glyph"><FolderIcon size={14} /></span>
                    <span className="ssh-folder-name muted">未分组</span>
                    <span className="ssh-folder-count">{sshFolderTree.ungrouped.length}</span>
                  </div>
                  {!collapsedSshFolders.has('__ungrouped') && (
                    <div className="ssh-folder-children">
                    {sshFolderTree.ungrouped.map((host) => (
                      <button
                      key={host.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', host.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDraggingHostId(host.id);
                      }}
                      onDragEnd={() => {
                        setDraggingHostId(null);
                        setDragOverFolder(null);
                      }}
                      className={`nav-item ssh-host-item ${draggingHostId === host.id ? 'dragging' : ''}`}
                      title={`${host.username}@${host.host}:${host.port}（可拖动到文件夹）`}
                      onClick={() => openSshSession(host)}
                      onContextMenu={(event) => openHostContextMenu(event, host)}
                      >
                        <AssetIcon kind="auto" host={host} size={18} />
                        <span>{host.name}</span>
                      </button>
                    ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              <button
                className={`nav-item nav-overview ${view === 'overview' ? 'active' : ''}`}
                onClick={() => openView('overview')}
              >
                <Icon name="overview" size={15} />
                <span>概览</span>
              </button>
              <div className="nav-group">
                <div className="nav-title">集群</div>
                <button className={`nav-item ${isClustersView ? 'active' : ''}`} onClick={() => openView('__clusters')}>
                  <Icon name="cluster" size={15} />
                  <span>K8s 集群</span>
                </button>
                <button className={`nav-item ${isHelmView ? 'active' : ''}`} onClick={() => openView('__helm')}>
                  <Icon name="backup" size={15} />
                  <span>Helm 发布</span>
                </button>
                <button className={`nav-item ${isSecurityView ? 'active' : ''}`} onClick={() => openView('__security')}>
                  <Icon name="warning" size={15} />
                  <span>安全中心</span>
                </button>
              </div>
              {connected &&
                GROUP_ORDER.filter((label) => grouped[label]?.length).map((label) => {
                  const resources = grouped[label] ?? [];
                  return (
                    <div className="nav-group" key={label}>
                      <div className="nav-title">{label}</div>
                      {resources.map((r) => (
                        <button
                          key={r.key}
                          className={`nav-item ${view === r.key ? 'active' : ''}`}
                          onClick={() => openView(r.key)}
                        >
                          <Icon name={RESOURCE_ICONS[r.key] ?? 'pods'} size={15} />
                          <span>{labelOf(r)}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
            </>
          )}
        </nav>

        <div className="side-footer">
          {!isSshMode && meta?.demo && <span className="pill info">演示</span>}
          {!isSshMode && readOnly && <span className="pill warn">只读</span>}
          {!isSshMode && (
            <button className="icon-btn" title="备份与还原" aria-label="备份与还原" onClick={() => setBackupOpen(true)}>
              <Icon name="backup" size={14} />
            </button>
          )}
          {!isSshMode && (
            <button className="icon-btn" title="端口转发管理" aria-label="端口转发管理" onClick={() => setPortForwardOpen(true)}>
              <Icon name="services" size={14} />
            </button>
          )}
          {!isSshMode && <span className={`live-dot ${liveState}`} title={liveState === 'live' ? '实时连接正常' : '实时连接断开'} />}
        </div>
      </aside>

      {!sshTerminalExpanded && !activeSidebar.collapsed && (
        <SidebarResizeHandle
          left={isSshMode ? activeSidebar.width : 92 + activeSidebar.width}
          width={activeSidebar.width}
          min={SIDEBAR_LIMITS[activeSidebarKey].min}
          max={SIDEBAR_LIMITS[activeSidebarKey].max}
          defaultWidth={SIDEBAR_LIMITS[activeSidebarKey].defaultWidth}
          onChange={(width) => {
            setLayoutPrefs((prev) => ({
              ...prev,
              [activeSidebarKey]: { ...prev[activeSidebarKey], width },
            }));
          }}
        />
      )}

      <main className="main">
        {mode === 'ssh' && sshSessions.length > 0 ? (
          <div className="ssh-workspace">
            <div className="ssh-tabs" role="tablist" aria-label="SSH 会话">
              {sshSessions.map((session) => (
                <div
                  key={session.id}
                  role="tab"
                  aria-selected={session.id === activeSshId && !sshPicker}
                  className={`ssh-tab ${session.id === activeSshId && !sshPicker ? 'active' : ''}`}
                  title={
                    session.kind && session.kind !== 'ssh'
                      ? session.host.name
                      : `${session.host.username}@${session.host.host}:${session.host.port}`
                  }
                    onClick={() => {
                      setSshPicker(false);
                      setSshSplit(null);
                      setSshSyncInput(false);
                      setActiveSshId(session.id);
                    }}
                    onMouseDown={(event) => {
                      if (event.button === 1 && event.altKey) {
                        event.preventDefault();
                        if (!session.kind || session.kind === 'ssh') toggleSshBroadcastTarget(session.id);
                      }
                    }}
                >
                  <Icon name="terminal" size={12} />
                  <span className="ssh-tab-name">{session.kind === 'local' ? '本地终端' : session.host.name}</span>
                  <button
                    className="ssh-tab-close"
                    title="关闭会话"
                    aria-label={`关闭会话 ${session.host.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeSshSession(session.id);
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
              <button
                className="ssh-local-plus"
                title="打开本地终端"
                aria-label="打开本地终端"
                onClick={openLocalTerminal}
              >
                ＋
              </button>
              {sshSplit && (
                <label className="ssh-sync-toggle" title="同步输入：在任一分屏输入的命令会同步发送到其他分屏">
                  <input type="checkbox" checked={sshSyncInput} onChange={(e) => setSshSyncInput(e.target.checked)} />
                  同步输入
                </label>
              )}
              {sshSessions.some((session) => !session.kind || session.kind === 'ssh') && (
                <button
                  className={`btn tiny ssh-broadcast-btn ${sshBroadcastRecipients.length ? 'primary' : ''}`}
                  title="广播输入：将当前终端的输入发送到选中的 SSH 会话"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setSshBroadcastMenu((prev) => (prev ? null : clampMenuPosition(rect.left, rect.bottom + 4, 260, 320)));
                  }}
                >
                  <Icon name="broadcast" size={13} />
                  广播输入{sshBroadcastRecipients.length ? ` (${sshBroadcastRecipients.length})` : ''}
                </button>
              )}
              <div className="ssh-tabs-spacer" />
              <button
                className="btn tiny"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
          setNewSessionMenu(clampMenuPosition(rect.left, rect.bottom + 4, 190, 260));
                }}
              >
                ＋ 新会话
              </button>
            </div>
            {sshPicker || !activeSshId ? sshHostsElement : null}
            <div
              className={`ssh-panes ${sshSplit ? (sshSplitDir === 'vertical' ? 'split-vertical' : 'split-horizontal') : ''}`}
              style={{ display: sshPicker || !activeSshId ? 'none' : 'flex', '--ssh-split-ratio': sshSplitRatio } as CSSProperties}
            >
                {sshSessions.map((session) => (
                  <div
                    key={session.id}
                    className="ssh-pane"
                    style={{ display: session.id === activeSshId ? 'flex' : 'none' }}
                  >
                    {session.kind === 'local' ? (
                      <Suspense fallback={<div className="kvm-loading">正在加载本地终端…</div>}>
                        <LocalTerminal
                          visible={session.id === activeSshId && !sshPicker}
                          fullscreen={sshMaximized}
                          theme={resolvedTheme(settings.theme)}
                          fontSize={settings.terminalFontSize}
                          appearance={terminalAppearance}
                          onToggleFullscreen={() => setSshMaximized((v) => !v)}
                          onClose={() => closeSshSession(session.id)}
                        />
                      </Suspense>
                    ) : session.kind === 'telnet' || session.kind === 'serial' ? (
                      <Suspense fallback={<div className="kvm-loading">正在加载终端…</div>}>
                        <SocketTerminal
                        url={
                          session.kind === 'telnet'
                            ? api.telnetWsUrl(
                                session.options?.telnet?.host ?? session.host.host,
                                session.options?.telnet?.port ?? session.host.port,
                              )
                            : api.serialWsUrl(
                                session.options?.serial?.path ?? session.host.host,
                                session.options?.serial?.baudRate ?? 115200,
                                session.options?.serial?.dataBits ?? 8,
                                session.options?.serial?.stopBits ?? 1,
                                session.options?.serial?.parity ?? 'none',
                              )
                        }
                        title={session.kind === 'telnet' ? 'Telnet' : '串口'}
                        subtitle={
                          session.kind === 'telnet'
                            ? `${session.options?.telnet?.host ?? session.host.host}:${session.options?.telnet?.port ?? session.host.port}`
                            : `${session.options?.serial?.path ?? session.host.host} · ${session.options?.serial?.baudRate ?? 115200} bps`
                        }
                        visible={session.id === activeSshId && !sshPicker}
                        theme={resolvedTheme(settings.theme)}
                        fontSize={settings.terminalFontSize}
                        appearance={terminalAppearance}
                          onClose={() => closeSshSession(session.id)}
                        />
                      </Suspense>
                    ) : session.kind === 'vnc' ? (
                      <Suspense fallback={<div className="kvm-loading">正在加载 VNC…</div>}>
                        <VncPanel
                          host={session.options?.vnc?.host ?? session.host.host}
                          port={session.options?.vnc?.port ?? session.host.port}
                          password={session.options?.vnc?.password}
                          visible={session.id === activeSshId && !sshPicker}
                          onClose={() => closeSshSession(session.id)}
                        />
                      </Suspense>
                    ) : session.kind === 'tunnel' && session.options?.tunnel ? (
                      <SshTunnelPanel
                        options={session.options.tunnel}
                        visible={session.id === activeSshId && !sshPicker}
                        onClose={() => closeSshSession(session.id)}
                      />
                    ) : (
                      <Suspense fallback={<div className="kvm-loading">正在加载 SSH 终端…</div>}>
                        <SshTerminal
                        host={session.host}
                        visible={session.id === activeSshId && !sshPicker}
                        fullscreen={sshMaximized}
                        theme={resolvedTheme(settings.theme)}
                        fontSize={settings.terminalFontSize}
                        appearance={terminalAppearance}
                        onToggleFullscreen={() => setSshMaximized((v) => !v)}
                        onOpenAppearance={() => setSettingsOpen(true)}
                        onClose={() => closeSshSession(session.id)}
                        onOpenNewTab={() => {
                          const id = `ssh-${session.host.id}-${Date.now()}`;
                          setSshSessions((prev) => [...prev, { id, host: session.host }]);
                          setActiveSshId(id);
                        }}
                        syncInput={sshSyncInput}
                        syncId={session.id}
                        broadcastEnabled={sshBroadcastRecipients.length > 0}
                        broadcastTargets={sshBroadcastRecipients}
                        onSplit={
                          sshSplit
                            ? undefined
                            : (direction) => {
                                const id = `ssh-split-${session.id}-${Date.now()}`;
                                setSshSplitDir(direction);
                                setSshSplit({ id, host: session.host });
                                setSshSyncInput(false);
                              }
                        }
                          onUnsplit={
                          sshSplit
                            ? () => {
                                setSshSplit(null);
                                setSshSyncInput(false);
                              }
                            : undefined
                          }
                        />
                      </Suspense>
                    )}
                  </div>
                ))}
                {sshSplit && (
                  <div className="ssh-pane ssh-split-pane">
                    <Suspense fallback={<div className="kvm-loading">正在加载 SSH 终端…</div>}>
                      <SshTerminal
                      host={sshSplit.host}
                      visible={!sshPicker}
                      fullscreen={sshMaximized}
                      theme={resolvedTheme(settings.theme)}
                      fontSize={settings.terminalFontSize}
                      appearance={terminalAppearance}
                      syncInput={sshSyncInput}
                      syncId={sshSplit.id}
                      broadcastEnabled={sshBroadcastRecipients.length > 0}
                      broadcastTargets={sshBroadcastRecipients}
                      onToggleFullscreen={() => setSshMaximized((v) => !v)}
                      onOpenAppearance={() => setSettingsOpen(true)}
                      onUnsplit={() => {
                        setSshSplit(null);
                        setSshSyncInput(false);
                      }}
                      onClose={() => {
                        setSshSplit(null);
                        setSshSyncInput(false);
                        }}
                      />
                    </Suspense>
                  </div>
                )}
                {sshSplit && !sshPicker && (
                  <SplitResizeHandle
                    orientation={sshSplitDir === 'vertical' ? 'vertical' : 'horizontal'}
                    ratio={sshSplitRatio}
                    onChange={setSshSplitRatio}
                  />
                )}
            </div>
          </div>
        ) : (
          <>
        {!isSshMode && k8sTabs.length > 0 && (
          <div className="k8s-tabs" role="tablist" aria-label="K8s 工作区标签">
            {k8sTabs.map((tabKey) => (
              <div
                key={tabKey}
                role="tab"
                aria-selected={view === tabKey}
                className={`k8s-tab ${view === tabKey ? 'active' : ''}`}
                onClick={() => openView(tabKey)}
                onContextMenu={(event) => {
                  event.preventDefault();
      setK8sTabMenu({ ...clampMenuPosition(event.clientX, event.clientY, 190, 180), key: tabKey });
                }}
              >
                <span className="k8s-tab-label">{labelForWorkspaceTab(tabKey)}</span>
                <button
                  className="k8s-tab-close"
                  title="关闭标签"
                  aria-label={`关闭标签 ${labelForWorkspaceTab(tabKey)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeK8sTab(tabKey);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {k8sTabMenu && (
          <div
            className="k8s-tab-menu"
            style={{ left: k8sTabMenu.x, top: k8sTabMenu.y }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button onClick={() => { closeK8sTab(k8sTabMenu.key); setK8sTabMenu(null); }}>关闭当前标签</button>
            <button onClick={() => { closeOtherK8sTabs(k8sTabMenu.key); setK8sTabMenu(null); }}>关闭其他标签</button>
            <button onClick={() => { closeRightK8sTabs(k8sTabMenu.key); setK8sTabMenu(null); }}>关闭右侧标签</button>
            <button onClick={() => { closeAllK8sTabs(); setK8sTabMenu(null); }}>关闭全部标签</button>
          </div>
        )}
        <header className="topbar">
          <div className="title">
            <span className="eyebrow">{isSshMode ? '连接模块' : isHelmView ? 'Helm' : isSecurityView ? '安全中心' : isClustersView ? '集群' : isOverview ? `集群 · ${activeClusterName}` : CATEGORY_LABEL[def?.category ?? ''] ?? ''}</span>
            <h1>
              {isSshMode ? '连接' : isHelmView ? 'Helm 发布' : isSecurityView ? '安全中心' : isClustersView ? 'K8s 集群' : isOverview ? '集群概览' : labelOf(def) || '资源'}
              {!isSshMode && !isOverview && !isClustersView && def?.namespaced && ns !== '*' ? <span className="muted"> · {namespaceValueLabel(ns)}</span> : null}
            </h1>
          </div>
          <div className="toolbar">
            {!isSshMode && !isOverview && !isClustersView && !isHelmView && !isSecurityView && connected && (
              <div className="search-box">
                <Icon name="search" size={14} />
                <input
                  ref={searchRef}
                  className="search"
                  placeholder="按名称、标签、镜像、状态过滤（/）"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            )}
            {!isSshMode && !isOverview && !isClustersView && !isHelmView && !isSecurityView && connected && (
              <>
                <button
                  className={`btn tiny ${searchRegex ? 'primary' : ''}`}
                  title="正则表达式搜索"
                  onClick={() => setSearchRegex((value) => !value)}
                >
                  .*
                </button>
                <button
                  className={`btn tiny ${searchCaseSensitive ? 'primary' : ''}`}
                  title="区分大小写"
                  onClick={() => setSearchCaseSensitive((value) => !value)}
                >
                  Aa
                </button>
                <button className="btn tiny" title="导出当前过滤结果为 CSV" onClick={exportCsv}>
                  导出 CSV
                </button>
              </>
            )}
            <button
              className="btn"
              onClick={refreshCurrent}
              disabled={loading}
            >
              <Icon name="refresh" size={14} />
              {loading ? '加载中…' : '刷新'}
            </button>
            {!isSshMode && isClustersView && (
              <button className="btn primary" onClick={() => setConnectOpen(true)}>
                <Icon name="plus" size={14} />
                添加 K8s 集群
              </button>
            )}
            {isSshMode && (
              <button className="btn primary" onClick={() => setSshDialog({})}>
                <Icon name="plus" size={14} />
                添加 SSH 主机
              </button>
            )}
            {!isSshMode && !isOverview && !isClustersView && !isHelmView && !isSecurityView && connected && (
              <button className="btn primary" disabled={readOnly} onClick={() => setCreateOpen(true)}>
                <Icon name="plus" size={14} />
                创建
              </button>
            )}
          </div>
        </header>

        {error && <div className="banner error-text">{error}</div>}

        {isSshMode ? (
          sshHostsElement
        ) : !connected && !isClustersView ? (
          <ConnectScreen onConnected={afterConnect} onError={(m) => toast('err', m)} />
        ) : isClustersView ? (
          <Suspense fallback={<div className="kvm-loading">正在加载集群视图…</div>}>
            <ClustersView
              meta={meta!}
              onAdd={() => setConnectOpen(true)}
              onActivate={(id) => void switchCluster(id)}
              onRename={(id, current) => void renameCluster(id, current)}
              onRemove={(id, name) => void removeCluster(id, name)}
            />
          </Suspense>
        ) : isHelmView ? (
          <div className="helm-wrap">
            <Suspense fallback={<div className="kvm-loading">正在加载 Helm 发布…</div>}>
              <HelmReleases />
            </Suspense>
          </div>
        ) : isSecurityView ? (
          <div className="security-wrap">
            <Suspense fallback={<div className="kvm-loading">正在加载安全中心…</div>}>
              <SecurityCenter />
            </Suspense>
          </div>
        ) : isOverview ? (
          <div className="dash-wrap">
            <Dashboard meta={meta!} refreshKey={dashRefresh} metrics={metrics} onOpen={(next) => openView(next)} />
          </div>
        ) : (
          <div className="table-wrap">
            <table className="grid">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th
                    key={c.label}
                    style={{ width: currentTableWidths[c.label] ? `${currentTableWidths[c.label]}px` : c.width }}
                    className={sort?.label === c.label ? 'sorted' : ''}
                    onClick={() =>
                      setSort((prev) => (prev?.label === c.label ? { key: c.label, label: c.label, dir: prev.dir === 1 ? -1 : 1 } : { key: c.label, label: c.label, dir: 1 }))
                    }
                  >
                    {c.label}
                    {sort?.label === c.label ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    <button
                      className="grid-col-resizer"
                      title="拖动调整列宽"
                      aria-label={`调整 ${c.label} 列宽`}
                      onClick={(event) => event.stopPropagation()}
                      onPointerDown={(event) => {
                        const th = (event.currentTarget as HTMLElement).closest('th');
                        startColumnResize(event, c.label, th?.getBoundingClientRect().width ?? 120);
                      }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading &&
                !items.length &&
                Array.from({ length: 6 }).map((_, index) => (
                  <tr key={`skeleton-${index}`}>
                    <td colSpan={columns.length}>
                      <div className="skeleton skeleton-row" />
                    </td>
                  </tr>
                ))}
              {visible.map((o) => (
                <tr key={o.metadata?.uid ?? `${o.metadata?.namespace}/${o.metadata?.name}`} onClick={() => def && setSelected({ def, object: o })}>
                  {columns.map((c) => (
                    <td key={c.label}>{c.render(o)}</td>
                  ))}
                </tr>
              ))}
              {!visible.length && !loading && (
                <tr>
                  <td className="empty" colSpan={columns.length}>
                    {query ? '没有匹配过滤条件的资源。' : '该命名空间下没有资源。'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        )}

        <footer className="statusbar">
          {isSshMode ? (
            <>
              <span>{sshHosts.length + folderConnections.length} 个已保存连接</span>
              <span className="muted">连接模块 · 密码不落盘</span>
            </>
          ) : isClustersView ? (
            <>
              <span>{meta!.clusters.length} 个 K8s 集群</span>
              <span className="muted">当前：{activeClusterName || '未连接'}</span>
            </>
          ) : isHelmView ? (
            <>
              <span>Helm 发布</span>
              <span className="muted">{activeClusterName}</span>
            </>
          ) : isSecurityView ? (
            <>
              <span>安全中心</span>
              <span className="muted">{activeClusterName}</span>
            </>
          ) : !connected ? (
            <>
              <span>未连接 K8s 集群</span>
              <span className="muted">可在「K8s 集群」里添加</span>
            </>
          ) : isOverview ? (
            <>
              <span>{activeClusterName} · {meta!.currentContext}</span>
              <span className="muted">已登记 {meta!.clusters.length} 个集群</span>
            </>
          ) : (
            <>
              <span>显示 {visible.length} / 共 {items.length} 项</span>
              <span className="muted">{meta!.currentContext} · {namespaceValueLabel(ns)}</span>
            </>
          )}
        </footer>
          </>
        )}
        <Suspense fallback={<div className="kvm-loading">正在加载底部 Dock…</div>}>
          <GlobalDock
            theme={resolvedTheme(settings.theme)}
            fontSize={settings.terminalFontSize}
            appearance={terminalAppearance}
            defaultNamespace={primaryNamespace}
            clusterId={activeClusterId}
          />
        </Suspense>
      </main>

      {selected && (
        <Suspense fallback={<div className="kvm-loading">正在加载资源详情…</div>}>
          <Detail
            key={selected.object.metadata?.uid ?? selected.object.metadata?.name}
            def={selected.def}
            object={selected.object}
                namespace={selected.object.metadata?.namespace ?? primaryNamespace}
            readOnly={readOnly}
            settings={settings}
            onClose={() => setSelected(null)}
            onChanged={(message) => {
              toast('ok', message);
              void loadList(view, ns);
            }}
            onError={(message) => toast('err', message)}
          />
        </Suspense>
      )}

      {createOpen && (
        <CreateDialog
          onClose={() => setCreateOpen(false)}
          onDone={(message) => {
            setCreateOpen(false);
            toast('ok', message);
            void loadList(view, ns);
          }}
          onError={(message) => toast('err', message)}
        />
      )}

      {connectOpen && <ConnectDialog onClose={() => setConnectOpen(false)} onConnected={afterConnect} />}

      {paletteOpen && (
        <CommandPalette onClose={() => setPaletteOpen(false)} />
      )}

      {newSessionMenu && (
        <div
          className="new-session-menu"
          style={{ left: newSessionMenu.x, top: newSessionMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button onClick={() => { setNewSessionMenu(null); openLocalTerminal(); }}>
            <Icon name="terminal" size={14} /> 本地终端
          </button>
          <button onClick={() => {
            const folder = newSessionMenu.folder;
            setNewSessionMenu(null);
            if (folder) {
              setSshDialog({ group: folder });
            } else {
              setView('__ssh');
              setSshPicker(true);
              setSshMaximized(false);
              void loadSshHosts();
            }
          }}>
            <Icon name="terminal" size={14} /> SSH
          </button>
          <button onClick={() => { const folder = newSessionMenu.folder; setNewSessionMenu(null); setConnectionDialog({ kind: 'tunnel', folder }); }}>
            <Icon name="terminal" size={14} /> SSH 隧道
          </button>
          <button onClick={() => { const folder = newSessionMenu.folder; setNewSessionMenu(null); setConnectionDialog({ kind: 'telnet', folder }); }}>
            <Icon name="terminal" size={14} /> Telnet
          </button>
          <button onClick={() => { const folder = newSessionMenu.folder; setNewSessionMenu(null); setConnectionDialog({ kind: 'serial', folder }); }}>
            <Icon name="terminal" size={14} /> 串口
          </button>
          <button onClick={() => { const folder = newSessionMenu.folder; setNewSessionMenu(null); setConnectionDialog({ kind: 'vnc', folder }); }}>
            <Icon name="overview" size={14} /> VNC
          </button>
        </div>
      )}

      {sshHostMenu && (
        <div
          className="new-session-menu ssh-host-menu"
          style={{ left: sshHostMenu.x, top: sshHostMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              openSshSession(host);
            }}
          >
            <Icon name="terminal" size={14} /> 打开
          </button>
          <button
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              openSshSessionInNewTab(host);
            }}
          >
            <Icon name="terminal" size={14} /> 在新标签页打开
          </button>
          <button
            onClick={() => {
              openSshHostDetail(sshHostMenu.host);
            }}
          >
            <Icon name="overview" size={14} /> 资产详情
          </button>
          <button
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              void toggleSshFavorite(host);
            }}
          >
            <StarIcon size={14} filled={Boolean(sshHostMenu.host.favorite)} /> {sshHostMenu.host.favorite ? '取消收藏' : '收藏'}
          </button>
          <button
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              setSshDialog({ host });
            }}
          >
            <Icon name="edit" size={14} /> 编辑
          </button>
          <button
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              void copyText(`${host.username}@${host.host}:${host.port}`).then((ok) => toast(ok ? 'ok' : 'err', ok ? '已复制 Host' : '复制失败'));
            }}
          >
            <Icon name="copy" size={14} /> 复制连接地址
          </button>
          {sshHostMenu.host.group && (
            <button
              onClick={() => {
                const { host, x, y } = sshHostMenu;
                setSshHostMenu(null);
                setNewSessionMenu({ x, y, folder: host.group });
              }}
            >
              <Icon name="plus" size={14} /> 在当前文件夹新建连接
            </button>
          )}
          <button
            className="danger-text"
            onClick={() => {
              const host = sshHostMenu.host;
              setSshHostMenu(null);
              removeSshHost(host);
            }}
          >
            <Icon name="trash" size={14} /> 删除
          </button>
        </div>
      )}

      {folderConnectionMenu && (
        <div
          className="new-session-menu ssh-host-menu"
          style={{ left: folderConnectionMenu.x, top: folderConnectionMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              openFolderConnection(connection);
            }}
          >
              <Icon name="terminal" size={14} /> 打开
            </button>
            <button
              onClick={() => {
                const connection = folderConnectionMenu.connection;
                setFolderConnectionMenu(null);
                void openFolderConnection(connection, true);
              }}
            >
              <Icon name="terminal" size={14} /> 在新标签页打开
          </button>
          <button
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              setFolderDetailConnectionId(connection.id);
            }}
          >
            <Icon name="overview" size={14} /> 资产详情
          </button>
          <button
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              toggleFolderFavorite(connection);
            }}
          >
            <StarIcon size={14} filled={Boolean(folderConnectionMenu.connection.favorite)} /> {folderConnectionMenu.connection.favorite ? '取消收藏' : '收藏'}
          </button>
          <button
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              void editFolderConnection(connection);
            }}
          >
            <Icon name="edit" size={14} /> 编辑
          </button>
          <button
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              void copyText(folderConnectionAddress(connection)).then((ok) => toast(ok ? 'ok' : 'err', ok ? '已复制连接地址' : '复制失败'));
            }}
          >
            <Icon name="copy" size={14} /> 复制连接地址
          </button>
          <button
            onClick={() => {
              const { connection, x, y } = folderConnectionMenu;
              setFolderConnectionMenu(null);
              setNewSessionMenu({ x, y, folder: connection.folder });
            }}
          >
            <Icon name="plus" size={14} /> 在当前文件夹新建连接
          </button>
          <button
            className="danger-text"
            onClick={() => {
              const connection = folderConnectionMenu.connection;
              setFolderConnectionMenu(null);
              removeFolderConnection(connection.id);
            }}
          >
              <Icon name="trash" size={14} /> 删除
          </button>
        </div>
      )}

      {sshBroadcastMenu && (
        <div
          className="ssh-broadcast-pop"
          style={{ left: sshBroadcastMenu.x, top: sshBroadcastMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div className="ssh-broadcast-head">
            <b>广播输入目标</b>
            <span className="muted">Alt + 鼠标中键可快速切换</span>
          </div>
          <div className="ssh-broadcast-list">
            {sshSessions
              .filter((session) => !session.kind || session.kind === 'ssh')
              .map((session) => (
                <label className="ssh-broadcast-item" key={session.id}>
                  <input
                    type="checkbox"
                    checked={sshBroadcastRecipients.includes(session.id)}
                    onChange={() => toggleSshBroadcastTarget(session.id)}
                  />
                  <span>{session.host.name}</span>
                </label>
              ))}
            {sshSplit && (
              <label className="ssh-broadcast-item" key={sshSplit.id}>
                <input
                  type="checkbox"
                  checked={sshBroadcastRecipients.includes(sshSplit.id)}
                  onChange={() => toggleSshBroadcastTarget(sshSplit.id)}
                />
                <span>{sshSplit.host.name}（分屏）</span>
              </label>
            )}
          </div>
          <div className="ssh-broadcast-actions">
            <button className="btn tiny" type="button" onClick={() => setSshBroadcastTargets([])}>清空</button>
            <button className="btn tiny primary" type="button" onClick={() => setSshBroadcastMenu(null)}>完成</button>
          </div>
        </div>
      )}

      {sshFolderMenu && (
        <div
          className="new-session-menu ssh-folder-menu"
          style={{ left: sshFolderMenu.x, top: sshFolderMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            onClick={() => {
              const { folder, x, y } = sshFolderMenu;
              setSshFolderMenu(null);
              setNewSessionMenu({ x, y, folder });
            }}
          >
            <Icon name="plus" size={14} /> 新建连接
          </button>
          <button
            onClick={() => {
              const folder = sshFolderMenu.folder;
              setSshFolderMenu(null);
              void addSshFolder(folder);
            }}
          >
            <Icon name="plus" size={14} /> 新建子文件夹
          </button>
          <button
            onClick={() => {
              const folder = sshFolderMenu.folder;
              setSshFolderMenu(null);
              void renameSshFolder(folder);
            }}
          >
            <Icon name="edit" size={14} /> 重命名文件夹
          </button>
          <button
            onClick={() => {
              const folder = sshFolderMenu.folder;
              setSshFolderMenu(null);
              void deleteSshFolder(folder);
            }}
          >
            <Icon name="trash" size={14} /> 删除文件夹
          </button>
        </div>
      )}

      {connectionDialog &&
        (connectionDialog.kind === 'tunnel' ? (
          <SshTunnelDialog
            key={connectionDialog.connection?.id ?? 'new-tunnel'}
            hosts={sshHosts}
            initialHost={connectionDialog.connection?.host}
            initialOptions={connectionDialog.connection?.options}
            onClose={() => setConnectionDialog(null)}
            onConnect={(kind, host, options) => {
              const folder = connectionDialog.folder;
              const editing = connectionDialog.connection;
              setConnectionDialog(null);
              if (editing) saveFolderConnection(editing, kind, host, options);
              else openCustomSession(kind, host, options, folder);
            }}
          />
        ) : (
          <NewConnectionDialog
            key={connectionDialog.connection?.id ?? `new-${connectionDialog.kind}`}
            kind={connectionDialog.kind}
            initialHost={connectionDialog.connection?.host}
            initialOptions={connectionDialog.connection?.options}
            allowSavePassword={Boolean(connectionDialog.folder)}
            secureStorage={sshSecureStorage}
            onClose={() => setConnectionDialog(null)}
            onConnect={(kind, host, options) => {
              const folder = connectionDialog.folder;
              const editing = connectionDialog.connection;
              setConnectionDialog(null);
              if (editing) saveFolderConnection(editing, kind, host, options);
              else openCustomSession(kind, host, options, folder);
            }}
          />
        ))}

      {sshDetailHost && (
        <Suspense fallback={null}>
          <HostDetailPanel
            host={sshDetailHost}
            onClose={() => setSshDetailHostId(null)}
            onConnect={() => {
              const host = sshDetailHost;
              setSshDetailHostId(null);
              openSshSession(host);
            }}
            onEdit={() => {
              const host = sshDetailHost;
              setSshDetailHostId(null);
              setSshDialog({ host });
            }}
            onToggleFavorite={() => void toggleSshFavorite(sshDetailHost)}
          />
        </Suspense>
      )}

      {folderDetailConnection && (
        <Suspense fallback={null}>
          <FolderConnectionDetailPanel
            connection={folderDetailConnection}
            address={folderConnectionAddress(folderDetailConnection)}
            onClose={() => setFolderDetailConnectionId(null)}
            onOpen={() => {
              const connection = folderDetailConnection;
              setFolderDetailConnectionId(null);
              void openFolderConnection(connection);
            }}
            onEdit={() => {
              const connection = folderDetailConnection;
              setFolderDetailConnectionId(null);
              void editFolderConnection(connection);
            }}
            onToggleFavorite={() => toggleFolderFavorite(folderDetailConnection)}
          />
        </Suspense>
      )}

      {settingsOpen && <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)} />}
      {locked && settings.lock && <AppLockScreen lock={settings.lock} onUnlock={() => setLocked(false)} />}

      {portForwardOpen && (
        <Suspense fallback={<div className="kvm-loading">正在加载端口转发…</div>}>
          <PortForwardManager
            key={activeClusterId ?? 'none'}
            clusterId={activeClusterId}
            defaultNamespace={primaryNamespace}
            onClose={() => setPortForwardOpen(false)}
          />
        </Suspense>
      )}

      {backupOpen && (
        <Suspense fallback={<div className="kvm-loading">正在加载备份与还原…</div>}>
          <BackupDialog
            namespaces={namespaces}
            initialNs={ns === '*' || ns.includes(',') ? '*' : ns}
            onClose={() => setBackupOpen(false)}
            onDone={(message) => {
              toast('ok', message);
              setDashRefresh((k) => k + 1);
              if (def) void loadList(view, ns);
            }}
            onError={(message) => toast('err', message)}
          />
        </Suspense>
      )}

      {sshDialog && (
          <SshHostDialog
            host={sshDialog.host}
            hosts={sshHosts}
          initialGroup={sshDialog.group}
          secureStorage={sshSecureStorage}
          folders={sshFolders}
          onClose={() => setSshDialog(null)}
          onSaved={(host) => {
            setSshDialog(null);
            if (host.group) {
              setCollapsedSshFolders((prev) => {
                const next = new Set(prev);
                next.delete(host.group!);
                return next;
              });
            }
            toast('ok', `已保存 SSH 主机「${host.name}」`);
            void loadSshHosts();
          }}
          onChanged={() => void loadSshHosts()}
          onError={(message) => toast('err', message)}
        />
      )}

      <PromptHost />

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </div>
    </div>
  );
}

/** 连接真实集群：从服务器本机读取 kubeconfig 文件，或直接粘贴内容。 */
function KubeconfigForm({ onConnected, onError }: { onConnected: (r: ConnectResult) => void; onError: (m: string) => void }) {
  const [mode, setMode] = useState<'path' | 'file' | 'content'>('path');
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    setBusy(true);
    try {
      const label = name.trim() ? { name: name.trim() } : {};
      let result: ConnectResult;
      if (mode === 'path') {
        if (!path.trim()) {
          onError('请填写 kubeconfig 文件路径，或点击「选择文件」。');
          return;
        }
        result = await api.connectKubeconfig({ ...label, path: path.trim() });
      } else if (mode === 'file') {
        if (!file) {
          onError('请先选择 kubeconfig 文件。');
          return;
        }
        result = await api.connectKubeconfig({ ...label, content: await file.text() });
      } else {
        if (!content.trim()) {
          onError('请粘贴 kubeconfig 内容。');
          return;
        }
        result = await api.connectKubeconfig({ ...label, content });
      }
      onConnected(result);
    } catch (err: any) {
      onError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect-form">
      <label className="connect-label" htmlFor="kc-name">集群名称（可选，显示在最左侧集群栏；默认用 context 名）</label>
      <input
        id="kc-name"
        className="field"
        placeholder="例如 生产集群 / k3s-190"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="connect-tabs">
        <button className={`tab ${mode === 'path' ? 'active' : ''}`} onClick={() => setMode('path')}>填写路径</button>
        <button className={`tab ${mode === 'file' ? 'active' : ''}`} onClick={() => setMode('file')}>选择文件</button>
        <button className={`tab ${mode === 'content' ? 'active' : ''}`} onClick={() => setMode('content')}>粘贴内容</button>
      </div>
      {mode === 'path' && (
        <>
          <label className="connect-label" htmlFor="kc-path">kubeconfig 路径（运行本服务的机器上的路径，支持 ~ 展开）</label>
          <input
            id="kc-path"
            className="field"
            placeholder="例如 C:\Users\you\.kube\config"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
          <p className="connect-hint muted">点击「填写路径」时适合服务和你本机是同一台机器；远程访问时请用「选择文件」。</p>
        </>
      )}
      {mode === 'file' && (
        <>
          <div className="file-picker">
            <input
              ref={fileInputRef}
              id="kc-file"
              className="visually-hidden"
              type="file"
              accept=".yaml,.yml,.conf,.config,.kubeconfig,text/plain"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button className="btn" onClick={() => fileInputRef.current?.click()}>浏览文件…</button>
            <span className="file-name">{file ? file.name : '尚未选择文件'}</span>
          </div>
          <p className="connect-hint muted">
            通过浏览器的文件选择器选取 kubeconfig（常见位置：<code>C:\Users\你\.kube\config</code>，或 <code>~/.kube/config</code>）。
            文件只在本页面读取后发送给本服务，不会上传到其它地方。
          </p>
        </>
      )}
      {mode === 'content' && (
        <>
          <label className="connect-label" htmlFor="kc-content">粘贴 kubeconfig 文件内容（YAML）</label>
          <textarea
            id="kc-content"
            className="yaml-input connect-yaml"
            placeholder={'apiVersion: v1\nkind: Config\nclusters: ...'}
            spellCheck={false}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        </>
      )}
      <div className="connect-actions">
        <span className="muted">凭据只保存在本进程内存中；用「填写路径」添加的集群会记住路径，下次启动自动加载。</span>
        <div className="spacer" />
        <button className="btn primary" disabled={busy} onClick={() => void submit()}>{busy ? '正在连接…' : '添加并连接'}</button>
      </div>
    </div>
  );
}

function ConnectScreen({ onConnected, onError }: { onConnected: (r: ConnectResult) => void; onError: (m: string) => void }) {
  return (
    <div className="connect-screen">
      <div className="connect-card">
        <div className="brand">
          <span className="logo"><img src={appIcon} alt="" /></span>
          <span className="brand-text">运维<span className="brand-dim"> 工作台</span></span>
        </div>
        <h1>添加 Kubernetes 集群</h1>
        <p className="muted">
          当前进程还没有可用的 kubeconfig。可以在下面添加一个或多个集群（读取服务器本机文件、选择文件或直接粘贴内容），之后在最左侧集群栏切换；也可以重启服务并传入{' '}
           <code>--kubeconfig</code> 或设置 <code>KUBECONFIG</code> 环境变量。
        </p>
        <KubeconfigForm onConnected={onConnected} onError={onError} />
        <p className="connect-hint muted">
          需要测试用的最小权限：<code>view</code> 内置 ClusterRole 只能只读浏览；扩缩容/重启/删除/编辑 YAML/终端需要相应写权限。演示数据请用 <code>npm run demo</code>。
        </p>
      </div>
    </div>
  );
}

function ConnectDialog({ onClose, onConnected }: { onClose: () => void; onConnected: (r: ConnectResult) => void }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <h2>添加集群</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>
        <KubeconfigForm
          onConnected={(r) => {
            onClose();
            onConnected(r);
          }}
          onError={(m) => window.alert(m)}
        />
      </div>
    </div>
  );
}

function CreateDialog({ onClose, onDone, onError }: { onClose: () => void; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [text, setText] = useState(
    [
      'apiVersion: apps/v1',
      'kind: Deployment',
      'metadata:',
      '  name: example',
      '  namespace: default',
      '  labels:',
      '    app: example',
      'spec:',
      '  replicas: 1',
      '  selector:',
      '    matchLabels:',
      '      app: example',
      '  template:',
      '    metadata:',
      '      labels:',
      '        app: example',
      '    spec:',
      '      containers:',
      '        - name: app',
      '          image: nginx:1.27-alpine',
      '',
    ].join('\n'),
  );
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    setBusy(true);
    try {
      const result = await api.apply(text);
      onDone(`${result.action === 'created' ? '已创建' : '已替换'} ${result.kind ?? ''}/${result.name ?? ''}`);
    } catch (err: any) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <h2>通过 YAML 创建或更新</h2>
          <button className="btn ghost" onClick={onClose} aria-label="关闭" title="关闭">✕</button>
        </header>
        <textarea className="yaml-input modal-yaml" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        <footer>
          <span className="muted">行为等同 kubectl apply：同名对象会被整体替换。</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy} onClick={() => void apply()}>{busy ? '应用中…' : '应用'}</button>
        </footer>
      </div>
    </div>
  );
}
