import type { ClusterInfo, Meta } from './api';
import { Icon } from './icons';

interface Props {
  meta: Meta;
  onAdd: () => void;
  onActivate: (id: string) => void;
  onRename: (id: string, current: string) => void;
  onRemove: (id: string, name: string) => void;
}

export function ClustersView({ meta, onAdd, onActivate, onRename, onRemove }: Props) {
  return (
    <div className="conn-wrap">
      <div className="conn-head">
        <div>
          <div className="conn-title">K8s 集群</div>
          <div className="conn-sub muted">每个集群对应一份 kubeconfig；通过路径添加的集群会在下次启动时自动恢复</div>
        </div>
        <button className="btn primary" onClick={onAdd}>
          <Icon name="plus" size={14} />添加 K8s 集群
        </button>
      </div>

      {meta.clusters.length === 0 ? (
        <div className="empty-card">
          <Icon name="cluster" size={22} />
          <div className="empty-title">还没有添加 K8s 集群</div>
          <div className="muted">支持填写本机路径、选择 kubeconfig 文件或直接粘贴内容</div>
          <button className="btn primary" onClick={onAdd}>添加 K8s 集群</button>
        </div>
      ) : (
        <div className="conn-list">
          {meta.clusters.map((cluster: ClusterInfo) => {
            const active = cluster.id === meta.activeClusterId;
            return (
              <div className={`conn-item ${active ? 'active' : ''}`} key={cluster.id}>
                <span className="rail-avatar">{cluster.name.slice(0, 1).toUpperCase()}</span>
                <div className="conn-info">
                  <div className="conn-name">
                    {cluster.name}
                    {active && <span className="pill ok">当前</span>}
                  </div>
                  <div className="conn-meta">
                    <span className="mono-sm muted">{cluster.server}</span>
                    <span className="muted">context：{cluster.currentContext}</span>
                    {cluster.contexts.length > 1 && <span className="muted">{cluster.contexts.length} 个 context</span>}
                  </div>
                </div>
                <div className="conn-actions">
                  {!active && (
                    <button className="btn tiny" onClick={() => onActivate(cluster.id)}>切换</button>
                  )}
                  <button className="btn tiny" onClick={() => onRename(cluster.id, cluster.name)}>重命名</button>
                  <button className="btn tiny danger" onClick={() => onRemove(cluster.id, cluster.name)}>移除</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
