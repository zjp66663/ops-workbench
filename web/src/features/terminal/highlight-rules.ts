export interface HighlightPalette {
  error: string;
  warning: string;
  success: string;
  info: string;
  number: string;
  link: string;
  comment: string;
  string: string;
  variable: string;
  keyword: string;
  function: string;
  builtin: string;
  operator: string;
  prompt: string;
}

export interface HighlightMatch {
  start: number;
  end: number;
  kind: keyof HighlightPalette;
}

interface HighlightRule {
  kind: keyof HighlightPalette;
  regex: RegExp;
  trimLeading?: boolean;
}

const RULES: HighlightRule[] = [
  // Shell / script syntax. Longer and earlier tokens win over generic rules.
  { kind: 'comment', regex: /(?:^|\s)#.*$/gm, trimLeading: true },
  { kind: 'prompt', regex: /^\s*(?:\[[^\]]+\]\s*)?(?:[A-Za-z0-9._-]+@[A-Za-z0-9._-]+(?::[^\s#$]*)?|[A-Za-z0-9._-]+)?[#$]\s?/g },
  { kind: 'string', regex: /"(?:\\.|[^"\\])*"|'[^']*'|`(?:\\.|[^`\\])*`/g },
  { kind: 'function', regex: /\b[A-Za-z_][A-Za-z0-9_]*\s*\(\)/g },
  { kind: 'variable', regex: /\b[A-Za-z_][A-Za-z0-9_]*=/g },
  { kind: 'variable', regex: /\$\([^)]*\)|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\$[0-9@#?$!*-]/g },
  { kind: 'keyword', regex: /\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|select|in|time|local|readonly|export|declare|typeset|return|exit|set|unset|source|shift|break|continue|trap|test)\b/g },
  { kind: 'builtin', regex: /\b(?:echo|printf|read|command|sed|awk|egrep|fgrep|grep|cut|tr|bc|expr|ls|cat|head|tail|find|rm|cp|mv|mkdir|rmdir|touch|ln|chmod|chown|tar|gzip|gunzip|lvs|vgs|pvs|lvcreate|lvextend|lvreduce|lvremove|virsh|systemctl|service|ip|ss|df|du|free|ps|top|kill|pkill|journalctl)\b/g },
  { kind: 'operator', regex: /(?:==|!=|&&|\|\||=~|<=|>=|<<|>>|\|&|[|><=;])/g },
  // General terminal output highlighting.
  { kind: 'link', regex: /https?:\/\/[^\s]+/gi },
  { kind: 'error', regex: /\b(?:error|failed|failure|fatal|denied|disconnected)\b/gi },
  { kind: 'warning', regex: /\b(?:warn(?:ing)?|deprecated|retry(?:ing)?)\b/gi },
  { kind: 'success', regex: /\b(?:success(?:ful)?|connected|running|ok|active)\b/gi },
  { kind: 'info', regex: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g },
  { kind: 'info', regex: /\b[0-9a-f]{2}(?::[0-9a-f]{2}){5}\b/gi },
  { kind: 'info', regex: /\b[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\b/g },
  { kind: 'number', regex: /\b\d+(?:\.\d+)?(?:%|ms|s|m|h|KB|MB|GB|TB|B|K|M|G|T)?\b/g },
];

export function collectHighlightMatches(text: string): HighlightMatch[] {
  const matches: HighlightMatch[] = [];
  for (const rule of RULES) {
    rule.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.regex.exec(text)) !== null) {
      if (!match[0]) break;
      let start = match.index;
      let value = match[0];
      if (rule.trimLeading) {
        const trimmed = value.trimStart();
        start += value.length - trimmed.length;
        value = trimmed;
      }
      matches.push({ start, end: start + value.length, kind: rule.kind });
    }
  }
  return matches.sort((a, b) => a.start - b.start || b.end - a.end);
}

function isLightBackground(color: string): boolean {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!hex) return false;
  const value = hex[1].length === 3 ? hex[1].split('').map((part) => part + part).join('') : hex[1];
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.58;
}

export function paletteForBackground(background: string): HighlightPalette {
  if (isLightBackground(background)) {
    return {
      error: '#b42318',
      warning: '#946200',
      success: '#18794e',
      info: '#0e7490',
      number: '#7c3aed',
      link: '#1d4ed8',
      comment: '#6b7280',
      string: '#946200',
      variable: '#0e7490',
      keyword: '#6f42c1',
      function: '#18794e',
      builtin: '#1d4ed8',
      operator: '#b42318',
      prompt: '#18794e',
    };
  }
  return {
    error: '#f47067',
    warning: '#e5c07b',
    success: '#7ee787',
    info: '#56d4dd',
    number: '#d2a8ff',
    link: '#79c0ff',
    comment: '#6e7681',
    string: '#e5c07b',
    variable: '#56d4dd',
    keyword: '#c678dd',
    function: '#7ee787',
    builtin: '#79c0ff',
    operator: '#ff7b72',
    prompt: '#7ee787',
  };
}
