// Electron 主进程：内置启动运维工作台服务，然后打开桌面窗口（不再依赖浏览器）。
if (process.env.ELECTRON_RUN_AS_NODE === '1' && !process.versions.electron) {
  console.error('运维工作台：检测到环境变量 ELECTRON_RUN_AS_NODE=1，请使用 start.cmd 启动，或先清除该环境变量再运行 OpsWorkbench.exe。');
  process.exit(1);
}
const { app, BrowserWindow, Menu, dialog, shell, nativeImage, ipcMain, screen, safeStorage, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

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
