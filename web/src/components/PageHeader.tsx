import type { ReactNode } from 'react';

interface Props {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}

/** 所有工作区页面共用的标题区域，保证 K8s / 连接 / KVM / 搜索 的视觉语言一致。 */
export function PageHeader({ eyebrow, title, description, actions }: Props) {
  return (
    <header className="page-header">
      <div className="page-header-title">
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description ? <div className="page-header-desc muted">{description}</div> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}
