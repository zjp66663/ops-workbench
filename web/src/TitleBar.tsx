import { useEffect, useState } from 'react';
import appIcon from './assets/app-icon.png';
import { UpdateCenter } from './features/update/UpdateCenter';

interface DesktopBridge {
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
  isMaximized: () => boolean;
  onMaximized?: (cb: (value: boolean) => void) => () => void;
}

/** Electron 窗口的自定义标题栏；浏览器里不渲染。 */
export function TitleBar() {
  const [desktop, setDesktop] = useState<DesktopBridge | null>(null);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const api = (window as any).desktop as DesktopBridge | undefined;
    if (!api) return;
    setDesktop(api);
    document.body.classList.add('has-titlebar');
    try {
      setMaximized(Boolean(api.isMaximized()));
    } catch {
      /* ignore */
    }
    const off = api.onMaximized?.((value) => setMaximized(Boolean(value)));
    return () => {
      off?.();
      document.body.classList.remove('has-titlebar');
    };
  }, []);

  if (!desktop) return null;

  return (
    <div className="titlebar">
      <div className="titlebar-brand">
        <span className="titlebar-mark"><img src={appIcon} alt="" /></span>
        <span>运维工作台</span>
      </div>
      <div className="titlebar-drag" />
      <UpdateCenter />
      <button className="titlebar-btn" title="最小化" aria-label="最小化" onClick={() => desktop.minimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10"><path d="M1 5.5h8" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
      <button
        className="titlebar-btn"
        title={maximized ? '向下还原' : '最大化'}
        aria-label={maximized ? '向下还原' : '最大化'}
        onClick={() => desktop.toggleMaximize()}
      >
        {maximized ? (
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.1">
            <rect x="3.2" y="1.2" width="6.6" height="6.6" rx="0.8" />
            <path d="M1.4 3.4v5.4c0 .4.3.8.8.8h5.4" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.1">
            <rect x="1.2" y="1.2" width="7.6" height="7.6" rx="0.8" />
          </svg>
        )}
      </button>
      <button className="titlebar-btn close" title="关闭" aria-label="关闭" onClick={() => desktop.close()}>
        <svg width="10" height="10" viewBox="0 0 10 10"><path d="m1.4 1.4 7.2 7.2M8.6 1.4 1.4 8.6" stroke="currentColor" strokeWidth="1.2" /></svg>
      </button>
    </div>
  );
}
