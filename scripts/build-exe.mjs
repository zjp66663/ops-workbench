// 把运维工作台打包成 Windows 单文件 exe（Node SEA）。
//
//   npm run build:exe
//
// 产物：dist-exe/ops-workbench.exe。运行时会内嵌前端资源、自动打开浏览器；
// 双开已有实例时新的实例会自动换端口。

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const nodeModules = join(root, 'node_modules');
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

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

// 2) 生成嵌入式资源模块（构建结束后恢复原文件）
const distDir = join(root, 'web', 'dist');
const entries = walk(distDir).map((file) => {
  const urlPath = '/' + relative(distDir, file).split('\\').join('/');
  const ext = urlPath.slice(urlPath.lastIndexOf('.'));
  const type = CONTENT_TYPES[ext] ?? 'application/octet-stream';
  const body = readFileSync(file).toString('base64');
  return `  ${JSON.stringify(urlPath)}: { type: ${JSON.stringify(type)}, body: ${JSON.stringify(body)} }`;
});
const assetsModule = join(root, 'server', 'src', 'web-assets.ts');
const backup = existsSync(assetsModule) ? readFileSync(assetsModule) : null;
writeFileSync(
  assetsModule,
  `// 打包 exe 时自动生成，勿手改。\nexport const EMBEDDED_WEB: Record<string, { type: string; body: string }> = {\n${entries.join(',\n')}\n};\n`,
  'utf8',
);

try {
  mkdirSync(join(root, 'build'), { recursive: true });
  // 3) 把服务端打成 CJS 单文件（SEA 的主脚本要求 CommonJS）
  run(process.execPath, [
    join(nodeModules, 'esbuild', 'bin', 'esbuild'),
    'server/src/index.ts',
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node22',
    '--outfile=build/server.cjs',
    '--external:cpu-features',
    '--external:*.node',
    '--log-level=warning',
  ]);

  // 4) 生成 SEA blob
  writeFileSync(
    join(root, 'build', 'sea-config.json'),
    JSON.stringify(
      {
        main: 'build/server.cjs',
        output: 'build/sea-prep.blob',
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false,
      },
      null,
      2,
    ),
  );
  run(process.execPath, ['--experimental-sea-config', 'build/sea-config.json']);

  // 5) 复制 node.exe 并注入 blob
  const outDir = join(root, 'dist-exe');
  mkdirSync(outDir, { recursive: true });
  const exe = join(outDir, 'ops-workbench.exe');
  copyFileSync(process.execPath, exe);
  run(process.execPath, [
    join(nodeModules, 'postject', 'dist', 'cli.js'),
    exe,
    'NODE_SEA_BLOB',
    join(root, 'build', 'sea-prep.blob'),
    '--sentinel-fuse',
    SEA_FUSE,
  ]);
  console.log(`\n已生成 ${exe}`);
} finally {
  if (backup) writeFileSync(assetsModule, backup);
}
