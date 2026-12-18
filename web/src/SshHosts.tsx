import { useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { SshHost } from './api';
import { Icon } from './icons';

interface Props {
  hosts: SshHost[];
  onAdd: () => void;
  onEdit: (host: SshHost) => void;
  onConnect: (host: SshHost) => void;
  onRemove: (host: SshHost) => void;
  onContextMenu?: (event: ReactMouseEvent, host: SshHost) => void;
  extraConnectionCount?: number;
}

export function SshHosts({ hosts, onAdd, onEdit, onConnect, onRemove, onContextMenu, extraConnectionCount = 0 }: Props) {
  const [query, setQuery] = useState('');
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
                <tr key={host.id} onDoubleClick={() => onConnect(host)} onContextMenu={(event) => onContextMenu?.(event, host)}>
                  <td>
                    <div className="host-name-cell">
                      <span className="rail-avatar ssh-avatar"><Icon name="terminal" size={12} /></span>
                      <span>{host.name}</span>
                      {host.hasSavedSecret && <span className="pill ok">已保存</span>}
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
                      <button className="btn tiny" onClick={() => onEdit(host)}>编辑</button>
                      <button className="btn tiny danger" onClick={() => onRemove(host)}>删除</button>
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
    </div>
  );
}
