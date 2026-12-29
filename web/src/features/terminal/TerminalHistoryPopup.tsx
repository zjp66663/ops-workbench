interface Props {
  suggestions: string[];
  onPick: (command: string) => void;
}

/**
 * A single-line history hint that sits below the terminal instead of floating
 * over the prompt. The full suggestions remain available through the existing
 * command bar / history mechanism.
 */
export function TerminalHistoryPopup({ suggestions, onPick }: Props) {
  if (!suggestions.length) return null;
  const first = suggestions[0];
  return (
    <div className="terminal-history-pop terminal-history-bar" role="listbox" aria-label="历史命令建议">
      <span className="terminal-history-label">历史</span>
      <button
        className="terminal-history-item"
        role="option"
        aria-selected="true"
        title={first}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onPick(first)}
      >
        <span className="terminal-history-command">{first}</span>
      </button>
      {suggestions.length > 1 && (
        <span className="terminal-history-count" title={`还有 ${suggestions.length - 1} 条匹配`}>
          +{suggestions.length - 1}
        </span>
      )}
      <span className="terminal-history-hint">Tab 采纳</span>
    </div>
  );
}
