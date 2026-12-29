import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface SplitResizeHandleProps {
  orientation: 'vertical' | 'horizontal';
  ratio: number;
  min?: number;
  max?: number;
  onChange: (ratio: number) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function SplitResizeHandle({ orientation, ratio, min = 0.15, max = 0.85, onChange }: SplitResizeHandleProps) {
  const drag = useRef<{ start: number; startRatio: number; lastRatio: number } | null>(null);

  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    document.body.classList.remove('resizing-split');
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* pointer capture may already be released */
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      start: orientation === 'vertical' ? event.clientX : event.clientY,
      startRatio: ratio,
      lastRatio: ratio,
    };
    document.body.classList.add('resizing-split');
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    const container = event.currentTarget.parentElement;
    if (!active || !container) return;
    const rect = container.getBoundingClientRect();
    const size = orientation === 'vertical' ? rect.width : rect.height;
    if (size <= 1) return;
    const position = (orientation === 'vertical' ? event.clientX : event.clientY) - (orientation === 'vertical' ? rect.left : rect.top);
    const next = clamp(position / size, min, max);
    if (Math.abs(next - active.lastRatio) < 0.001) return;
    active.lastRatio = next;
    onChange(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -step : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? step : 0;
    if (!delta) return;
    event.preventDefault();
    onChange(clamp(ratio + delta, min, max));
  };

  return (
    <div
      className={`split-resize-handle ${orientation}`}
      style={orientation === 'vertical' ? { left: `${ratio * 100}%` } : { top: `${ratio * 100}%` }}
      role="separator"
      aria-label="调整终端分栏比例"
      aria-orientation={orientation}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      title="拖动调整分栏比例，双击恢复 50/50"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => onChange(0.5)}
      onKeyDown={handleKeyDown}
    />
  );
}
