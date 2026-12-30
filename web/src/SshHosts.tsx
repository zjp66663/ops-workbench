import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { SshHost } from './api';
import { Icon } from './icons';
import { AssetIcon, StarIcon } from './assetIcons';

interface Props {
  hosts: SshHost[];
  onAdd: () => void;
  onEdit: (host: SshHost) => void;
  onConnect: (host: SshHost) => void;
  onReconnect?: (host: SshHost) => void;
  onImport?: () => void;
  onRemove: (host: SshHost) => void;
  onContextMenu?: (event: ReactMouseEvent, host: SshHost) => void;
  onToggleFavorite?: (host: SshHost) => void;
  onDetails?: (host: SshHost) => void;
  extraConnectionCount?: number;
}

export function SshHosts({ hosts, onAdd, onEdit, onConnect, onReconnect, onRemove, onContextMenu, onToggleFavorite, onDetails, onImport, extraConnectionCount = 0 }: Props) {
  const [query, setQuery] = useState('');
  const [actionsMenu, setActionsMenu] = useState<{ host: SshHost; x: number; y: number } | null>(null);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return hosts;
    return hosts.filter((host) =>
      [host.name, host.host, String(host.port), host.username, host.group ?? '', host.auth === 'key' ? '私钥' : '密码']
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [hosts, query]);

  useEffect(() => {
    if (!actionsMenu) return;
    const dismiss = () => setActionsMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [actionsMenu]);

  return (
    <div className="conn-wrap">
      <div className="host-toolbar">
        <div className="search-box host-search">
          <Icon name="search" size={14} />
          <input
            className="search"
            placeholder="过滤关键字：名称 / IP / 用户 / 分组"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="host-toolbar-right">
          {onImport && (
            <button className="btn tiny" type="button" onClick={onImport}>导入 OpenSSH 配置</button>
          )}
          <span className="muted">
            {filtered.length} / {hosts.length} 台 SSH 主机
            {extraConnectionCount > 0 ? ` · 另有 ${extraConnectionCount} 个连接` : ''}
          </span>
        </div>
      </div>

      {hosts.length === 0 ? (
        <div className="empty-card">
          <Icon name="terminal" size={22} />
          <div className="empty-title">还没有 SSH 主机</div>
          <div className="muted">
            {extraConnectionCount > 0
              ? '其他类型的连接已显示在左侧文件夹中；添加 SSH 主机后可在这里统一管理。'
              : '添加主机后可以在左侧「连接」栏、主机列表或命令面板里一键连接；支持文件夹分组和保存加密密码'}
          </div>
          <button className="btn primary" onClick={onAdd}>添加 SSH 主机</button>
        </div>
      ) : (
        <div className="host-table-wrap">
          <table className="grid host-grid">
            <thead>
              <tr>
                <th>名称</th>
                <th>主机</th>
                <th>端口</th>
                <th>用户</th>
                <th>认证</th>
                <th>分组</th>
                <th className="host-ops">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((host) => (
                <tr key={host.id} onDoubleClick={() => (onReconnect ?? onConnect)(host)} onContextMenu={(event) => onContextMenu?.(event, host)}>
                  <td>
                    <div className="host-name-cell">
                      <button
                        className={`host-favorite-btn ${host.favorite ? 'active' : ''}`}
                        title={host.favorite ? '取消收藏' : '收藏'}
                        aria-label={host.favorite ? '取消收藏' : '收藏'}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleFavorite?.(host);
                        }}
                      >
                        <StarIcon size={14} filled={Boolean(host.favorite)} />
                      </button>
                      <AssetIcon kind="auto" host={host} size={22} />
                      <span className="host-name-text">{host.name}</span>
                      {host.hasSavedSecret && <span className="pill ok">已保存</span>}
                      {host.tags?.slice(0, 2).map((tag) => <span className="asset-tag" key={tag}>{tag}</span>)}
                    </div>
                  </td>
                  <td><span className="mono-sm">{host.host}</span></td>
                  <td>{host.port}</td>
                  <td>{host.username}</td>
                  <td>{host.auth === 'key' ? '私钥' : '密码'}</td>
                  <td>{host.group || <span className="muted">未分组</span>}</td>
                  <td>
                    <div className="host-row-actions">
                      <button className="btn tiny primary" onClick={() => onConnect(host)}>连接</button>
                      <button
                        className="btn tiny host-more-btn"
                        title="更多操作"
                        aria-label={`更多操作 ${host.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          const rect = event.currentTarget.getBoundingClientRect();
                          setActionsMenu({
                            host,
                            x: Math.max(8, Math.min(rect.right - 168, window.innerWidth - 184)),
                            y: Math.min(rect.bottom + 4, window.innerHeight - 150),
                          });
                        }}
                      >
                        ⋯
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={7} className="empty">没有匹配过滤条件的主机。</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {actionsMenu && (
        <div
          className="host-actions-pop"
          style={{ left: actionsMenu.x, top: actionsMenu.y }}
          role="menu"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button onClick={() => { setActionsMenu(null); onDetails?.(actionsMenu.host); }}>
            <Icon name="overview" size={14} /> 详情
          </button>
          <button onClick={() => { setActionsMenu(null); onEdit(actionsMenu.host); }}>
            <Icon name="edit" size={14} /> 编辑
          </button>
          <button className="danger-text" onClick={() => { setActionsMenu(null); onRemove(actionsMenu.host); }}>
            <Icon name="trash" size={14} /> 删除
          </button>
        </div>
      )}
    </div>
  );
}
