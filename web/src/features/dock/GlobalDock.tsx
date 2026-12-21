import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LocalTerminal } from '../terminal/LocalTerminal';
import { PortForwardManager } from '../port-forward/PortForwardManager';
import { dockStore } from './persistence';
import type { TerminalAppearance } from '../../settings';

interface Props {
  theme: 'dark' | 'light';
  fontSize: number;
  appearance?: TerminalAppearance;
  defaultNamespace: string;
  clusterId: string | null;
}

export function GlobalDock({ theme, fontSize, appearance, defaultNamespace, clusterId }: Props) {
  const initial = useRef(dockStore.read()).current;
  const [open, setOpen] = useState(initial.open);
  const [tab, setTab] = useState<'terminal' | 'portforward'>(initial.tab);
  const [height, setHeight] = useState(initial.height);
  const [maximized, setMaximized] = useState(initial.maximized);
  const [terminalMounted, setTerminalMounted] = useState(false);

  useEffect(() => {
    dockStore.write({ open, tab, height, maximized });
  }, [open, tab, height, maximized]);

  useEffect(() => {
    if (open && tab === 'terminal') setTerminalMounted(true);
  }, [open, tab]);

  const openTab = (next: 'terminal' | 'portforward') => {
    setTab(next);
    setOpen(true);
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    const onMove = (moveEvent: PointerEvent) => {
      setHeight(Math.max(160, Math.min(760, startHeight + (startY - moveEvent.clientY))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.cursor = 'row-resize';
  };

  if (!open) {
    return (
      <div className="global-dock-bar">
        <button className="global-dock-bar-btn" onClick={() => openTab('terminal')} title="打开底部 Dock 终端">
          ▸ 终端
        </button>
        <button className="global-dock-bar-btn" onClick={() => openTab('portforward')} title="打开底部 Dock 端口转发">
          ▸ 端口转发
        </button>
        <span className="global-dock-bar-hint">Dock</span>
      </div>
    );
  }

  return (
    <section className={`global-dock ${maximized ? 'maximized' : ''}`} style={{ height: maximized ? '68vh' : `${height}px` }}>
      <div className="global-dock-resizer" onPointerDown={startResize} title="拖动调整 Dock 高度" />
      <div className="global-dock-head">
        <div className="global-dock-tabs" role="tablist" aria-label="底部 Dock">
          <button className={`global-dock-tab ${tab === 'terminal' ? 'active' : ''}`} role="tab" aria-selected={tab === 'terminal'} onClick={() => setTab('terminal')}>
            终端
          </button>
          <button className={`global-dock-tab ${tab === 'portforward' ? 'active' : ''}`} role="tab" aria-selected={tab === 'portforward'} onClick={() => setTab('portforward')}>
            端口转发
          </button>
        </div>
        <div className="global-dock-actions">
          <button className="btn tiny" title={maximized ? '还原 Dock' : '最大化 Dock'} onClick={() => setMaximized((value) => !value)}>
            {maximized ? '还原' : '最大化'}
          </button>
          <button className="btn tiny" title="关闭 Dock" onClick={() => setOpen(false)}>
            关闭
          </button>
        </div>
      </div>
      <div className="global-dock-body">
        <div className="global-dock-panel" style={{ display: tab === 'terminal' ? 'flex' : 'none' }}>
          {terminalMounted && (
            <LocalTerminal
              visible={tab === 'terminal'}
              theme={theme}
              fontSize={fontSize}
              appearance={appearance}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
        <div className="global-dock-panel dock-embedded" style={{ display: tab === 'portforward' ? 'flex' : 'none' }}>
          {tab === 'portforward' && (
            <PortForwardManager
              key={clusterId ?? 'none'}
              clusterId={clusterId}
              defaultNamespace={defaultNamespace}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      </div>
    </section>
  );
}
