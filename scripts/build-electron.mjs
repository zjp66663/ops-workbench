// 打包 Electron 桌面版（独立窗口，不再打开浏览器）。
//
//   npm run build:desktop
//
// 产物：dist-electron/OpsWorkbench/OpsWorkbench.exe（整个文件夹可拷贝分发）。

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const nodeModules = join(root, 'node_modules');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// 1) 构建前端
run(process.execPath, [join(nodeModules, 'vite', 'bin', 'vite.js'), 'build', '--config', 'web/vite.config.ts']);

// 2) 生成嵌入式前端资源（打包完成后恢复源文件）
const distDir = join(root, 'web', 'dist');
const entries = walk(distDir).map((file) => {
  const urlPath = '/' + relative(distDir, file).split('\\').join('/');
  const ext = urlPath.slice(urlPath.lastIndexOf('.'));
  const type = CONTENT_TYPES[ext] ?? 'application/octet-stream';
  return `  ${JSON.stringify(urlPath)}: { type: ${JSON.stringify(type)}, body: ${JSON.stringify(readFileSync(file).toString('base64'))} }`;
});
const assetsModule = join(root, 'server', 'src', 'web-assets.ts');
const backup = existsSync(assetsModule) ? readFileSync(assetsModule) : null;
writeFileSync(
  assetsModule,
  `// 打包桌面版时自动生成，勿手改。\nexport const EMBEDDED_WEB: Record<string, { type: string; body: string }> = {\n${entries.join(',\n')}\n};\n`,
  'utf8',
);

try {
  mkdirSync(join(root, 'build'), { recursive: true });
  // 3) 把服务端（含 startConsole）打成 CJS 模块给 Electron 主进程 require
  run(process.execPath, [
    join(nodeModules, 'esbuild', 'bin', 'esbuild'),
    'server/src/console.ts',
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node22',
    '--outfile=build/server.cjs',
    '--external:cpu-features',
    '--external:node-pty',
    '--external:serialport',
    '--external:*.node',
    '--log-level=warning',
  ]);

  // 4) 组装 Electron 应用目录
  const electronDist = join(nodeModules, 'electron', 'dist');
  if (!existsSync(join(electronDist, 'electron.exe'))) {
    throw new Error('Electron 二进制不存在，请先运行: node node_modules/electron/install.js');
  }
  const outRoot = join(root, 'dist-electron');
  const appDir = join(outRoot, 'OpsWorkbench');
  rmSync(appDir, { recursive: true, force: true });
  mkdirSync(appDir, { recursive: true });
  cpSync(electronDist, appDir, { recursive: true });

  // 主程序改名
  renameSync(join(appDir, 'electron.exe'), join(appDir, 'OpsWorkbench.exe'));

  // 精简语言包（保留中英文）
  const locales = join(appDir, 'locales');
  if (existsSync(locales)) {
    for (const file of readdirSync(locales)) {
      if (!['zh-CN.pak', 'en-US.pak'].includes(file)) rmSync(join(locales, file), { force: true });
    }
  }

  // 资源目录：替换默认应用为我们的应用
  const resources = join(appDir, 'resources');
  rmSync(join(resources, 'default_app.asar'), { force: true });
  const ourApp = join(resources, 'app');
  rmSync(ourApp, { recursive: true, force: true });
  mkdirSync(ourApp, { recursive: true });
  copyFileSync(join(root, 'electron', 'main.cjs'), join(ourApp, 'main.cjs'));
  copyFileSync(join(root, 'electron', 'preload.cjs'), join(ourApp, 'preload.cjs'));
  copyFileSync(join(root, 'electron', 'icon.png'), join(ourApp, 'icon.png'));
  copyFileSync(join(root, 'build', 'server.cjs'), join(ourApp, 'server.cjs'));
  // Everything CLI：本地快速搜索由它负责查询 Everything 索引。
  const everythingCli = join(root, 'tools', 'everything', 'es.exe');
  const everythingExe = join(root, 'tools', 'everything', 'Everything.exe');
  if (existsSync(everythingCli) || existsSync(everythingExe)) {
    const everythingDir = join(ourApp, 'tools', 'everything');
    mkdirSync(everythingDir, { recursive: true });
    if (existsSync(everythingCli)) copyFileSync(everythingCli, join(everythingDir, 'es.exe'));
    if (existsSync(everythingExe)) copyFileSync(everythingExe, join(everythingDir, 'Everything.exe'));
  }
  // node-pty 是本地终端所需的原生模块，必须保持外部依赖随应用一起分发；
  // 只保留 Windows x64 预编译文件，去掉调试符号以减小体积。
  const nodePtySrc = join(nodeModules, 'node-pty');
  if (existsSync(nodePtySrc)) {
    cpSync(nodePtySrc, join(ourApp, 'node_modules', 'node-pty'), {
      recursive: true,
      dereference: true,
      filter: (src) => {
        if (src.endsWith('.pdb')) return false;
        const rel = relative(nodePtySrc, src).split('\\').join('/');
        if (rel === 'prebuilds' || rel.startsWith('prebuilds/')) {
          return rel === 'prebuilds' || rel.startsWith('prebuilds/win32-x64');
        }
        return true;
      },
    });
  }
  // 串口终端依赖 serialport 及其传递依赖（原生 bindings 需随应用分发）
  const serialPackages = [
    'serialport',
    '@serialport/binding-mock',
    '@serialport/bindings-cpp',
    '@serialport/bindings-interface',
    '@serialport/parser-byte-length',
    '@serialport/parser-cctalk',
    '@serialport/parser-delimiter',
    '@serialport/parser-inter-byte-timeout',
    '@serialport/parser-packet-length',
    '@serialport/parser-readline',
    '@serialport/parser-ready',
    '@serialport/parser-regex',
    '@serialport/parser-slip-encoder',
    '@serialport/parser-spacepacket',
    '@serialport/stream',
    'debug',
    'ms',
    'node-addon-api',
    'node-gyp-build',
  ];
  for (const name of serialPackages) {
    const src =
      [join(nodeModules, name), join(nodeModules, '.pnpm', 'node_modules', name)].find((candidate) =>
        existsSync(candidate),
      ) ?? null;
    if (!src) continue;
    const destination = join(ourApp, 'node_modules', name);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(src, destination, {
      recursive: true,
      dereference: true,
      filter: (file) => !file.endsWith('.pdb'),
    });
  }
  writeFileSync(
    join(ourApp, 'package.json'),
    JSON.stringify({ name: 'ops-workbench', productName: '运维工作台', version: '1.2.4', private: true, main: 'main.cjs' }, null, 2),
    'utf8',
  );
  // 启动器：清掉可能存在的 ELECTRON_RUN_AS_NODE 环境变量后再启动窗口版
  writeFileSync(
    join(appDir, 'start.cmd'),
    ['@echo off', 'set ELECTRON_RUN_AS_NODE=', 'start "" "%~dp0OpsWorkbench.exe" %*', ''].join('\r\n'),
    'utf8',
  );

  console.log(`\n已生成桌面版：${join(appDir, 'OpsWorkbench.exe')}`);
} finally {
  if (backup) writeFileSync(assetsModule, backup);
}
