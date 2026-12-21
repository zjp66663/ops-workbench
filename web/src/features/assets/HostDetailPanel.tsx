import { useState } from 'react';
import type { SshHost } from '../../api';
import { AssetIcon, StarIcon } from '../../assetIcons';
import { copyText } from '../../clipboard';
import { loadCommandHistory } from '../terminal/commandHistory';
import { Icon } from '../../icons';

interface Props {
  host: SshHost;
  onClose: () => void;
  onConnect: () => void;
  onEdit: () => void;
  onToggleFavorite: () => void;
}

function formatLastConnected(value?: string): string {
  if (!value) return '尚未连接';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function HostDetailPanel({ host, onClose, onConnect, onEdit, onToggleFavorite }: Props) {
  const [copied, setCopied] = useState('');
  const recentCommands = loadCommandHistory(`ssh:${host.id}`).slice(0, 8);

  const copyHost = async () => {
    const ok = await copyText(`${host.username}@${host.host}:${host.port}`);
    setCopied(ok ? '已复制连接地址' : '复制失败');
    window.setTimeout(() => setCopied(''), 1800);
  };

  return (
    <div className="asset-detail-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="asset-detail-panel" role="dialog" aria-label="资产详情">
        <header className="asset-detail-head">
          <div className="asset-detail-identity">
            <AssetIcon kind="auto" host={host} size={38} />
            <div>
              <div className="eyebrow">ASSET / SSH</div>
              <h2>{host.name}</h2>
              <div className="asset-detail-sub mono-sm">{host.username}@{host.host}:{host.port}</div>
            </div>
          </div>
          <div className="asset-detail-head-actions">
            <button
              className={`icon-btn asset-star ${host.favorite ? 'active' : ''}`}
              title={host.favorite ? '取消收藏' : '收藏'}
              aria-label={host.favorite ? '取消收藏' : '收藏'}
              onClick={onToggleFavorite}
            >
              <StarIcon size={16} filled={Boolean(host.favorite)} />
            </button>
            <button className="icon-btn" title="关闭" aria-label="关闭" onClick={onClose}>✕</button>
          </div>
        </header>

        <div className="asset-detail-body">
          <section className="asset-detail-section">
            <h3>连接信息</h3>
            <dl className="asset-detail-grid">
              <dt>主机地址</dt><dd className="mono-sm">{host.host}</dd>
              <dt>端口</dt><dd>{host.port}</dd>
              <dt>用户</dt><dd>{host.username}</dd>
              <dt>认证方式</dt><dd>{host.auth === 'key' ? '私钥文件' : '密码'}</dd>
              <dt>所属文件夹</dt><dd>{host.group || '未分组'}</dd>
              <dt>主机指纹</dt><dd>{host.fingerprint ? <span className="pill ok">已记录</span> : <span className="pill">首次连接后记录</span>}</dd>
            </dl>
          </section>

          <section className="asset-detail-section">
            <h3>资产信息</h3>
            <div className="asset-detail-tags">
              {host.tags?.length ? host.tags.map((tag) => <span className="asset-tag" key={tag}>{tag}</span>) : <span className="muted">暂无标签</span>}
            </div>
            <p className="asset-detail-notes">{host.notes || '暂无备注'}</p>
            <div className="asset-detail-time">最近连接：{formatLastConnected(host.lastConnectedAt)}</div>
          </section>

          <section className="asset-detail-section">
            <h3>最近命令</h3>
            {recentCommands.length ? (
              <div className="asset-detail-commands">
                {recentCommands.map((command) => (
                  <button key={command} onClick={() => void copyText(command)} title="点击复制命令">
                    <code>{command}</code>
                  </button>
                ))}
              </div>
            ) : (
              <div className="muted">还没有连接命令历史</div>
            )}
          </section>
        </div>

        <footer className="asset-detail-foot">
          {copied && <span className="asset-detail-copied">{copied}</span>}
          <button className="btn" onClick={() => void copyHost()}><Icon name="copy" size={13} /> 复制 Host</button>
          <button className="btn" onClick={onEdit}><Icon name="edit" size={13} /> 编辑资产</button>
          <button className="btn primary" onClick={onConnect}><Icon name="terminal" size={13} /> 连接</button>
        </footer>
      </aside>
    </div>
  );
}
