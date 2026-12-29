// 打包 Windows 安装包（NSIS）：先复用 build-electron.mjs 生成桌面版，再用 electron-builder 打 NSIS 安装程序。
// 用法：node scripts/build-installer.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const node = process.execPath;

function run(args) {
  console.log(`> ${node} ${args.join(' ')}`);
  execFileSync(node, args, { cwd: root, stdio: 'inherit' });
}

// 1) 生成最新桌面版（dist-electron/OpsWorkbench）
if (!existsSync(join(root, 'node_modules', 'electron', 'dist', 'electron.exe'))) {
  run([join(root, 'node_modules', 'electron', 'install.js')]);
}
run([join(root, 'scripts', 'build-electron.mjs')]);

const packApp = join(root, 'dist-electron', 'OpsWorkbench', 'resources', 'app');
if (!existsSync(join(packApp, 'server.cjs'))) throw new Error('未找到 build-electron 产物：resources/app/server.cjs');

// 2) 准备 electron-builder 的应用目录（干净的 package.json，不带开发依赖）
const appDir = join(root, 'build', 'installer-app');
const outDir = join(root, 'dist-installer');
rmSync(appDir, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
for (const file of ['main.cjs', 'preload.cjs', 'server.cjs', 'icon.png']) {
  copyFileSync(join(packApp, file), join(appDir, file));
}
const packNodeModules = join(packApp, 'node_modules');
if (existsSync(packNodeModules)) {
  cpSync(packNodeModules, join(appDir, 'node_modules'), { recursive: true, dereference: true });
}
const packTools = join(packApp, 'tools');
if (existsSync(packTools)) {
  cpSync(packTools, join(appDir, 'tools'), { recursive: true, dereference: true });
}
const version = '1.2.4';
writeFileSync(
  join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'ops-workbench',
      productName: '运维工作台',
      version,
      description: 'K8s / SSH 运维工作台',
      author: 'Ops Workbench',
      private: true,
      main: 'main.cjs',
      dependencies: {
        'node-pty': '1.1.0',
        serialport: '13.0.0',
      },
    },
    null,
    2,
  ),
  'utf8',
);

// 3) electron-builder 配置
const electronVersion = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
const icon = join(root, 'electron', 'icon.ico');
if (!existsSync(icon)) throw new Error('缺少 electron/icon.ico（Windows 安装包图标）');
const config = {
  appId: 'com.opsworkbench.desktop',
  productName: '运维工作台',
  copyright: 'Ops Workbench',
  directories: { app: appDir, output: outDir },
  electronDist: join(root, 'node_modules', 'electron', 'dist'),
  electronVersion,
  asar: true,
  npmRebuild: false,
  nodeGypRebuild: false,
    asarUnpack: ['node_modules/node-pty/**', 'node_modules/serialport/**', 'node_modules/@serialport/**', 'tools/**'],
    files: ['main.cjs', 'preload.cjs', 'server.cjs', 'package.json', 'icon.png', 'node_modules/**', 'tools/**'],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon,
    executableName: 'OpsWorkbench',
    artifactName: 'OpsWorkbench-Setup-${version}.exe',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: '运维工作台',
    uninstallDisplayName: '运维工作台',
    deleteAppDataOnUninstall: false,
    runAfterFinish: true,
  },
};
const configPath = join(root, 'build', 'installer-config.json');
writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');

// 4) 调用 electron-builder CLI
// 不在 electron-builder 内隐式发布：GitHub Actions 由后续 Release 步骤统一上传产物
run([
  join(root, 'node_modules', 'electron-builder', 'cli.js'),
  '--win',
  'nsis',
  '--x64',
  '--config',
  configPath,
  '--publish',
  'never',
]);

console.log(`\n安装包输出目录：${outDir}`);
