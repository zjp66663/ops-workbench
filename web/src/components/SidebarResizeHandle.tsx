import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface SidebarResizeHandleProps {
  left: number;
  width: number;
  min: number;
  max: number;
  defaultWidth: number;
  onChange: (width: number) => void;
  onCommit?: () => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function SidebarResizeHandle({
  left,
  width,
  min,
  max,
  defaultWidth,
  onChange,
  onCommit,
}: SidebarResizeHandleProps) {
  const drag = useRef<{ startX: number; startWidth: number; lastWidth: number } | null>(null);

  const finish = () => {
    if (!drag.current) return;
    drag.current = null;
    document.body.classList.remove('resizing-sidebar');
    onCommit?.();
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { startX: event.clientX, startWidth: width, lastWidth: width };
    document.body.classList.add('resizing-sidebar');
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active) return;
    const next = clamp(active.startWidth + event.clientX - active.startX, min, max);
    if (next === active.lastWidth) return;
    active.lastWidth = next;
    onChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = width - (event.shiftKey ? 24 : 8);
    if (event.key === 'ArrowRight') next = width + (event.shiftKey ? 24 : 8);
    if (next === null) return;
    event.preventDefault();
    onChange(clamp(next, min, max));
    onCommit?.();
  };

  return (
    <div
      className="sidebar-resize-handle"
      style={{ left }}
      role="separator"
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="拖动调整侧栏宽度，双击恢复默认"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => {
        onChange(defaultWidth);
        onCommit?.();
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
