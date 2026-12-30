import type { ReactNode } from 'react';

export interface ConnectionPropertyCategory {
  id: string;
  label: string;
}

interface Props {
  title: string;
  ariaLabel?: string;
  categories: ConnectionPropertyCategory[];
  active: string;
  onActive: (id: string) => void;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}

export function ConnectionPropertyDialog({
  title,
  ariaLabel,
  categories,
  active,
  onActive,
  onClose,
  footer,
  children,
}: Props) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal connection-property-modal" role="dialog" aria-label={ariaLabel ?? title}>
        <header>
          <h2>{title}</h2>
          <button className="btn tiny" onClick={onClose}>关闭</button>
        </header>
        <div className="connection-property-layout">
          <nav className="connection-property-nav" aria-label="连接属性分类">
            {categories.map((category) => (
              <button
                type="button"
                key={category.id}
                className={active === category.id ? 'active' : ''}
                onClick={() => onActive(category.id)}
              >
                {category.label}
              </button>
            ))}
          </nav>
          <div className="connection-property-body">{children}</div>
        </div>
        <footer className="modal-footer">{footer}</footer>
      </div>
    </div>
  );
}
