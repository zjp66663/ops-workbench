import { lazy, Suspense } from 'react';
import appIcon from '../assets/app-icon.png';
import { Icon } from '../icons';

const TransferTaskCenter = lazy(() =>
  import('../features/sftp/TransferTaskCenter').then((module) => ({ default: module.TransferTaskCenter })),
);

export type AppMode = 'k8s' | 'ssh' | 'kvm' | 'search';

function ModeSwitch({ mode, onSwitch }: { mode: AppMode; onSwitch: (mode: AppMode) => void }) {
  const options: { key: AppMode; label: string; title: string; icon: string }[] = [
    { key: 'ssh', label: '连接', title: 'SSH / 终端连接模块', icon: 'connection' },
    { key: 'k8s', label: 'K8s', title: 'K8s 集群模块', icon: 'k8s' },
    { key: 'kvm', label: 'KVM', title: 'KVM 虚拟机管理', icon: 'kvm' },
    { key: 'search', label: '搜索', title: '本地文件搜索', icon: 'search' },
  ];
  return (
    <div className="mode-switch" role="tablist" aria-label="功能模块">
      {options.map((option) => (
        <button
          key={option.key}
          className={`mode-btn ${mode === option.key ? 'active' : ''}`}
          role="tab"
          aria-selected={mode === option.key}
          onClick={() => onSwitch(option.key)}
          title={option.title}
        >
          <Icon name={option.icon} size={14} />
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

export function AppHeader({
  mode,
  onSwitch,
  theme,
  onToggleTheme,
  onOpenPalette,
  onOpenSettings,
  onLock,
  showSidebarToggle,
  sidebarCollapsed,
  onToggleSidebar,
}: {
  mode: AppMode;
  onSwitch: (mode: AppMode) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onLock?: () => void;
  showSidebarToggle?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}) {
  return (
    <header className="app-header">
      <div className="brand">
        <span className="logo"><img src={appIcon} alt="" /></span>
        <span className="brand-text">运维<span className="brand-dim"> 工作台</span></span>
      </div>
      <ModeSwitch mode={mode} onSwitch={onSwitch} />
      <div className="app-header-spacer" />
      <div className="app-header-actions">
        {showSidebarToggle && (
          <button
            className={`icon-btn ${sidebarCollapsed ? 'active' : ''}`}
            title={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
            aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}
            aria-pressed={Boolean(sidebarCollapsed)}
            onClick={onToggleSidebar}
          >
            <Icon name="panelLeft" size={14} />
          </button>
        )}
        <Suspense fallback={<span className="task-center-fallback" />}>
          <TransferTaskCenter />
        </Suspense>
        <button className="icon-btn" title="命令面板 (Ctrl+K)" aria-label="命令面板" onClick={onOpenPalette}>
          <Icon name="search" size={14} />
        </button>
        {onLock && (
          <button className="icon-btn" title="锁定应用" aria-label="锁定应用" onClick={onLock}>
            <Icon name="lock" size={14} />
          </button>
        )}
        <button
          className="icon-btn"
          title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
          aria-label="切换主题"
          onClick={onToggleTheme}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
        </button>
        <button className="icon-btn" title="设置" aria-label="设置" onClick={onOpenSettings}>
          <Icon name="settings" size={14} />
        </button>
      </div>
    </header>
  );
}
