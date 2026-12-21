interface Props {
  suggestions: string[];
  onPick: (command: string) => void;
  bottom?: number | string;
}

export function TerminalHistoryPopup({ suggestions, onPick, bottom = 14 }: Props) {
  if (!suggestions.length) return null;
  return (
    <div className="terminal-history-pop" style={{ bottom }} role="listbox" aria-label="历史命令建议">
      <div className="terminal-history-head">
        <span>历史命令</span>
        <span className="terminal-history-hint">Tab 采纳</span>
      </div>
      {suggestions.map((command, index) => (
        <button
          key={command}
          className="terminal-history-item"
          role="option"
          title="填入这条历史命令"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(command)}
        >
          <span className="terminal-history-command">{command}</span>
          {index === 0 && <kbd>Tab</kbd>}
        </button>
      ))}
    </div>
  );
}
