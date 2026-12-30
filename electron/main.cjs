// Electron 主进程：内置启动运维工作台服务，然后打开桌面窗口（不再依赖浏览器）。
if (process.env.ELECTRON_RUN_AS_NODE === '1' && !process.versions.electron) {
  console.error('运维工作台：检测到环境变量 ELECTRON_RUN_AS_NODE=1，请使用 start.cmd 启动，或先清除该环境变量再运行 OpsWorkbench.exe。');
  process.exit(1);
}
const { app, BrowserWindow, Menu, dialog, shell, nativeImage, ipcMain, screen, safeStorage, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');

// 统一产品名后保留旧桌面版的数据目录，避免窗口状态、主题和 SSH 配置丢失。
try {
  const appData = app.getPath('appData');
  const nextData = path.join(appData, '运维工作台');
  const legacyData = path.join(appData, 'K8s 控制台');
  const profileStoreSize = (dir) => {
    let score = 0;
    const relative = 'Local Storage/leveldb';
    try {
      for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
        if (entry.isFile()) score += fs.statSync(path.join(dir, relative, entry.name)).size;
      }
    } catch {
      /* 子目录不存在时忽略 */
    }
    return score;
  };
  // 新名字目录可能只是首次启动生成的小配置；旧目录里有真实资产和设置时优先保留旧目录。
  const legacyStore = profileStoreSize(legacyData);
  const nextStore = profileStoreSize(nextData);
  const legacyHasWindow = fs.existsSync(path.join(legacyData, 'window-state.json'));
  const nextHasWindow = fs.existsSync(path.join(nextData, 'window-state.json'));
  if (
    fs.existsSync(legacyData) &&
    (!fs.existsSync(nextData) || legacyStore > nextStore || (legacyStore === nextStore && legacyStore > 0 && legacyHasWindow && !nextHasWindow))
  ) {
    app.setPath('userData', legacyData);
  }
} catch {
  /* 用户数据路径不可用时继续使用 Electron 默认路径 */
}
let serverModule;
try {
  serverModule = require('./server.cjs');
} catch {
  serverModule = require('../build/server.cjs');
}
const { startConsole } = serverModule;

let handle = null;
let mainWindow = null;

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState() {
  try {
    const data = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (data && Number.isFinite(data.width) && Number.isFinite(data.height)) {
      const state = { width: Math.max(1100, data.width), height: Math.max(680, data.height), maximized: Boolean(data.maximized) };
      if (Number.isFinite(data.x) && Number.isFinite(data.y)) {
        const visible = screen.getAllDisplays().some((display) => {
          const area = display.workArea;
          return data.x < area.x + area.width - 80 && data.x + state.width > area.x + 80 && data.y < area.y + area.height - 80 && data.y + state.height > area.y + 40;
        });
        if (visible) {
          state.x = data.x;
          state.y = data.y;
        }
      }
      return state;
    }
  } catch {
    /* 首次启动或文件损坏时使用默认大小 */
  }
  // 默认窗口比旧版收敛一档；用户已有保存的窗口大小仍会优先使用。
  return { width: 1400, height: 830 };
}

function saveWindowState() {
  try {
    if (!mainWindow) return;
    const bounds = mainWindow.isMaximized() || mainWindow.isMinimized() ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
    fs.writeFileSync(windowStatePath(), JSON.stringify({ ...bounds, maximized: mainWindow.isMaximized() }), 'utf8');
  } catch {
    /* ignore */
  }
}

