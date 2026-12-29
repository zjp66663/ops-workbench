import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';
import { collectHighlightMatches, paletteForBackground } from './highlight-rules';

/**
 * Client-side syntax highlighting for terminal output without changing the
 * remote shell's ANSI output. Uses xterm decorations, so selection, copying
 * and input still use the original buffer.
 */
export class TerminalHighlighter {
  private decorations: IDecoration[] = [];
  private markers: IMarker[] = [];
  private disposables: { dispose(): void }[] = [];
  private timer: number | null = null;
  private enabled = true;
  private background = '#000000';

  constructor(private readonly term: Terminal) {
    this.disposables.push(
      term.onWriteParsed(() => this.schedule()),
      term.onScroll(() => this.schedule()),
      term.onResize(() => this.schedule()),
    );
  }

  update(enabled: boolean, background: string) {
    this.enabled = enabled;
    this.background = background;
    this.schedule();
  }

  schedule() {
    if (this.timer !== null) return;
    const scheduleFrame = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame.bind(globalThis)
      : (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16);
    this.timer = scheduleFrame(() => {
      this.timer = null;
      this.refresh();
    });
  }

  private clearDecorations() {
    for (const decoration of this.decorations) {
      try {
        decoration.dispose();
      } catch {
        /* terminal may already be disposed */
      }
    }
    for (const marker of this.markers) {
      try {
        marker.dispose();
      } catch {
        /* marker may already be disposed */
      }
    }
    this.decorations = [];
    this.markers = [];
  }

  private refresh() {
    this.clearDecorations();
    if (!this.enabled) return;
    const buffer = this.term.buffer.active;
    const palette = paletteForBackground(this.background);
    const cursorLine = buffer.baseY + buffer.cursorY;
    const rows = Math.min(this.term.rows, buffer.length);

    for (let visualRow = 0; visualRow < rows; visualRow += 1) {
      const line = buffer.getLine(buffer.viewportY + visualRow);
      if (!line) continue;
      const text = line.translateToString(true);
      if (!text) continue;
      const matches = collectHighlightMatches(text);
      if (!matches.length) continue;
      const marker = this.term.registerMarker(buffer.viewportY + visualRow - cursorLine);
      if (!marker) continue;
      this.markers.push(marker);
      let lastEnd = -1;
      for (const match of matches) {
        if (match.start < lastEnd) continue;
        lastEnd = match.end;
        // 保留终端本身输出的 ANSI 颜色；客户端高亮只处理默认前景色的单元格。
        let hasExplicitForeground = false;
        for (let column = match.start; column < match.end; column += 1) {
          const cell = line.getCell(column);
          if (cell && !cell.isFgDefault()) {
            hasExplicitForeground = true;
            break;
          }
        }
        if (hasExplicitForeground) continue;
        const decoration = this.term.registerDecoration({
          marker,
          x: match.start,
          width: Math.max(1, match.end - match.start),
          height: 1,
          layer: 'top',
          foregroundColor: palette[match.kind],
        });
        if (decoration) this.decorations.push(decoration);
      }
    }
  }

  dispose() {
    if (this.timer !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.timer);
      this.timer = null;
    }
    this.clearDecorations();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables = [];
  }
}
