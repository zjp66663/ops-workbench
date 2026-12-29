import { useState } from 'react';
import type { FolderConnection } from '../terminal/folderConnections';
import { AssetIcon, StarIcon } from '../../assetIcons';
import { copyText } from '../../clipboard';
import { Icon } from '../../icons';

interface Props {
  connection: FolderConnection;
  address: string;
  onClose: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onToggleFavorite: () => void;
}

const KIND_LABEL: Record<FolderConnection['kind'], string> = {
  telnet: 'Telnet',
  serial: '串口',
  vnc: 'VNC',
  tunnel: 'SSH 隧道',
};

export function FolderConnectionDetailPanel({ connection, address, onClose, onOpen, onEdit, onToggleFavorite }: Props) {
  const [copied, setCopied] = useState('');

  const copyAddress = async () => {
    const ok = await copyText(address);
    setCopied(ok ? '已复制连接地址' : '复制失败');
    window.setTimeout(() => setCopied(''), 1800);
  };

  return (
    <div className="asset-detail-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="asset-detail-panel" role="dialog" aria-label="连接详情">
        <header className="asset-detail-head">
          <div className="asset-detail-identity">
            <AssetIcon kind="auto" host={connection.host} size={38} />
            <div>
              <div className="eyebrow">ASSET / {KIND_LABEL[connection.kind]}</div>
              <h2>{connection.host.name}</h2>
              <div className="asset-detail-sub mono-sm">{address}</div>
            </div>
          </div>
          <div className="asset-detail-head-actions">
            <button
              className={`icon-btn asset-star ${connection.favorite ? 'active' : ''}`}
              title={connection.favorite ? '取消收藏' : '收藏'}
              aria-label={connection.favorite ? '取消收藏' : '收藏'}
              onClick={onToggleFavorite}
            >
              <StarIcon size={16} filled={Boolean(connection.favorite)} />
            </button>
            <button className="icon-btn" title="关闭" aria-label="关闭" onClick={onClose}>✕</button>
          </div>
        </header>

        <div className="asset-detail-body">
          <section className="asset-detail-section">
            <h3>连接信息</h3>
            <dl className="asset-detail-grid">
              <dt>连接类型</dt><dd>{KIND_LABEL[connection.kind]}</dd>
              <dt>连接地址</dt><dd className="mono-sm">{address}</dd>
              <dt>所属文件夹</dt><dd>{connection.folder || '未分组'}</dd>
              <dt>主机名称</dt><dd>{connection.host.host}</dd>
              <dt>端口 / 路径</dt><dd>{connection.host.port || '—'}</dd>
            </dl>
          </section>
          <section className="asset-detail-section">
            <h3>资产状态</h3>
            <div className="asset-detail-tags">
              <span className="pill">{KIND_LABEL[connection.kind]}</span>
              <span className={`pill ${connection.favorite ? 'ok' : ''}`}>{connection.favorite ? '已收藏' : '未收藏'}</span>
              {connection.options?.vnc?.savePassword && <span className="pill ok">VNC 密码已保存</span>}
            </div>
          </section>
        </div>

        <footer className="asset-detail-foot">
          <span className="asset-detail-copied">{copied}</span>
          <button className="btn" onClick={() => void copyAddress()}><Icon name="copy" size={13} /> 复制连接地址</button>
          <button className="btn" onClick={onEdit}><Icon name="edit" size={13} /> 编辑</button>
          <button className="btn primary" onClick={onOpen}><Icon name="terminal" size={13} /> 打开</button>
        </footer>
      </aside>
    </div>
  );
}