ipcMain.on('window:minimize', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});
ipcMain.on('window:toggle-maximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('window:close', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});
ipcMain.on('window:is-maximized', (event) => {
  event.returnValue = Boolean(BrowserWindow.fromWebContents(event.sender)?.isMaximized());
});
ipcMain.handle('clipboard:read', () => clipboard.readText());
ipcMain.handle('clipboard:write', (_event, text) => {
  clipboard.writeText(String(text ?? ''));
});
ipcMain.handle('file:open-path', async (_event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath) return '无效路径';
  return shell.openPath(targetPath);
});
ipcMain.handle('file:show-in-folder', (_event, targetPath) => {
  if (typeof targetPath !== 'string' || !targetPath) return false;
  shell.showItemInFolder(targetPath);
  return true;
});
ipcMain.handle('open-external', async (_event, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('dialog:pick-file', async (event, options) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const result = await dialog.showOpenDialog(parent, {
    title: typeof options?.title === 'string' ? options.title : '选择文件',
    properties: ['openFile'],
    filters: [
      { name: '私钥文件', extensions: ['pem', 'key', 'ppk', 'id_rsa', 'id_ed25519', 'id_ecdsa'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  return result.canceled ? '' : result.filePaths[0] ?? '';
});

ipcMain.handle('dialog:save-file', async (event, options) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const result = await dialog.showSaveDialog(parent, {
    title: typeof options?.title === 'string' ? options.title : '保存文件',
    defaultPath: typeof options?.defaultPath === 'string' ? options.defaultPath : undefined,
    filters: [{ name: '所有文件', extensions: ['*'] }],
  });
  if (result.canceled || !result.filePath) return '';
  fs.writeFileSync(result.filePath, String(options?.content ?? ''), 'utf8');
  return result.filePath;
});

ipcMain.handle('dialog:read-file', async (event, options) => {
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const result = await dialog.showOpenDialog(parent, {
    title: typeof options?.title === 'string' ? options.title : '打开文件',
    properties: ['openFile'],
    filters: [{ name: '所有文件', extensions: ['*'] }],
  });
  if (result.canceled || !result.filePaths[0]) return '';
  const file = result.filePaths[0];
  const stat = fs.statSync(file);
  if (stat.size > 10 * 1024 * 1024) throw new Error('文件超过 10 MB，无法导入。');
  return fs.readFileSync(file, 'utf8');
});

const UPDATE_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const UPDATE_DIALOG_TITLE = '运维工作台更新';

function isAllowedUpdateUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    return parsed.protocol === 'https:' && UPDATE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function updateTempDir() {
  return path.join(app.getPath('temp'), 'ops-workbench-updates');
}

function isDownloadedInstaller(filePath) {
  if (typeof filePath !== 'string' || !filePath || !/\.exe$/i.test(filePath)) return false;
  const resolved = path.resolve(filePath);
  const root = path.resolve(updateTempDir());
  return resolved.startsWith(`${root}${path.sep}`);
}

function downloadInstaller(rawUrl, version, sender, expectedSha256 = '') {
  return new Promise((resolve, reject) => {
    const dir = updateTempDir();
    fs.mkdirSync(dir, { recursive: true });
    const safeVersion = String(version || 'update').replace(/[^\w.-]/g, '_');
    const destination = path.join(dir, `OpsWorkbench-Setup-${safeVersion}.exe`);
    const part = `${destination}.part`;
    let lastProgress = 0;
    let redirects = 0;

    const finish = (err) => {
      if (err) {
        try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
        reject(err);
        return;
      }
      try {
        if (expectedSha256) {
          const actual = createHash('sha256').update(fs.readFileSync(part)).digest('hex');
          if (actual.toLowerCase() !== String(expectedSha256).toLowerCase()) {
            fs.rmSync(part, { force: true });
            reject(new Error('更新安装包校验失败，已取消安装。'));
            return;
          }
        }
        fs.rmSync(destination, { force: true });
        fs.renameSync(part, destination);
        resolve(destination);
      } catch (renameError) {
        reject(renameError);
      }
    };

    const fetchToFile = (url) => {
      if (!isAllowedUpdateUrl(url)) {
        finish(new Error('更新下载地址不受信任。'));
        return;
      }
      const client = url.startsWith('https:') ? https : http;
      const request = client.get(url, {
        headers: { 'User-Agent': 'OpsWorkbench-Updater' },
        timeout: 30_000,
      }, (response) => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          redirects += 1;
          if (redirects > 5) {
            finish(new Error('更新下载重定向次数过多。'));
            return;
          }
          fetchToFile(new URL(response.headers.location, url).toString());
          return;
        }
        if (status !== 200) {
          response.resume();
          finish(new Error(`更新下载失败：HTTP ${status}`));
          return;
        }
        const total = Number(response.headers['content-length']) || 0;
        let downloaded = 0;
        const output = fs.createWriteStream(part);
        response.on('data', (chunk) => {
          downloaded += chunk.length;
          const now = Date.now();
          if (now - lastProgress >= 200 || (total > 0 && downloaded >= total)) {
            lastProgress = now;
            if (!sender.isDestroyed()) {
              sender.send('update:progress', { downloaded, total });
            }
          }
        });
        response.on('error', finish);
        output.on('error', finish);
        output.on('finish', () => finish());
        response.pipe(output);
      });
      request.on('timeout', () => request.destroy(new Error('更新下载超时。')));
      request.on('error', finish);
    };

    fetchToFile(rawUrl);
  });
}

function launchUpdateInstaller(installerPath) {
  if (!isDownloadedInstaller(installerPath) || !fs.existsSync(installerPath)) {
    throw new Error('找不到已下载的更新安装包。');
  }
  const dir = updateTempDir();
  fs.mkdirSync(dir, { recursive: true });
  const helper = path.join(dir, 'install-update-helper.cjs');
  const appPath = process.execPath;
  const helperCode = [
    "const { spawn } = require('node:child_process');",
    `setTimeout(() => {`,
    `  const installer = spawn(${JSON.stringify(installerPath)}, ['/S', '--updated'], { detached: true, stdio: 'ignore' });`,
    `  installer.on('exit', () => {`,
    `    setTimeout(() => {`,
    `      const env = { ...process.env };`,
    `      delete env.ELECTRON_RUN_AS_NODE;`,
    `      const app = spawn(${JSON.stringify(appPath)}, [], { detached: true, stdio: 'ignore', env });`,
    `      app.unref();`,
    `    }, 1000);`,
    `  });`,
    `}, 700);`,
  ].join('\n');
  fs.writeFileSync(helper, helperCode, 'utf8');
  const child = spawn(process.execPath, [helper], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  child.unref();
  setTimeout(() => app.quit(), 250);
}

function confirmAndInstallUpdate(event, installerPath) {
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const options = {
    type: 'info',
    title: UPDATE_DIALOG_TITLE,
    message: '更新已下载，是否立即重启并安装？',
    detail: '应用会短暂退出，安装完成后自动重新启动。',
    buttons: ['立即重启并安装', '稍后'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  const result = parent ? dialog.showMessageBoxSync(parent, options) : dialog.showMessageBoxSync(options);
  if (result !== 0) return { status: 'downloaded', path: installerPath };
  launchUpdateInstaller(installerPath);
  return { status: 'installing', path: installerPath };
}

ipcMain.handle('update:start', async (event, payload) => {
  const url = String(payload?.url ?? '');
  const version = String(payload?.version ?? '');
  const sha256 = String(payload?.sha256 ?? '');
  if (!isAllowedUpdateUrl(url)) throw new Error('更新下载地址不受信任。');
  const installerPath = await downloadInstaller(url, version, event.sender, sha256);
  return confirmAndInstallUpdate(event, installerPath);
});

ipcMain.handle('update:install', async (event, installerPath) => {
  return confirmAndInstallUpdate(event, String(installerPath ?? ''));
});

function argValue(args, name) {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
  return undefined;
}

async function boot() {
  // 供更新检查接口读取当前应用版本。
  process.env.K8S_CONSOLE_VERSION = app.getVersion();
  // Electron 会把未知的 --xxx 当成 Chromium 参数报错，所以桌面版支持：
  //   1) 环境变量 K8S_CONSOLE_KUBECONFIG / K8S_CONSOLE_CONTEXT / K8S_CONSOLE_DEMO / K8S_CONSOLE_PORT
  //   2) 用 `OpsWorkbench.exe -- --kubeconfig ...` 传参（-- 之后的参数）
  const sep = process.argv.indexOf('--');
  const appArgs = sep >= 0 ? process.argv.slice(sep + 1) : [];
  const serveOnly = process.env.K8S_CONSOLE_SERVE_ONLY === '1' || appArgs.includes('--serve-only');
  const demo = process.env.K8S_CONSOLE_DEMO === '1' || appArgs.includes('--demo');
  const kubeconfig = process.env.K8S_CONSOLE_KUBECONFIG || argValue(appArgs, 'kubeconfig');
  const context = process.env.K8S_CONSOLE_CONTEXT || argValue(appArgs, 'context');
  const portArg = process.env.K8S_CONSOLE_PORT !== undefined ? process.env.K8S_CONSOLE_PORT : argValue(appArgs, 'port');
  // 固定桌面版默认端口：localStorage 按来源（含端口）隔离，端口每次随机会导致主题/模式等设置重启丢失。
  const DEFAULT_DESKTOP_PORT = 17888;
  const port = portArg !== undefined ? Number(portArg) : DEFAULT_DESKTOP_PORT;
  const baseOptions = {
    host: '127.0.0.1',
    secretCrypto: {
      available: safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(String(plain)).toString('base64'),
      decrypt: (encrypted) => safeStorage.decryptString(Buffer.from(String(encrypted), 'base64')),
    },
    demo,
    kubeconfig,
    context,
    // 桌面版使用打包时嵌入的前端资源，不依赖磁盘上的 web/dist。
    webDir: path.join(__dirname, '__embedded__'),
  };
  try {
    handle = await startConsole({ ...baseOptions, port });
  } catch (err) {
    // 默认端口被占用时回退到随机端口，保证程序仍能启动
    if (portArg === undefined && err && err.code === 'EADDRINUSE') {
      handle = await startConsole({ ...baseOptions, port: 0 });
    } else {
      throw err;
    }
  }

  if (serveOnly) {
    console.log(`CONSOLE_URL=${handle.url}`);
    return;
  }

  const iconPath = path.join(__dirname, 'icon.png');
  const icon = nativeImage.createFromPath(iconPath);
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    ...(state.x !== undefined ? { x: state.x, y: state.y } : {}),
    minWidth: 1100,
    minHeight: 680,
    // 默认主题为明亮白底；避免浅色主题启动时先闪一帧深色背景。
    backgroundColor: '#ffffff',
    title: '运维工作台',
    icon: icon.isEmpty() ? undefined : icon,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);

  if (state.maximized) mainWindow.maximize();
  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveWindowState, 400);
  };
  mainWindow.on('resize', scheduleSave);
  mainWindow.on('move', scheduleSave);
  mainWindow.on('maximize', scheduleSave);
  mainWindow.on('unmaximize', scheduleSave);
  mainWindow.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveWindowState();
  });

  const sendMaximized = () => {
    if (mainWindow) mainWindow.webContents.send('window:maximized', Boolean(mainWindow.isMaximized()));
  };
  mainWindow.on('maximize', sendMaximized);
  mainWindow.on('unmaximize', sendMaximized);

  // 页面里的外链用系统浏览器打开，不在应用窗口内跳转。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (handle && !url.startsWith(handle.url)) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });

  await mainWindow.loadURL(handle.url);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const separatorIndex = process.argv.indexOf('--');
const serveOnly =
  process.env.K8S_CONSOLE_SERVE_ONLY === '1' ||
  (separatorIndex >= 0 && process.argv.slice(separatorIndex + 1).includes('--serve-only'));

if (!serveOnly) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  }
}

app.whenReady().then(boot).catch((err) => {
  console.error(err);
  if (!serveOnly) {
    dialog.showErrorBox('运维工作台启动失败', String(err && err.stack ? err.stack : err));
  }
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (handle) {
    handle.close().catch(() => {});
    handle = null;
  }
});
