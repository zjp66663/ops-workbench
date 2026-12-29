import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectHighlightMatches, paletteForBackground } from '../web/src/features/terminal/highlight-rules.ts';

function kinds(text: string): string[] {
  return collectHighlightMatches(text).map((match) => match.kind);
}

test('shell script tokens are recognized', () => {
  const kindsFound = kinds([
    '# 综合管理脚本',
    "RED='\\033[0;31m'",
    'if ! command -v lvm &>/dev/null; then',
    '  echo -e "${RED}[错误] 请先安装 lvm2${NC}"',
    '  local val="$1"',
    '  exit 1',
    'fi',
  ].join('\n'));
  for (const expected of ['comment', 'variable', 'string', 'keyword', 'builtin', 'operator', 'number']) {
    assert.ok(kindsFound.includes(expected), `expected ${expected} in ${kindsFound.join(', ')}`);
  }
});

test('network and status values are highlighted', () => {
  const kindsFound = kinds('error 192.168.1.10 https://example.com root@host');
  for (const expected of ['error', 'info', 'link']) {
    assert.ok(kindsFound.includes(expected), `expected ${expected} in ${kindsFound.join(', ')}`);
  }
  const addresses = collectHighlightMatches('192.168.1.10').filter((match) => match.kind === 'info');
  assert.equal(addresses.length, 1);
  assert.equal(addresses[0].start, 0);
  assert.equal(addresses[0].end, 12);
});

test('prompt tokens are detected separately', () => {
  const kindsFound = kinds('[root@localhost ~]# echo ok');
  assert.ok(kindsFound.includes('prompt'));
  assert.ok(kindsFound.includes('builtin'));
});

test('light and dark palettes are different', () => {
  const dark = paletteForBackground('#000000');
  const light = paletteForBackground('#ffffff');
  assert.notEqual(dark.error, light.error);
  assert.notEqual(dark.keyword, light.keyword);
});
