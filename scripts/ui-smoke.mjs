// Minimal UI smoke test: load the built bundle in jsdom against a running server,
// let React render the first screen, and assert that the expected resources appear.
//
// Usage: start the server (e.g. `npm run demo`), then `node scripts/ui-smoke.mjs`.

import { JSDOM } from 'jsdom';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = (process.env.BASE_URL ?? 'http://127.0.0.1:8088').replace(/\/+$/, '');
const distDir = new URL('../web/dist/', import.meta.url);
const assetsDir = new URL('../web/dist/assets/', import.meta.url);

const indexHtml = await (await fetch(base + '/')).text();
const dom = new JSDOM(indexHtml, { url: base + '/', pretendToBeVisual: true, runScripts: 'outside-only' });
const { window } = dom;

const realFetch = globalThis.fetch.bind(globalThis);
const fetchShim = (input, init) => {
  const url = typeof input === 'string' && input.startsWith('/') ? base + input : input;
  return realFetch(url, init);
};
globalThis.fetch = fetchShim;
window.fetch = fetchShim;

window.matchMedia ??= () => ({
  matches: false,
  media: '',
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent() {
    return false;
  },
});
class FakeEventSource {
  constructor(url) {
    this.url = url;
    this.readyState = 1;
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
window.EventSource = FakeEventSource;
globalThis.EventSource = FakeEventSource;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.self = window;

for (const key of [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'HTMLElement',
  'Element',
  'Node',
  'DocumentFragment',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'localStorage',
  'sessionStorage',
  'CustomEvent',
  'Event',
]) {
  try {
    globalThis[key] = window[key];
  } catch {
    /* read-only globals such as navigator are ignored */
  }
}

const asset = readdirSync(assetsDir).find((f) => /^index-.*\.js$/.test(f));
if (!asset) throw new Error(`no built bundle found under ${distDir.href}. Run "npm run web:build" first.`);
await import(pathToFileURL(join(fileURLToPath(assetsDir), asset)).href);

await new Promise((r) => setTimeout(r, 2500));
const text = document.body.textContent ?? '';
const banner = document.querySelector('.banner')?.textContent ?? '';
const connectScreen = document.querySelector('.connect-screen');
if (connectScreen) {
  const pathEntry = Boolean(document.querySelector('#kc-path'));
  const fileTab = [...document.querySelectorAll('.connect-tabs .tab')].find((t) => t.textContent === '选择文件');
  fileTab?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 200));
  const checks = [
    ['连接界面已渲染', text.includes('添加 Kubernetes 集群')],
    ['有「选择文件」入口', Boolean(fileTab) && Boolean(document.querySelector('input[type=file]'))],
    ['有「填写路径」入口', text.includes('填写路径') && pathEntry],
    ['无报错提示', !text.includes('无法访问后端服务')],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (checks.some(([, ok]) => !ok)) process.exit(1);
  console.log('UI smoke test passed (connect screen).');
  process.exit(0);
}
const checks = [
  ['左侧集群栏渲染', Boolean(document.querySelector('.cluster-rail'))],
  ['sidebar rendered', text.includes('K8s') && text.includes('命名空间')],
  ['概览页渲染', text.includes('集群概览') && text.includes('Pod 状态分布')],
  ['no boot error', !document.querySelector('.boot-error')],
  ['no API error banner', !banner],
];

// 从概览切换到 Pod 视图
const podNav = [...document.querySelectorAll('.nav-item')].find((b) => b.textContent.trim() === 'Pod');
podNav?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 1500));
const podsText = document.body.textContent ?? '';
checks.push(
  ['pods view heading', /Pod/.test(podsText)],
  ['sample pods listed', /web-/.test(podsText)],
  ['namespace selector shows default', podsText.includes('default')],
);
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !banner ? '' : ` (${banner})`}`);

// Open the first resource's detail drawer, then the YAML tab.
const row = document.querySelector('table.grid tbody tr');
row?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 800));
const drawer = document.querySelector('.drawer');
console.log(`${drawer ? 'PASS' : 'FAIL'}  detail drawer opens on row click`);
const yamlTab = [...document.querySelectorAll('.drawer .tab')].find((t) => t.textContent === 'YAML');
yamlTab?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await new Promise((r) => setTimeout(r, 800));
const yamlText = document.querySelector('.drawer textarea')?.value ?? '';
console.log(`${yamlText.includes('kind:') ? 'PASS' : 'FAIL'}  YAML tab loads the manifest`);
checks.push(['drawer opens', Boolean(drawer)], ['yaml loads', yamlText.includes('kind:')]);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log('UI smoke test passed.');
process.exit(0);
