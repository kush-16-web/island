'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { app, BrowserWindow, Menu, Tray, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, powerMonitor, protocol, screen, session, shell, systemPreferences } = require('electron');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'island-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

function getSystemAccentColor() {
  if (process.platform !== 'win32' || !systemPreferences || !systemPreferences.getAccentColor) return null;
  try {
    const raw = systemPreferences.getAccentColor();
    if (!raw || typeof raw !== 'string') return null;
    const hex = raw.length >= 6 ? raw.slice(0, 6) : raw;
    return `#${hex}`;
  } catch {
    return null;
  }
}

// High-performance GPU compositing & tile memory management
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('enable-features', 'WebGPU');
app.commandLine.appendSwitch('force-gpu-mem-available-mb', '2048');
app.commandLine.appendSwitch('gpu-rasterization-msaa-sample-count', '0');

const { Store } = require('./store');
const { WindowManager } = require('./window-manager');
const {
  NOTCH_WIN_W,
  NOTCH_WIN_H,
  normalizeVisibilityMode,
  computeNotchPosition,
} = require('./notch-geometry');
const { Scheduler } = require('./scheduler');
const { createNotifyServer, DEFAULT_PORT } = require('./notify-server');
const { CompanionBridge } = require('./companion-bridge');
const { MediaWatcher } = require('./media');
const { AppVolumeController } = require('./app-volume');
const { FullscreenWatcher } = require('./fullscreen');
const { RealtimeSessionBroker } = require('./realtime');
const { GeminiVoiceService } = require('./gemini');
const { KokoroLocalService } = require('./kokoro-tts');
const { windowsTtsService } = require('./windows-tts');
const { GroqService } = require('./groq');
const weatherService = require('./weather-service');
const { ClipboardShelfService } = require('./clipboard-shelf');
const { getSupportedTargets, detectMediaType, convertFile, removeBackgroundPreview } = require('./converter');
const { LanShareServer } = require('./share-lan');
const { SystemControlsService } = require('./system-controls');
const osdMonitor = require('./osd-monitor');
const { TaskbarManager } = require('./taskbar-manager');
const { VideoDownloaderService } = require('./downloader');
const { OriginalsVault } = require('./originals');
const { matchAndRunLocalIntent, executeConfirmedAction } = require('./local-intent');
const { OllamaService } = require('./ollama');

let geminiVoiceService = null;
let kokoroLocalService = null;
let groqService = null;
let ollamaService = null;
let windowManager = null;
let taskbarManager = null;
let appVolumeController = null;
let clipboardShelf = null;
let lanShareServer = null;
let videoDownloader = null;
let originalsVault = null;
const p2pRecvStreams = new Map();

// Ensure Windows taskbar grouping, Alt+Tab, and notifications use Island application identity
if (process.platform === 'win32') {
  app.setAppUserModelId('com.island.app');
}

// Authoritative desktop application icon (multi-res ICO on Windows, high-res PNG on POSIX)
const APP_ICON_PATH = path.join(
  __dirname,
  '..',
  'assets',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png'
);

const DEV_URL = process.env.ISLAND_DEV_URL || '';
const WIN_W = NOTCH_WIN_W;
const WIN_H = NOTCH_WIN_H;
const PET_WIN_W = 190;
const PET_WIN_H = 175;
const INBOX_LIMIT = 100;
const HUB_SHORTCUT = 'CommandOrControl+Alt+Space';
const HUB_SHORTCUT_LABEL = 'Ctrl+Alt+Space';
const VOICE_SHORTCUT = 'CommandOrControl+Shift+Space';
const VOICE_SHORTCUT_LABEL = 'Ctrl+Shift+Space';
const WORKSPACE_SHORTCUT = 'CommandOrControl+Alt+A';
const WORKSPACE_SHORTCUT_LABEL = 'Ctrl+Alt+A';
const COMPANION_SHORTCUT = 'CommandOrControl+Alt+C';
const COMPANION_SHORTCUT_LABEL = 'Ctrl+Alt+C';
const SETTINGS_SHORTCUT = 'CommandOrControl+Alt+S';
const SETTINGS_SHORTCUT_LABEL = 'Ctrl+Alt+S';

let win = null;
let petWin = null;
let tray = null;
let store = null;
let realtimeBroker = null;
let scheduler = null;
let media = null;
let notifyServer = null;
let notifyPort = DEFAULT_PORT;
let companionBridge = null;
let fullscreenWatcher = null;
let inbox = [];
let mediaState = { active: false };
let visible = true;

// ---------------------------------------------------------------- helpers

function logWindowLifecycle(event, extra = {}) {
  try {
    const logDir = (app && typeof app.getPath === 'function')
      ? app.getPath('userData')
      : path.join(__dirname, '..');
    const logPath = path.join(logDir, 'window-lifecycle.jsonl');
    const record = {
      timestamp: new Date().toISOString(),
      event,
      isDestroyed: win ? win.isDestroyed() : true,
      isVisible: (win && !win.isDestroyed()) ? win.isVisible() : false,
      isMinimized: (win && !win.isDestroyed()) ? win.isMinimized() : false,
      isFocused: (win && !win.isDestroyed()) ? win.isFocused() : false,
      isFocusable: (win && !win.isDestroyed() && typeof win.isFocusable === 'function') ? win.isFocusable() : null,
      bounds: (win && !win.isDestroyed()) ? win.getBounds() : null,
      opacity: (win && !win.isDestroyed()) ? win.getOpacity() : null,
      alwaysOnTop: (win && !win.isDestroyed()) ? win.isAlwaysOnTop() : null,
      visibleState: visible,
      ...extra,
    };
    fs.appendFileSync(logPath, JSON.stringify(record) + '\n', 'utf8');
  } catch { }
}

function logCrashDiagnostic(type, details = {}) {
  try {
    const logDir = (app && typeof app.getPath === 'function')
      ? app.getPath('userData')
      : path.join(__dirname, '..');
    const logPath = path.join(logDir, 'crash-diagnostics.jsonl');
    const record = {
      timestamp: new Date().toISOString(),
      type,
      pid: process.pid,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions?.node,
      electronVersion: process.versions?.electron,
      memory: process.memoryUsage ? process.memoryUsage() : null,
      ...details,
    };
    fs.appendFileSync(logPath, JSON.stringify(record) + '\n', 'utf8');
  } catch { }
}

process.on('uncaughtException', (err, origin) => {
  logCrashDiagnostic('uncaughtException', {
    message: err?.message,
    stack: err?.stack,
    origin,
  });
  console.error('[CRASH] Uncaught Exception:', origin, err);
});

process.on('unhandledRejection', (reason) => {
  logCrashDiagnostic('unhandledRejection', {
    reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : String(reason),
  });
  console.error('[CRASH] Unhandled Rejection:', reason);
});

if (app && typeof app.on === 'function') {
  app.on('child-process-gone', (_event, details) => {
    logCrashDiagnostic('child-process-gone', details);
    console.error('[CRASH] Child Process Gone:', details);
  });
}

function send(channel, payload) {
  if (windowManager) {
    windowManager.broadcast(channel, payload);
  } else {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    if (petWin && !petWin.isDestroyed()) petWin.webContents.send(channel, payload);
  }
}

function trusted(event) {
  const url = event.senderFrame?.url || (event.sender && typeof event.sender.getURL === 'function' ? event.sender.getURL() : '') || '';
  return !url || url.startsWith('file://') || (DEV_URL !== '' && url.startsWith(DEV_URL));
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('Untrusted sender');
    return fn(...args);
  });
}

function listen(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (trusted(event)) fn(...args);
  });
}

function guard(fn) {
  try {
    return { ok: true, ...fn() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function sanitizeInbox(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((n) => n && typeof n.id === 'string' && typeof n.title === 'string')
    .slice(0, INBOX_LIMIT)
    .map((n) => ({
      id: n.id,
      title: n.title.slice(0, 120),
      body: typeof n.body === 'string' ? n.body.slice(0, 400) : '',
      app: typeof n.app === 'string' ? n.app.slice(0, 40) : 'Notification',
      kind: ['info', 'success', 'warning', 'error'].includes(n.kind) ? n.kind : 'info',
      source: typeof n.source === 'string' ? n.source : 'api',
      ts: Number.isFinite(n.ts) ? n.ts : Date.now(),
      read: n.read === true,
    }));
}

// ---------------------------------------------------------------- inbox + notifications

function addToInbox({ title, body = '', app: appName = 'Notification', kind = 'info', source = 'api' }) {
  const entry = { id: crypto.randomUUID(), title, body, app: appName, kind, source, ts: Date.now(), read: false };
  inbox.unshift(entry);
  if (inbox.length > INBOX_LIMIT) inbox.length = INBOX_LIMIT;
  store.set('inbox', inbox);
  send('inbox:state', inbox);
  return entry;
}

function pushNotification(input) {
  const entry = addToInbox(input);
  send('notification', { ...entry, timeoutMs: input.timeoutMs || 5000 });
  return entry.id;
}

function setInbox(next) {
  inbox = next;
  store.set('inbox', inbox);
  send('inbox:state', inbox);
}

// ---------------------------------------------------------------- window

// ---------------------------------------------------------------- window & 4-edge docking

const PRESET_SNAP_THRESHOLD = 0.09;

function getDisplayForPoint(x, y) {
  if (Number.isFinite(x) && Number.isFinite(y)) {
    return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  }
  return screen.getPrimaryDisplay();
}

function getSavedDock() {
  if (!store) return { edge: 'top', preset: 'center', align: 'center', offset: null, displayId: null };
  const saved = store.get('island_dock', null);
  if (saved && saved.edge) return saved;

  const oldX = store.get('window_x', null);
  const oldPreset = store.get('window_preset', 'center');
  return {
    edge: 'top',
    preset: oldPreset,
    align: oldPreset === 'left' ? 'left' : oldPreset === 'right' ? 'right' : 'center',
    offset: oldX,
    displayId: null,
  };
}

function computeDockPosition(dock) {
  const allDisplays = screen.getAllDisplays();
  const display = (dock.displayId && allDisplays.find((d) => d.id === dock.displayId)) || screen.getPrimaryDisplay();
  const { x: waX, y: waY, width: waW, height: waH } = display.workArea;

  const edge = dock.edge || 'top';
  const preset = dock.preset || 'center';
  let posX = waX + Math.round((waW - WIN_W) / 2);
  let posY = waY;
  let align = dock.align || 'center';

  if (edge === 'free') {
    const rawPillX = Number.isFinite(dock.pillX) ? dock.pillX : (Number.isFinite(dock.x) ? dock.x + WIN_W / 2 : waX + Math.round(waW / 2));
    const rawPillY = Number.isFinite(dock.pillY) ? dock.pillY : (Number.isFinite(dock.y) ? dock.y + WIN_H / 2 : waY + Math.round(waH / 2));
    const pillX = Math.max(waX + 30, Math.min(waX + waW - 30, rawPillX));
    const pillY = Math.max(waY + 18, Math.min(waY + waH - 18, rawPillY));

    return {
      x: Math.round(pillX - WIN_W / 2),
      y: Math.round(pillY - WIN_H / 2),
      pillX: Math.round(pillX),
      pillY: Math.round(pillY),
      edge: 'free',
      preset: 'custom',
      align: 'center',
      vAlign: 'center',
      offset: Math.round(pillX),
      displayId: display.id,
    };
  }

  if (edge === 'top' || edge === 'bottom') {
    posY = edge === 'top' ? waY : waY + waH - WIN_H;
    if (preset === 'left') {
      align = 'left';
      posX = waX;
    } else if (preset === 'right') {
      align = 'right';
      posX = waX + waW - WIN_W;
    } else if (preset === 'center') {
      align = 'center';
      posX = waX + Math.round((waW - WIN_W) / 2);
    } else if (Number.isFinite(dock.offset)) {
      posX = dock.offset;
      if (posX <= waX + 80) {
        align = 'left';
        posX = waX;
      } else if (posX >= waX + waW - WIN_W - 80) {
        align = 'right';
        posX = waX + waW - WIN_W;
      } else {
        align = 'center';
      }
    }
    posX = Math.max(waX, Math.min(waX + waW - WIN_W, posX));
  } else if (edge === 'left' || edge === 'right') {
    posX = edge === 'left' ? waX : waX + waW - WIN_W;
    if (preset === 'top') {
      align = 'top';
      posY = waY;
    } else if (preset === 'bottom') {
      align = 'bottom';
      posY = waY + waH - WIN_H;
    } else if (preset === 'middle') {
      align = 'middle';
      posY = waY + Math.round((waH - WIN_H) / 2);
    } else if (Number.isFinite(dock.offset)) {
      posY = dock.offset;
      if (posY <= waY + 60) {
        align = 'top';
        posY = waY;
      } else if (posY >= waY + waH - WIN_H - 60) {
        align = 'bottom';
        posY = waY + waH - WIN_H;
      } else {
        align = 'middle';
      }
    }
    posY = Math.max(waY, Math.min(waY + waH - WIN_H, posY));
  }

  return {
    x: Math.round(posX),
    y: Math.round(posY),
    edge,
    preset,
    align,
    offset: edge === 'top' || edge === 'bottom' ? Math.round(posX) : Math.round(posY),
    displayId: display.id,
  };
}

function snapWindowToEdges(currX, currY) {
  const centerPoint = { x: currX + WIN_W / 2, y: currY + WIN_H / 2 };
  const display = getDisplayForPoint(centerPoint.x, centerPoint.y);
  const { x: waX, y: waY, width: waW, height: waH } = display.workArea;

  const distTop = Math.abs(currY - waY);
  const distBottom = Math.abs(currY + WIN_H - (waY + waH));
  const distLeft = Math.abs(currX - waX);
  const distRight = Math.abs(currX + WIN_W - (waX + waW));

  const minDist = Math.min(distTop, distBottom, distLeft, distRight);
  const dockMode = store ? store.get('dock_mode', 'smart') : 'smart';
  const snapThreshold = store ? store.get('snap_threshold', 85) : 85;

  // Free floating mode or smart snapping threshold
  if (dockMode === 'free' || (dockMode === 'smart' && minDist > snapThreshold)) {
    const pillX = Math.max(waX + 30, Math.min(waX + waW - 30, currX + WIN_W / 2));
    const pillY = Math.max(waY + 18, Math.min(waY + waH - 18, currY + WIN_H / 2));

    return {
      x: Math.round(pillX - WIN_W / 2),
      y: Math.round(pillY - WIN_H / 2),
      pillX: Math.round(pillX),
      pillY: Math.round(pillY),
      edge: 'free',
      preset: 'custom',
      align: 'center',
      vAlign: 'center',
      offset: Math.round(pillX),
      displayId: display.id,
    };
  }

  let edge = 'top';

  if (minDist === distTop) edge = 'top';
  else if (minDist === distBottom) edge = 'bottom';
  else if (minDist === distLeft) edge = 'left';
  else edge = 'right';

  let snapX = currX;
  let snapY = currY;
  let preset = 'custom';
  let align = 'center';

  if (edge === 'top' || edge === 'bottom') {
    snapY = edge === 'top' ? waY : waY + waH - WIN_H;
    const relX = (currX + WIN_W / 2 - waX) / waW;
    if (Math.abs(relX - 0.5) < 0.12) {
      preset = 'center';
      align = 'center';
      snapX = waX + Math.round((waW - WIN_W) / 2);
    } else if (relX < 0.28) {
      preset = 'left';
      align = 'left';
      snapX = waX;
    } else if (relX > 0.72) {
      preset = 'right';
      align = 'right';
      snapX = waX + waW - WIN_W;
    } else {
      preset = 'custom';
      align = 'center';
      snapX = Math.max(waX, Math.min(waX + waW - WIN_W, currX));
    }
  } else {
    snapX = edge === 'left' ? waX : waX + waW - WIN_W;
    const relY = (currY + WIN_H / 2 - waY) / waH;
    if (Math.abs(relY - 0.5) < 0.14) {
      preset = 'middle';
      align = 'middle';
      snapY = waY + Math.round((waH - WIN_H) / 2);
    } else if (relY < 0.28) {
      preset = 'top';
      align = 'top';
      snapY = waY;
    } else if (relY > 0.72) {
      preset = 'bottom';
      align = 'bottom';
      snapY = waY + waH - WIN_H;
    } else {
      preset = 'custom';
      align = 'middle';
      snapY = Math.max(waY, Math.min(waY + waH - WIN_H, currY));
    }
  }

  return {
    x: Math.round(snapX),
    y: Math.round(snapY),
    edge,
    preset,
    align,
    offset: edge === 'top' || edge === 'bottom' ? Math.round(snapX) : Math.round(snapY),
    displayId: display.id,
  };
}

function findMediaSource(sources) {
  const currentApp = (mediaState?.app || '').toLowerCase();
  const currentTitle = (mediaState?.title || '').toLowerCase();

  // 1. Direct match with current title
  if (currentTitle && currentTitle.length > 3) {
    const snippet = currentTitle.slice(0, 15).trim();
    const byTitle = sources.find((s) => s.name.toLowerCase().includes(snippet));
    if (byTitle) return byTitle;
  }

  // 2. Direct match with app name
  if (currentApp) {
    const byApp = sources.find((s) => {
      const n = s.name.toLowerCase();
      return n.includes(currentApp) || (currentApp.includes('chrome') && n.includes('chrome')) || (currentApp.includes('edge') && n.includes('edge'));
    });
    if (byApp) return byApp;
  }

  // 3. Known browser / media player window
  const byBrowser = sources.find((s) => {
    const n = s.name.toLowerCase();
    return n.includes('youtube') || n.includes('netflix') || n.includes('chrome') ||
      n.includes('edge') || n.includes('vlc') || n.includes('brave') || n.includes('firefox');
  });
  if (byBrowser) return byBrowser;

  // 4. Any top-level window except Island itself
  const fallbackWindow = sources.find((s) => {
    const n = s.name.toLowerCase();
    return !n.includes('island') && !n.includes('electron') && s.id.startsWith('window:');
  });
  if (fallbackWindow) return fallbackWindow;

  // 5. Fallback to primary screen (guarantees live stream on Windows 11 when cross-thread window enum is restricted)
  const screenFallback = sources.find((s) => s.id.startsWith('screen:'));
  return screenFallback || sources[0] || null;
}

const ytCache = new Map();

function resolveYouTubeId(query) {
  if (!query) return Promise.resolve(null);
  const clean = String(query).replace(/[()[\]{}\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
  if (ytCache.has(clean)) return Promise.resolve(ytCache.get(clean));

  return new Promise((resolve) => {
    const req = https.get(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'SOCS=CAI',
        },
      },
      (res) => {
        let data = '';
        let settled = false;
        const tryExtract = () => {
          const m =
            data.match(/"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/) ||
            data.match(/\/watch\?v=([a-zA-Z0-9_-]{11})/);
          if (m && !settled) {
            settled = true;
            req.destroy();
            ytCache.set(clean, m[1]);
            resolve(m[1]);
            return true;
          }
          return false;
        };
        res.on('data', (chunk) => {
          data += chunk;
          tryExtract();
        });
        res.on('end', () => {
          if (!settled && !tryExtract()) {
            settled = true;
            resolve(null);
          }
        });
      },
    );
    req.on('error', () => resolve(null));
    req.setTimeout(3500, () => {
      req.destroy();
      resolve(null);
    });
  });
}

function getNotchPlacement() {
  const displayId = store ? store.get('notch_display_id', null) : null;
  const allDisplays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  return computeNotchPosition({
    display: primary,
    allDisplays,
    displayId,
    windowWidth: WIN_W,
    windowHeight: WIN_H,
  });
}

function placeWindow() {
  if (!win || win.isDestroyed()) return;
  const target = getNotchPlacement();
  win.setBounds({ x: target.x, y: target.y, width: target.width, height: target.height });
  send('window:dock-changed', target);
}

function createWindow() {
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    icon: APP_ICON_PATH,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  placeWindow();

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url && (url.startsWith('https:') || url.startsWith('http:'))) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== DEV_URL && !targetUrl.startsWith('file://')) {
      event.preventDefault();
    }
  });

  // Click-outside dismissal: when the expanded island window loses OS focus, notify the renderer
  win.on('blur', () => {
    logWindowLifecycle('window:blur:electron');
    send('window:blur');
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    logCrashDiagnostic('render-process-gone:main', details);
    console.error('[CRASH] Main window renderer process gone:', details);
  });

  win.on('closed', () => {
    logCrashDiagnostic('window:closed:main');
    win = null;
  });

  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  win.once('ready-to-show', () => {
    if (visible) win.showInactive();
  });

  if (windowManager) windowManager.setIslandWindow(win);
  return win;
}

function getDisplayBounds() {
  const display = screen.getPrimaryDisplay();
  return display ? (display.workArea || display.bounds) : { x: 0, y: 0, width: 1920, height: 1080 };
}

function placePetWindow() {
  if (!petWin || petWin.isDestroyed()) return;
  const { x: dispX, y: dispY, width: dispW, height: dispH } = getDisplayBounds();
  const saved = store ? store.get('pet_pos', null) : null;
  const initialX = saved && Number.isFinite(saved.x) ? saved.x : Math.round(dispX + dispW - PET_WIN_W - 60);
  const initialY = saved && Number.isFinite(saved.y) ? saved.y : Math.round(dispY + dispH - PET_WIN_H - 60);
  petWin.setBounds({ x: initialX, y: initialY, width: PET_WIN_W, height: PET_WIN_H });
}

function createPetWindow() {
  petWin = new BrowserWindow({
    width: PET_WIN_W,
    height: PET_WIN_H,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  petWin.setAlwaysOnTop(true, 'screen-saver');
  petWin.setIgnoreMouseEvents(true, { forward: true });
  placePetWindow();

  petWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url && (url.startsWith('https:') || url.startsWith('http:'))) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  petWin.webContents.on('will-navigate', (event) => event.preventDefault());

  const targetUrl = DEV_URL ? `${DEV_URL}#pet` : `file://${path.join(__dirname, '..', 'dist', 'index.html')}#pet`;
  petWin.loadURL(targetUrl);

  petWin.webContents.on('render-process-gone', (_event, details) => {
    logCrashDiagnostic('render-process-gone:pet', details);
    console.error('[CRASH] Pet window renderer process gone:', details);
  });

  petWin.on('closed', () => {
    logCrashDiagnostic('window:closed:pet');
    petWin = null;
  });

  petWin.once('ready-to-show', () => {
    const petVisible = store ? store.get('island_pet_visible', false) : false;
    if (visible && petVisible === true) petWin.showInactive();
  });

  if (windowManager) windowManager.setPetWindow(petWin);
  return petWin;
}

function restoreAndShowWindow() {
  if (!win || win.isDestroyed()) return;
  visible = true;
  if (win.isMinimized()) {
    win.restore();
  }
  if (!win.isVisible()) {
    win.show();
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  placeWindow();
  buildTrayMenu();
}

function toggleVisible() {
  visible = !visible;
  logWindowLifecycle('toggleVisible:invoked', { newVisible: visible });
  if (visible) {
    restoreAndShowWindow();
    send('hub:open');
  } else if (win && !win.isDestroyed()) {
    win.hide();
  }
  if (petWin && !petWin.isDestroyed()) {
    const petVisible = store ? store.get('island_pet_visible', false) : false;
    if (visible && petVisible === true) petWin.showInactive();
    else petWin.hide();
  }
  buildTrayMenu();
}

function openHub(preferredTab) {
  logWindowLifecycle('openHub:invoked', { preferredTab: typeof preferredTab === 'string' ? preferredTab : null });
  restoreAndShowWindow();
  if (typeof preferredTab === 'string') {
    send('hub:open', preferredTab);
  } else {
    send('hub:open');
  }
}

function toggleVoice() {
  logWindowLifecycle('toggleVoice:invoked');
  restoreAndShowWindow();
  send('voice:toggle');
}

// ---------------------------------------------------------------- tray

function setNotchVisibilityMode(mode) {
  const normalized = normalizeVisibilityMode(mode);
  if (store) store.set('notch_visibility_mode', normalized);
  send('notch:visibility-changed', { mode: normalized });
  buildTrayMenu();
  return normalized;
}

function buildTrayMenu() {
  if (!tray) return;
  const visMode = normalizeVisibilityMode(store ? store.get('notch_visibility_mode', 'always') : 'always');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open AI Workspace  (${WORKSPACE_SHORTCUT_LABEL})`, click: () => windowManager?.openWorkspace() },
      { label: `Floating AI Companion  (${COMPANION_SHORTCUT_LABEL})`, click: () => windowManager?.openCompanion({ wake: true }) },
      { label: `Open Settings  (${SETTINGS_SHORTCUT_LABEL})`, click: () => windowManager?.openSettings() },
      { type: 'separator' },
      { label: visible ? 'Hide Island' : 'Show Island', click: toggleVisible },
      {
        label: 'Notch Visibility',
        submenu: [
          {
            label: 'Always Visible',
            type: 'radio',
            checked: visMode === 'always',
            click: () => setNotchVisibilityMode('always'),
          },
          {
            label: 'Smart Hide',
            type: 'radio',
            checked: visMode === 'smart_hide',
            click: () => setNotchVisibilityMode('smart_hide'),
          },
          {
            label: 'Peek at Top Edge',
            type: 'radio',
            checked: visMode === 'peek',
            click: () => setNotchVisibilityMode('peek'),
          },
        ],
      },
      { label: `Open hub  (${HUB_SHORTCUT_LABEL})`, click: openHub },
      { label: `Talk to Island  (${VOICE_SHORTCUT_LABEL})`, click: toggleVoice },
      { type: 'separator' },
      {
        label: 'Launch at startup',
        type: 'checkbox',
        enabled: app.isPackaged, // in dev this would register electron.exe itself
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
      },
      {
        label: 'Send test notification',
        click: () => pushNotification({ title: 'Hello from Island', body: 'Notifications from your tools show up here.', app: 'Island' }),
      },
      { type: 'separator' },
      { label: 'Quit Island', click: () => app.quit() },
    ]),
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('Island');
  tray.on('click', openHub);
  buildTrayMenu();
}

// ---------------------------------------------------------------- services

function wireScheduler() {
  scheduler = new Scheduler({ items: store.get('schedule', []) });

  scheduler.on('change', (items) => {
    store.set('schedule', scheduler.serialize());
    send('scheduler:state', items);
  });

  scheduler.on('fire', (item) => {
    const isAlarm = item.kind === 'alarm';
    addToInbox({
      app: 'Clock',
      source: 'clock',
      title: isAlarm ? item.label || 'Alarm' : `${item.label || 'Timer'} finished`,
      body: isAlarm ? `Alarm for ${item.time}` : '',
    });
    send('ring', { kind: item.kind, item });
  });

  scheduler.on('missed', (item) => {
    const isAlarm = item.kind === 'alarm';
    pushNotification({
      app: 'Clock',
      source: 'clock',
      kind: 'warning',
      title: isAlarm ? `Missed alarm ${item.time}` : `Missed timer`,
      body: item.label || '',
      timeoutMs: 8000,
    });
  });
}

function wireMedia() {
  const scriptSource = fs.readFileSync(path.join(__dirname, 'ps', 'smtc.ps1'), 'utf8');
  const initialSourceMode = store ? store.get('media_source_mode', 'smart') : 'smart';
  media = new MediaWatcher({
    workDir: path.join(app.getPath('userData'), 'scripts'),
    scriptSource,
    sourceMode: initialSourceMode,
  });
  media.on('state', async (state) => {
    mediaState = state;
    if (state.active && state.title) {
      // Check for direct watch?v= in title or thumbnail
      const directMatch = state.title.match(/watch\?v=([a-zA-Z0-9_-]{11})/) || (state.art && state.art.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//));
      if (directMatch) {
        state.youtubeId = directMatch[1];
      }

      // Correlate with connected YouTube Music companion if active
      if (!state.youtubeId && companionBridge && companionBridge.isConnected()) {
        const compStatus = companionBridge.getStatus();
        if (compStatus.isYtMusicActive && compStatus.currentTrack?.videoId) {
          const normSmtc = state.title.toLowerCase().trim();
          const normComp = (compStatus.currentTrack.title || '').toLowerCase().trim();
          if (normSmtc && normComp && (normSmtc.includes(normComp) || normComp.includes(normSmtc))) {
            state.youtubeId = compStatus.currentTrack.videoId;
            state.provider = 'youtube';
            state.playableUrl = `https://music.youtube.com/watch?v=${compStatus.currentTrack.videoId}`;
          }
        }
      }
    }
    send('media', state);
  });
  media.start();
}

function wireNotifyServer() {
  companionBridge = new CompanionBridge();
  companionBridge.on('connection-change', (data) => {
    if (media && !data?.connected) {
      media.setCompanionContext({ active: false, trackTitle: '' });
    }
    send('companion:status-changed', data);
  });
  companionBridge.on('state-update', (data) => {
    if (media && data?.track) {
      media.setCompanionContext({
        active: data.event === 'playing' || data.event === 'paused',
        trackTitle: data.track.title || '',
      });
    }
    if (data.track && data.track.videoId) {
      if (!mediaState) {
        mediaState = { active: true, title: '', artist: '' };
      }
      mediaState.active = true;
      if (data.event === 'playing') mediaState.status = 'playing';
      else if (data.event === 'paused') mediaState.status = 'paused';
      if (data.track.title) mediaState.title = data.track.title;
      if (data.track.artist) mediaState.artist = data.track.artist;
      mediaState.youtubeId = data.track.videoId;
      mediaState.provider = 'youtube';
      mediaState.playableUrl = `https://music.youtube.com/watch?v=${data.track.videoId}`;
      send('media', mediaState);
    }
    send('companion:playback-state', data);
  });

  companionBridge.on('ping', (status) => {
    if (status.isYtMusicActive && status.currentTrack?.videoId) {
      if (mediaState && mediaState.active) {
        const normSmtc = (mediaState.title || '').toLowerCase().trim();
        const normComp = (status.currentTrack.title || '').toLowerCase().trim();
        if (normSmtc && normComp && (normSmtc.includes(normComp) || normComp.includes(normSmtc))) {
          if (!mediaState.youtubeId) {
            mediaState.youtubeId = status.currentTrack.videoId;
            mediaState.provider = 'youtube';
            mediaState.playableUrl = `https://music.youtube.com/watch?v=${status.currentTrack.videoId}`;
            send('media', mediaState);
          }
        }
      }
    }
  });

  notifyServer = createNotifyServer({
    companionBridge,
    onNotify: (n) => pushNotification({ ...n, source: 'api' }),
    onVideoState: (state) => {
      if (mediaState) {
        if (state.videoId) mediaState.youtubeId = state.videoId;
        if (state.color) mediaState.ambientColor = state.color;
      }
      send('video:ambient-update', state);
    },
  });
  notifyServer
    .listen()
    .then((port) => {
      notifyPort = port;
    })
    .catch((err) => console.warn(`[notify] could not listen on port ${DEFAULT_PORT}: ${err.message}`));
}

function wireIpc() {
  handle('state:get', () => ({
    schedule: scheduler.list(),
    inbox,
    media: mediaState,
    platform: process.platform,
    port: notifyPort,
    hotkey: HUB_SHORTCUT_LABEL,
    systemAccent: getSystemAccentColor(),
    companion: companionBridge ? companionBridge.getStatus() : { connected: false },
  }));

  handle('companion:get-status', () => (companionBridge ? companionBridge.getStatus() : { connected: false }));
  handle('companion:get-diagnostics', () => (companionBridge ? companionBridge.getDiagnostics() : { connectionState: 'bridge_unavailable' }));
  handle('companion:dispatch', (cmd) => {
    if (!companionBridge) return Promise.reject(new Error('Companion bridge unavailable'));
    return companionBridge.dispatchCommand(cmd).catch((err) => {
      console.warn('[main] companion:dispatch error handled:', err.message);
      return { ok: false, status: 'failed', error: err.message, commandId: err.commandId };
    });
  });

  handle('scheduler:add-alarm', (input) => guard(() => ({ item: scheduler.addAlarm(input) })));
  handle('scheduler:add-timer', (input) => guard(() => ({ item: scheduler.addTimer(input) })));
  handle('scheduler:snooze', (input) => guard(() => ({ item: scheduler.snooze(input) })));
  handle('scheduler:remove', (id) => guard(() => ({ removed: scheduler.remove(String(id)) })));
  handle('scheduler:set-enabled', (id, enabled) => guard(() => ({ updated: scheduler.setEnabled(String(id), enabled) })));
  handle('weather:get-telemetry', (params) => weatherService.fetchWeatherTelemetry(params));

  ipcMain.on('win:ignore-mouse', (event, ignore) => {
    if (!trusted(event)) return;
    const targetWin = BrowserWindow.fromWebContents(event.sender);
    if (!targetWin || targetWin.isDestroyed()) return;
    if (ignore) targetWin.setIgnoreMouseEvents(true, { forward: true });
    else targetWin.setIgnoreMouseEvents(false);
  });

  // Window lifecycle telemetry from renderer
  listen('window:log-lifecycle', (payload) => {
    if (payload && payload.event) {
      logWindowLifecycle(payload.event, payload);
    }
  });

  handle('diagnostics:get-crash-logs', () => {
    try {
      const logDir = (app && typeof app.getPath === 'function')
        ? app.getPath('userData')
        : path.join(__dirname, '..');
      const logPath = path.join(logDir, 'crash-diagnostics.jsonl');
      if (!fs.existsSync(logPath)) return [];
      const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean);
      return lines.slice(-50).map((l) => {
        try { return JSON.parse(l); } catch { return { raw: l }; }
      });
    } catch {
      return [];
    }
  });

  handle('diagnostics:get-system-status', () => {
    try {
      const mem = process.memoryUsage ? process.memoryUsage() : {};
      const cpu = process.cpuUsage ? process.cpuUsage() : {};
      return {
        ok: true,
        timestamp: Date.now(),
        uptimeSeconds: Math.round(process.uptime ? process.uptime() : 0),
        memory: {
          rssMb: Math.round((mem.rss || 0) / (1024 * 1024)),
          heapUsedMb: Math.round((mem.heapUsed || 0) / (1024 * 1024)),
          heapTotalMb: Math.round((mem.heapTotal || 0) / (1024 * 1024)),
          externalMb: Math.round((mem.external || 0) / (1024 * 1024)),
        },
        cpu,
        arch: process.arch,
        platform: process.platform,
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // The window is focusable while active
  listen('win:focusable', (focusable) => {
    if (!win || win.isDestroyed()) return;
    if (focusable) {
      win.focus();
    }
  });

  listen('media:control', (action) => media && media.control(String(action)));
  listen('media:seek', (pos) => media && media.seek(Number(pos) || 0));

  handle('media:get-volume', async () => {
    if (!appVolumeController) return { ok: false, supported: false };
    const hint = mediaState?.app || mediaState?.provider || '';
    return appVolumeController.getVolume(hint, companionBridge);
  });

  handle('media:set-volume', async (level) => {
    if (!appVolumeController) return { ok: false, supported: false };
    const hint = mediaState?.app || mediaState?.provider || '';
    const res = await appVolumeController.setVolume(hint, level, companionBridge);
    if (res?.supported && Number.isFinite(res.volume)) {
      send('media:volume-changed', { volume: res.volume, muted: Boolean(res.muted), app: res.app || hint });
    }
    return res;
  });

  handle('media:set-mute', async (muted) => {
    if (!appVolumeController) return { ok: false, supported: false };
    const hint = mediaState?.app || mediaState?.provider || '';
    const res = await appVolumeController.setMute(hint, Boolean(muted), companionBridge);
    if (res?.supported) {
      send('media:volume-changed', { volume: res.volume, muted: Boolean(res.muted), app: res.app || hint });
    }
    return res;
  });

  handle('win:get-cursor-context', () => {
    if (!win || win.isDestroyed()) return null;
    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    const disp = screen.getDisplayNearestPoint(cursor);
    return {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX: bounds.x,
      winY: bounds.y,
      winW: bounds.width,
      winH: bounds.height,
      scaleFactor: disp?.scaleFactor || 1,
    };
  });
  listen('media:open-url', (rawUrl) => {
    if (typeof rawUrl !== 'string') return;
    const cleanUrl = rawUrl.trim();
    if (
      cleanUrl.startsWith('https://') ||
      cleanUrl.startsWith('http://') ||
      cleanUrl.startsWith('spotify:') ||
      cleanUrl.startsWith('itms:')
    ) {
      shell.openExternal(cleanUrl).catch((err) => console.warn('[media:open-url error]', err.message));
    }
  });

  listen('inbox:clear', () => setInbox([]));
  listen('inbox:remove', (id) => setInbox(inbox.filter((n) => n.id !== id)));
  listen('inbox:mark-read', () => {
    if (inbox.some((n) => !n.read)) setInbox(inbox.map((n) => ({ ...n, read: true })));
  });

  // Dynamic Island 4-edge dragging, magnetic docking & positioning
  let isDraggingWindow = false;
  let dragStartCursor = { x: 0, y: 0 };
  let dragStartWinPos = [0, 0];

  listen('window:drag-start', () => {
    if (!win || win.isDestroyed()) return;
    dragStartCursor = screen.getCursorScreenPoint();
    dragStartWinPos = win.getPosition();
    isDraggingWindow = true;
  });

  listen('window:drag-move', () => {
    if (!win || win.isDestroyed() || !isDraggingWindow) return;
    const currentCursor = screen.getCursorScreenPoint();
    const dx = currentCursor.x - dragStartCursor.x;
    const dy = currentCursor.y - dragStartCursor.y;

    const targetX = Math.round(dragStartWinPos[0] + dx);
    const targetY = Math.round(dragStartWinPos[1] + dy);

    const display = getDisplayForPoint(currentCursor.x, currentCursor.y);
    const { x: waX, y: waY, width: waW, height: waH } = display.workArea;

    // Unrestricted desktop floating from top edge to taskbar!
    const pillX = targetX + WIN_W / 2;
    const pillY = targetY + WIN_H / 2;
    const clampedPillX = Math.max(waX + 30, Math.min(waX + waW - 30, pillX));
    const clampedPillY = Math.max(waY + 18, Math.min(waY + waH - 18, pillY));

    win.setPosition(Math.round(clampedPillX - WIN_W / 2), Math.round(clampedPillY - WIN_H / 2));
  });

  listen('window:move-by', ({ dx, dy }) => {
    if (!win || win.isDestroyed()) return;
    const [currX, currY] = win.getPosition();
    const nx = Math.round(currX + (Number(dx) || 0));
    const ny = Math.round(currY + (Number(dy) || 0));
    const display = getDisplayForPoint(nx + WIN_W / 2, ny + WIN_H / 2);
    const { x: waX, y: waY, width: waW, height: waH } = display.workArea;
    const clampedX = Math.max(waX, Math.min(waX + waW - WIN_W, nx));
    const clampedY = Math.max(waY, Math.min(waY + waH - WIN_H, ny));
    win.setPosition(clampedX, clampedY);
  });

  listen('window:drag-end', () => {
    if (!win || win.isDestroyed()) return;
    isDraggingWindow = false;
    const [currX, currY] = win.getPosition();
    const snapped = snapWindowToEdges(currX, currY);
    win.setPosition(snapped.x, snapped.y);
    if (store) {
      store.set('island_dock', snapped);
      store.set('window_edge', snapped.edge);
      store.set('window_preset', snapped.preset);
      store.set('window_x', snapped.x);
    }
    send('window:dock-changed', snapped);
  });

  listen('window:set-preset', (payload) => {
    if (!win || win.isDestroyed()) return;
    const current = getSavedDock();
    const preset = typeof payload === 'string' ? payload : (payload && payload.preset) || 'center';
    const edge = (payload && payload.edge) || current.edge || 'top';
    const next = computeDockPosition({ ...current, preset, edge });
    win.setPosition(next.x, next.y);
    if (store) {
      store.set('island_dock', next);
      store.set('window_edge', next.edge);
      store.set('window_preset', next.preset);
      store.set('window_x', next.x);
    }
    send('window:dock-changed', next);
  });

  listen('window:reset-pos', () => {
    if (!win || win.isDestroyed()) return;
    const resetDock = { edge: 'top', preset: 'center', offset: null, displayId: null };
    const next = computeDockPosition(resetDock);
    win.setPosition(next.x, next.y);
    if (store) {
      store.set('island_dock', next);
      store.set('window_edge', 'top');
      store.set('window_preset', 'center');
      store.set('window_x', next.x);
    }
    send('window:dock-changed', next);
  });

  handle('window:get-pos', () => {
    if (!win || win.isDestroyed()) return { x: 0, preset: 'center' };
    const [x] = win.getPosition();
    const saved = getSavedDock();
    return {
      x,
      preset: saved.preset || 'center',
      edge: saved.edge || 'top',
    };
  });

  handle('window:get-dock', () => {
    return getNotchPlacement();
  });

  // Notch Visibility Modes & Display Selection (Phase 1B)
  handle('notch:get-visibility-mode', () => {
    return normalizeVisibilityMode(store ? store.get('notch_visibility_mode', 'always') : 'always');
  });

  handle('notch:set-visibility-mode', (mode) => {
    return setNotchVisibilityMode(mode);
  });

  handle('notch:get-displays', () => {
    const primary = screen.getPrimaryDisplay();
    const selectedId = store ? store.get('notch_display_id', null) : null;
    return {
      selectedDisplayId: selectedId,
      primaryDisplayId: primary?.id ?? null,
      displays: screen.getAllDisplays().map((d, idx) => ({
        id: d.id,
        label: d.label || `Display ${idx + 1}`,
        isPrimary: d.id === primary?.id,
        bounds: d.bounds,
        workArea: d.workArea,
        scaleFactor: d.scaleFactor,
      })),
    };
  });

  handle('notch:set-display', (displayId) => {
    const parsedId = displayId === null || displayId === '' ? null : Number(displayId);
    const val = Number.isFinite(parsedId) ? parsedId : null;
    if (store) store.set('notch_display_id', val);
    placeWindow();
    return getNotchPlacement();
  });

  // Focus management for manual expansion (enabling click-outside blur dismissal)
  listen('island:expand', (expanded) => {
    logWindowLifecycle('island:expand', { expanded });
    if (!win || win.isDestroyed()) return;
    if (expanded) {
      win.focus();
    }
  });

  // Fullscreen autohide settings
  handle('settings:get-autohide', () => (store ? store.get('autohide_fullscreen') !== false : true));
  handle('settings:set-autohide', (enabled) => {
    const next = Boolean(enabled);
    if (store) store.set('autohide_fullscreen', next);
    if (fullscreenWatcher && fullscreenWatcher.isFullscreen && win && !win.isDestroyed()) {
      if (next) win.hide();
      else if (visible) win.showInactive();
    }
    return true;
  });
  handle('settings:get-autohide-pet', () => (store ? store.get('autohide_pet_fullscreen') !== false : true));
  handle('settings:set-autohide-pet', (enabled) => {
    const next = Boolean(enabled);
    if (store) store.set('autohide_pet_fullscreen', next);
    if (fullscreenWatcher && fullscreenWatcher.isFullscreen && petWin && !petWin.isDestroyed()) {
      const petVisible = store ? store.get('island_pet_visible', false) : false;
      if (next) petWin.hide();
      else if (visible && petVisible) petWin.showInactive();
    }
    return true;
  });

  // Docking mode (smart, free, always)
  handle('settings:get-dock-mode', () => (store ? store.get('dock_mode', 'smart') : 'smart'));
  handle('settings:set-dock-mode', (mode) => {
    if (store) store.set('dock_mode', mode);
    return true;
  });
  handle('settings:get-snap-threshold', () => (store ? store.get('snap_threshold', 85) : 85));
  handle('settings:set-snap-threshold', (dist) => {
    if (store) store.set('snap_threshold', Number(dist) || 85);
    return true;
  });

  // Aura Studio visualizer & atmosphere settings
  handle('aura:get-settings', () => {
    if (!store) {
      return {
        mode: 'dynamic',
        blur: 25,
        reactive: true,
      };
    }
    return {
      mode: store.get('aura_mode', 'dynamic'),
      blur: store.get('aura_blur', 25),
      reactive: store.get('aura_reactive', true),
    };
  });
  listen('aura:set-settings', (settings) => {
    if (!settings || typeof settings !== 'object') return;
    if (store) {
      if (settings.mode !== undefined) store.set('aura_mode', settings.mode);
      if (settings.blur !== undefined) store.set('aura_blur', settings.blur);
      if (settings.reactive !== undefined) store.set('aura_reactive', Boolean(settings.reactive));
    }
    send('aura:settings-changed', settings);
  });

  // Fullscreen Cinema Music Mode
  listen('cinema:open', () => windowManager && windowManager.openCinema());
  listen('cinema:close', () => windowManager && windowManager.closeCinema());

  // Media source filtering mode ('smart' | 'music_only' | 'all')
  handle('media:get-source-mode', () => (store ? store.get('media_source_mode', 'smart') : 'smart'));
  handle('media:set-source-mode', (mode) => {
    const normalized = ['smart', 'music_only', 'all'].includes(String(mode)) ? String(mode) : 'smart';
    if (store) store.set('media_source_mode', normalized);
    if (media) media.setSourceMode(normalized);
    send('media:source-mode-changed', { mode: normalized });
    return normalized;
  });

  // Clipboard & Drop Shelf (Phase 2)
  handle('shelf:list', () => (clipboardShelf ? clipboardShelf.list() : []));
  handle('shelf:add-file', (filePath) => (clipboardShelf ? clipboardShelf.addFile(filePath, 'drop') : null));
  handle('shelf:add-text', (text) => (clipboardShelf ? clipboardShelf.addText(text, 'manual') : null));
  handle('shelf:copy', (id) => (clipboardShelf ? clipboardShelf.copyItem(id) : false));
  handle('shelf:open', (id) => (clipboardShelf ? clipboardShelf.openItem(id) : false));
  handle('shelf:reveal', (id) => (clipboardShelf ? clipboardShelf.revealItem(id) : false));
  handle('shelf:remove', (id) => (clipboardShelf ? clipboardShelf.removeItem(id) : false));
  handle('shelf:clear', (category) => (clipboardShelf ? clipboardShelf.clear(category) : false));
  handle('shelf:pick-files', () => (clipboardShelf ? clipboardShelf.pickFiles(win) : []));
  handle('shelf:paste', () => (clipboardShelf ? clipboardShelf.pasteFromClipboard() : null));
  handle('shelf:read-clipboard', () => (clipboard ? String(clipboard.readText() || '') : ''));
  handle('clipboard:write-text', (text) => {
    if (!clipboard || typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });

  handle('url:fetch-text', async (rawUrl) => {
    try {
      const url = String(rawUrl || '').trim();
      if (!/^https?:\/\//i.test(url)) return { ok: false, text: '' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, text: '' };
      const html = await res.text();
      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (stripped.length < 120) return { ok: false, text: '' };
      return { ok: true, text: stripped.slice(0, 3500) };
    } catch {
      return { ok: false, text: '' };
    }
  });

  // Offline Image / Audio / Video Converter & Non-Destructive Originals Vault
  handle('convert:inspect', (filePath) => ({
    kind: detectMediaType(filePath),
    targets: getSupportedTargets(filePath),
    hasRevert: originalsVault ? originalsVault.hasOriginal(filePath) : false,
  }));
    handle('convert:run', async (params) => {
      const res = await convertFile({
        ...params,
        modelCacheDir: path.join(app.getPath('userData'), 'models'),
        originalsVault,
        onProgress: (progress) => send('convert:progress', { inputPath: params?.inputPath, progress }),
      });
      if (res?.ok && res.outputPath && clipboardShelf) {
        clipboardShelf.addFile(res.outputPath, res.overwritten ? 'edited' : 'converted');
      }
      return {
        ...res,
        hasRevert: originalsVault ? originalsVault.hasOriginal(res.outputPath) : false,
      };
    });
    handle('convert:bg-preview', (filePath) => removeBackgroundPreview(
      filePath,
      path.join(app.getPath('userData'), 'models')
    ));
    handle('convert:revert', (filePath) => {
      if (!originalsVault) throw new Error('Revert unavailable');
      const res = originalsVault.revert(filePath);
      if (res?.ok && clipboardShelf) {
        clipboardShelf.addFile(res.filePath, 'reverted');
      }
      return res;
    });

    // Local 127.0.0.1 Range HTTP media stream server (reliable <video> playback & canvas sampling)
    let localMediaServer = null;
    let localMediaBaseUrl = null;
    const localMediaToken = crypto.randomBytes(16).toString('hex');
    const LOCAL_MEDIA_MIMES = {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime',
      '.mkv': 'video/x-matroska',
      '.avi': 'video/x-msvideo',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
      '.flac': 'audio/flac',
      '.ogg': 'audio/ogg',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.avif': 'image/avif',
    };
    const ensureLocalMediaServer = () => {
      if (localMediaBaseUrl) return Promise.resolve(localMediaBaseUrl);
      return new Promise((resolve) => {
        localMediaServer = http.createServer((req, res) => {
          try {
            const urlObj = new URL(req.url, 'http://127.0.0.1');
            if (urlObj.pathname !== '/media' || urlObj.searchParams.get('token') !== localMediaToken) {
              res.writeHead(403);
              res.end('Forbidden');
              return;
            }
            const filePath = urlObj.searchParams.get('path');
            if (!filePath || !fs.existsSync(filePath)) {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            const stat = fs.statSync(filePath);
            if (!stat.isFile()) {
              res.writeHead(403);
              res.end('Forbidden');
              return;
            }
            const ext = path.extname(filePath).toLowerCase();
            const mime = LOCAL_MEDIA_MIMES[ext] || 'application/octet-stream';
            const total = stat.size;
            const commonHeaders = {
              'Content-Type': mime,
              'Accept-Ranges': 'bytes',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store',
            };
            const rangeHeader = req.headers.range;
            if (rangeHeader) {
              const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
              const start = match && match[1] ? Number(match[1]) : 0;
              const end = match && match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
              if (start >= total || start > end) {
                res.writeHead(416, { ...commonHeaders, 'Content-Range': `bytes */${total}` });
                res.end();
                return;
              }
              res.writeHead(206, {
                ...commonHeaders,
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Content-Length': String(end - start + 1),
              });
              fs.createReadStream(filePath, { start, end }).pipe(res);
              return;
            }
            res.writeHead(200, { ...commonHeaders, 'Content-Length': String(total) });
            fs.createReadStream(filePath).pipe(res);
          } catch {
            res.writeHead(400);
            res.end('Bad request');
          }
        });
        localMediaServer.listen(0, '127.0.0.1', () => {
          const addr = localMediaServer.address();
          localMediaBaseUrl = `http://127.0.0.1:${addr.port}/media?token=${localMediaToken}`;
          resolve(localMediaBaseUrl);
        });
      });
    };
    handle('media:get-base-url', () => ensureLocalMediaServer());

    // Real Windows System Controls (Wi-Fi, Bluetooth, Brightness, Master Volume)
    const systemControls = new SystemControlsService();
    systemControls.getStatus().catch(() => {});
    osdMonitor.start((payload) => send('island:osd-update', payload));
    handle('sys:get-status', () => systemControls.getStatus());
    handle('sys:set-brightness', (val) => systemControls.setBrightness(val));
    handle('sys:set-volume', async (val) => {
      const res = await systemControls.setVolume(val);
      if (res?.ok) {
        send('media:volume-changed', { volume: res.volume, muted: Boolean(res.muted) });
      }
      return res;
    });
    handle('sys:toggle-mute', async () => {
      const res = await systemControls.toggleMute();
      if (res?.ok) {
        const status = await systemControls.getStatus().catch(() => null);
        if (status?.ok) {
          send('media:volume-changed', { volume: status.volume, muted: Boolean(res.muted) });
        }
      }
      return res;
    });
    handle('sys:toggle-wifi', () => systemControls.toggleWifi());
    handle('sys:toggle-bluetooth', () => systemControls.toggleBluetooth());
    handle('sys:open-quick-settings', () => systemControls.openQuickSettings());

    // Custom Liquid Glass Taskbar + Safe Native Taskbar Hider
    taskbarManager = new TaskbarManager();
    taskbarManager.restoreIfOrphaned();

    handle('taskbar:get-state', () => ({
      barEnabled: Boolean(store ? store.get('custom_bar_enabled', false) : false),
      hideNativeTaskbar: Boolean(store ? store.get('hide_native_taskbar', true) : true),
    }));

    handle('taskbar:set-enabled', (enabled) => {
      const next = Boolean(enabled);
      if (store) store.set('custom_bar_enabled', next);
      const hideNative = Boolean(store ? store.get('hide_native_taskbar', true) : true);
      if (next) {
        windowManager?.openCustomBar({ taskbarManager, hideNativeTaskbar: hideNative });
      } else {
        windowManager?.closeCustomBar({ taskbarManager });
      }
      return { ok: true, barEnabled: next, hideNativeTaskbar: next ? hideNative : false };
    });

    handle('taskbar:set-hide-native', (hide) => {
      const next = Boolean(hide);
      if (store) store.set('hide_native_taskbar', next);
      const barEnabled = Boolean(store ? store.get('custom_bar_enabled', false) : false);
      if (next && barEnabled) {
        windowManager?.openCustomBar({ taskbarManager, hideNativeTaskbar: true });
      } else {
        taskbarManager?.dispose();
      }
      return { ok: true, hideNativeTaskbar: next };
    });

    handle('taskbar:set-cc-open', (open) => {
      windowManager?.toggleControlCenter?.(typeof open === 'boolean' ? open : undefined);
      return { ok: true };
    });

    handle('taskbar:launch-app', (target) => {
      const clean = String(target || '').trim();
      if (!clean) return { ok: false };
      if (clean.startsWith('ms-settings:')) {
        shell.openExternal(clean);
        return { ok: true };
      }
      const { execFile } = require('child_process');
      execFile('cmd.exe', ['/c', 'start', '', clean], { windowsHide: true }, () => {});
      return { ok: true };
    });

    handle('taskbar:get-dock-items', () => {
      if (!taskbarManager) return [];
      return taskbarManager.getDockItems({ app, shell });
    });

    handle('taskbar:focus-or-launch', (item) => {
      if (!item) return { ok: false };
      if (item.hwnd && !item.isFocused && taskbarManager?.focusWindow(item.hwnd)) {
        return { ok: true, action: 'focused' };
      }
      if (item.target) {
        if (item.args) {
          const { spawn } = require('child_process');
          spawn(item.target, [item.args], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } else {
          shell.openPath(item.target).catch(() => {});
        }
        return { ok: true, action: 'launched' };
      }
      return { ok: false };
    });

    // Safe System Cache & Temp Cleanup (allowlisted actions only)
    handle('cleaner:scan', async () => {
      const { execFile } = require('child_process');
      const dirSizeSafe = (dirPath, depth = 0) => {
        let total = 0;
        if (!dirPath || depth > 3 || !fs.existsSync(dirPath)) return 0;
        try {
          const entries = fs.readdirSync(dirPath, { withFileTypes: true });
          for (let i = 0; i < Math.min(entries.length, 2000); i++) {
            const entry = entries[i];
            const full = path.join(dirPath, entry.name);
            try {
              if (entry.isFile()) total += fs.statSync(full).size;
              else if (entry.isDirectory() && depth < 3) total += dirSizeSafe(full, depth + 1);
            } catch {}
          }
        } catch {}
        return total;
      };

      const drives = await new Promise((resolve) => {
        const ps = 'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress';
        execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
          if (err || !stdout) return resolve([]);
          try {
            const parsed = JSON.parse(String(stdout).trim());
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            resolve(
              arr
                .filter((d) => d?.DeviceID && Number(d.Size) > 0)
                .map((d) => ({
                  id: String(d.DeviceID),
                  label: String(d.VolumeName || 'Local Disk'),
                  totalBytes: Number(d.Size) || 0,
                  freeBytes: Number(d.FreeSpace) || 0,
                  usedBytes: Math.max(0, (Number(d.Size) || 0) - (Number(d.FreeSpace) || 0)),
                }))
            );
          } catch {
            resolve([]);
          }
        });
      });

      const userTempDir = process.env.TEMP || os.tmpdir();
      const winTempDir = path.join(process.env.WINDIR || 'C:\\Windows', 'Temp');
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      const npmCacheDir = path.join(localApp, 'npm-cache');
      const chromeCacheDir = path.join(localApp, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data');
      const edgeCacheDir = path.join(localApp, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data');
      const braveCacheDir = path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data');
      const dxCacheDir = path.join(localApp, 'D3DSCache');
      const nvDxDir = path.join(localApp, 'NVIDIA', 'DXCache');
      const thumbDir = path.join(localApp, 'Microsoft', 'Windows', 'Explorer');

      const thumbBytes = (() => {
        let total = 0;
        if (!fs.existsSync(thumbDir)) return 0;
        try {
          for (const f of fs.readdirSync(thumbDir)) {
            if (f.startsWith('thumbcache_')) {
              try { total += fs.statSync(path.join(thumbDir, f)).size; } catch {}
            }
          }
        } catch {}
        return total;
      })();

      // Scan top large files (> 50 MB) in Downloads, Desktop, Videos
      const largeFiles = [];
      const minLargeBytes = 50 * 1024 * 1024;
      for (const folder of ['Downloads', 'Desktop', 'Videos']) {
        const dir = path.join(os.homedir(), folder);
        if (!fs.existsSync(dir)) continue;
        try {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true }).slice(0, 250)) {
            if (!entry.isFile()) continue;
            const full = path.join(dir, entry.name);
            try {
              const st = fs.statSync(full);
              if (st.size >= minLargeBytes) {
                largeFiles.push({ name: entry.name, folder, path: full, sizeBytes: st.size });
              }
            } catch {}
          }
        } catch {}
      }
      largeFiles.sort((a, b) => b.sizeBytes - a.sizeBytes);

      const totalRam = os.totalmem();
      const freeRam = os.freemem();

      return {
        ok: true,
        drives,
        ram: {
          totalBytes: totalRam,
          freeBytes: freeRam,
          usedBytes: Math.max(0, totalRam - freeRam),
        },
        caches: {
          user_temp: dirSizeSafe(userTempDir),
          win_temp: dirSizeSafe(winTempDir),
          npm_cache: dirSizeSafe(npmCacheDir),
          chrome_cache: dirSizeSafe(chromeCacheDir),
          edge_cache: dirSizeSafe(edgeCacheDir),
          brave_cache: dirSizeSafe(braveCacheDir),
          dx_cache: dirSizeSafe(dxCacheDir) + dirSizeSafe(nvDxDir),
          thumb_cache: thumbBytes,
        },
        largeFiles: largeFiles.slice(0, 6),
      };
    });

    handle('cleaner:reveal', async (targetPath) => {
      const p = String(targetPath || '').trim();
      if (!p || !fs.existsSync(p)) return false;
      shell.showItemInFolder(p);
      return true;
    });

    handle('cleaner:run', async (actionId) => {
      const id = String(actionId || '').trim();
      const { execFile, spawn } = require('child_process');
      const runCmd = (cmd, args) => new Promise((resolve) => {
        execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
          resolve({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
        });
      });

      const cleanDirSafe = (dirPath) => {
        let removed = 0;
        let skipped = 0;
        let freedBytes = 0;
        if (!dirPath || !fs.existsSync(dirPath)) return { ok: true, removed: 0, skipped: 0, freedBytes: 0 };
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(dirPath, entry.name);
          try {
            const st = fs.statSync(full);
            const sz = st.isFile() ? st.size : 0;
            fs.rmSync(full, { recursive: true, force: true });
            removed++;
            freedBytes += sz;
          } catch {
            skipped++;
          }
        }
        return { ok: true, removed, skipped, freedBytes };
      };

      if (id === 'user_temp') {
        const res = cleanDirSafe(process.env.TEMP || os.tmpdir());
        return { ...res, message: `Cleared ${res.removed} items (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed, ${res.skipped} in use).` };
      }
      if (id === 'win_temp') {
        const res = cleanDirSafe(path.join(process.env.WINDIR || 'C:\\Windows', 'Temp'));
        return { ...res, message: `Cleared ${res.removed} items (${res.skipped} protected/in use).` };
      }
      if (id === 'dns_flush') {
        const r = await runCmd('ipconfig.exe', ['/flushdns']);
        return { ok: r.ok, message: r.ok ? 'DNS Resolver Cache flushed.' : (r.stderr || 'Failed to flush DNS.') };
      }
      if (id === 'store_reset') {
        spawn('wsreset.exe', [], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
        return { ok: true, message: 'Microsoft Store cache reset launched.' };
      }
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      if (id === 'npm_cache') {
        const res = cleanDirSafe(path.join(localApp, 'npm-cache'));
        return { ...res, message: `Cleared ${res.removed} npm cache items (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'chrome_cache') {
        const res = cleanDirSafe(path.join(localApp, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data'));
        return { ...res, message: `Cleared ${res.removed} Chrome cache files (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'edge_cache') {
        const res = cleanDirSafe(path.join(localApp, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data'));
        return { ...res, message: `Cleared ${res.removed} Edge cache files (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'brave_cache') {
        const res = cleanDirSafe(path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data'));
        return { ...res, message: `Cleared ${res.removed} Brave cache files (${(res.freedBytes / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'dx_cache') {
        const r1 = cleanDirSafe(path.join(localApp, 'D3DSCache'));
        const r2 = cleanDirSafe(path.join(localApp, 'NVIDIA', 'DXCache'));
        const freed = r1.freedBytes + r2.freedBytes;
        return { ok: true, removed: r1.removed + r2.removed, freedBytes: freed, message: `Cleared ${r1.removed + r2.removed} shader cache files (${(freed / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'thumb_cache') {
        const dir = path.join(localApp, 'Microsoft', 'Windows', 'Explorer');
        let removed = 0; let freed = 0;
        if (fs.existsSync(dir)) {
          for (const f of fs.readdirSync(dir)) {
            if (!f.startsWith('thumbcache_')) continue;
            try {
              const fp = path.join(dir, f);
              const sz = fs.statSync(fp).size;
              fs.rmSync(fp, { force: true });
              removed++; freed += sz;
            } catch {}
          }
        }
        return { ok: true, removed, freedBytes: freed, message: `Cleared ${removed} thumbnail cache files (${(freed / (1024 * 1024)).toFixed(1)} MB freed).` };
      }
      if (id === 'smart_all') {
        const targets = [
          process.env.TEMP || os.tmpdir(),
          path.join(process.env.WINDIR || 'C:\\Windows', 'Temp'),
          path.join(localApp, 'npm-cache'),
          path.join(localApp, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data'),
          path.join(localApp, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data'),
          path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data'),
          path.join(localApp, 'D3DSCache'),
          path.join(localApp, 'NVIDIA', 'DXCache'),
        ];
        let totalRemoved = 0;
        let totalFreed = 0;
        for (const dir of targets) {
          const r = cleanDirSafe(dir);
          totalRemoved += r.removed;
          totalFreed += r.freedBytes;
        }
        await runCmd('ipconfig.exe', ['/flushdns']);
        return {
          ok: true,
          removed: totalRemoved,
          freedBytes: totalFreed,
          message: `Smart Clean removed ${totalRemoved} items (${(totalFreed / (1024 * 1024)).toFixed(1)} MB freed) & flushed DNS.`,
        };
      }
      if (id === 'recycle_bin') {
        const r = await runCmd('powershell.exe', ['-NoProfile', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue']);
        return { ok: r.ok, message: r.ok ? 'Recycle Bin emptied.' : (r.stderr || 'Could not empty Recycle Bin.') };
      }
      if (id === 'disk_cleanup') {
        spawn('cleanmgr.exe', [], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
        return { ok: true, message: 'Windows Disk Cleanup opened.' };
      }
      if (id === 'optimize_ram') {
        const psScript = "$sig='[DllImport(\"psapi.dll\")]public static extern bool EmptyWorkingSet(IntPtr hProcess);'; $t=Add-Type -MemberDefinition $sig -Name 'MemOpt' -Namespace 'Win32' -PassThru; Get-Process | ForEach-Object { try { $null=$t::EmptyWorkingSet($_.Handle) } catch {} }";
        const r = await runCmd('powershell.exe', ['-NoProfile', '-Command', psScript]);
        return { ok: r.ok, message: r.ok ? 'Memory working sets trimmed and optimized.' : (r.stderr || 'Memory optimization completed with limited permissions.') };
      }
      return { ok: false, message: 'Unknown cleanup action.' };
    });

    // Fast Live Text Translator (zero-key GTX endpoint)
    handle('translate:text', async ({ text, sourceLang = 'auto', targetLang = 'en' } = {}) => {
      const q = String(text || '').trim();
      if (!q) return { ok: true, translated: '', detectedLang: sourceLang };
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(q)}`;
      return new Promise((resolve) => {
        https.get(url, { timeout: 8000 }, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              const translated = Array.isArray(parsed?.[0])
                ? parsed[0].map((seg) => seg?.[0] || '').join('')
                : '';
              const detectedLang = parsed?.[2] || sourceLang;
              resolve({ ok: Boolean(translated), translated, detectedLang });
            } catch {
              resolve({ ok: false, error: 'Failed to parse translation' });
            }
          });
        }).on('error', (err) => {
          resolve({ ok: false, error: err?.message || 'Translation network error' });
        });
      });
    });

    // Multi-language TTS audio for Live Translator (works for all 22 languages without local SAPI packs)
    handle('translate:tts', async ({ text, lang = 'en' } = {}) => {
      const q = String(text || '').trim().slice(0, 200);
      if (!q) return { ok: false, error: 'Empty text' };
      const tl = String(lang || 'en').trim() || 'en';
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(q)}`;
      return new Promise((resolve) => {
        https.get(url, { timeout: 8000, headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
          if (res.statusCode && res.statusCode >= 400) {
            resolve({ ok: false, error: `TTS HTTP ${res.statusCode}` });
            return;
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            if (!buf.length) return resolve({ ok: false, error: 'Empty audio' });
            resolve({ ok: true, audioBase64: buf.toString('base64') });
          });
        }).on('error', (err) => {
          resolve({ ok: false, error: err?.message || 'TTS network error' });
        });
      });
    });
    // Live FX Currency Rates (zero-key open.er-api.com with 1-hour cache)
    let fxCache = { ts: 0, base: 'USD', rates: null };
    handle('converter:fx-rates', async (base = 'USD') => {
      const code = String(base || 'USD').toUpperCase().slice(0, 6);
      const now = Date.now();
      if (fxCache.rates && fxCache.base === code && now - fxCache.ts < 3600 * 1000) {
        return { ok: true, base: code, rates: fxCache.rates, cached: true };
      }
      const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(code)}`;
      return new Promise((resolve) => {
        https.get(url, { timeout: 7000 }, (res) => {
          let body = '';
          res.on('data', (c) => { body += c; });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              if (parsed?.result === 'success' && parsed?.rates) {
                fxCache = { ts: Date.now(), base: code, rates: parsed.rates };
                return resolve({ ok: true, base: code, rates: parsed.rates });
              }
              resolve({ ok: false, error: 'FX API unavailable' });
            } catch {
              resolve({ ok: false, error: 'Failed to parse FX rates' });
            }
          });
        }).on('error', (err) => {
          resolve({ ok: false, error: err?.message || 'FX network error' });
        });
      });
    });

    // Internet Speed Test (Ping, Download, Upload via Cloudflare public benchmark)
    handle('net:speed-test', async () => {
      const emitProg = (payload) => send('net:speed-progress', payload);

      const measurePing = () => new Promise((resolve) => {
        const samples = [];
        const runOne = (idx) => {
          if (idx >= 3) {
            if (!samples.length) return resolve(null);
            samples.sort((a, b) => a - b);
            return resolve(Math.round(samples[0]));
          }
          const t0 = Date.now();
          const req = https.get('https://speed.cloudflare.com/__down?bytes=0', { timeout: 5000 }, (res) => {
            res.resume();
            res.on('end', () => {
              samples.push(Math.max(1, Date.now() - t0));
              runOne(idx + 1);
            });
          });
          req.on('error', () => runOne(idx + 1));
          req.on('timeout', () => { req.destroy(); runOne(idx + 1); });
        };
        runOne(0);
      });

      const measureDownload = () => new Promise((resolve) => {
        const start = Date.now();
        let bytes = 0;
        let lastEmit = 0;
        const req = https.get('https://speed.cloudflare.com/__down?bytes=25000000', { timeout: 8000 }, (res) => {
          res.on('data', (chunk) => {
            bytes += chunk.length;
            const elapsed = (Date.now() - start) / 1000;
            if (elapsed > 0.15 && Date.now() - lastEmit > 160) {
              lastEmit = Date.now();
              const mbps = Number(((bytes * 8) / (elapsed * 1_000_000)).toFixed(1));
              emitProg({ phase: 'download', downloadMbps: mbps, progress: Math.min(0.95, elapsed / 4.5) });
            }
            if (elapsed >= 4.5) {
              req.destroy();
            }
          });
          const finish = () => {
            const elapsed = Math.max(0.2, (Date.now() - start) / 1000);
            const mbps = Number(((bytes * 8) / (elapsed * 1_000_000)).toFixed(1));
            resolve(bytes > 0 ? mbps : null);
          };
          res.on('end', finish);
          res.on('close', finish);
        });
        req.on('error', () => {
          const elapsed = Math.max(0.2, (Date.now() - start) / 1000);
          const mbps = bytes > 0 ? Number(((bytes * 8) / (elapsed * 1_000_000)).toFixed(1)) : null;
          resolve(mbps);
        });
      });

      const measureUpload = () => new Promise((resolve) => {
        const totalBytes = 6 * 1024 * 1024;
        const chunkBuf = Buffer.alloc(64 * 1024, 97);
        const start = Date.now();
        let sent = 0;
        let lastEmit = 0;
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        const req = https.request(
          'https://speed.cloudflare.com/__up',
          {
            method: 'POST',
            timeout: 8000,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Length': totalBytes,
            },
          },
          (res) => {
            res.resume();
            res.on('end', () => {
              const elapsed = Math.max(0.2, (Date.now() - start) / 1000);
              done(Number(((sent * 8) / (elapsed * 1_000_000)).toFixed(1)));
            });
          }
        );
        req.on('error', () => {
          const elapsed = Math.max(0.2, (Date.now() - start) / 1000);
          done(sent > 0 ? Number(((sent * 8) / (elapsed * 1_000_000)).toFixed(1)) : null);
        });
        const pump = () => {
          while (sent < totalBytes) {
            const elapsed = (Date.now() - start) / 1000;
            if (elapsed >= 4.2) {
              req.end();
              return;
            }
            const remaining = totalBytes - sent;
            const slice = remaining >= chunkBuf.length ? chunkBuf : chunkBuf.subarray(0, remaining);
            const ok = req.write(slice);
            sent += slice.length;
            if (elapsed > 0.15 && Date.now() - lastEmit > 160) {
              lastEmit = Date.now();
              const mbps = Number(((sent * 8) / (elapsed * 1_000_000)).toFixed(1));
              emitProg({ phase: 'upload', uploadMbps: mbps, progress: Math.min(0.95, sent / totalBytes) });
            }
            if (!ok) {
              req.once('drain', pump);
              return;
            }
          }
          req.end();
        };
        pump();
      });

      emitProg({ phase: 'ping', progress: 0.1 });
      const pingMs = await measurePing();
      if (pingMs == null) {
        return { ok: false, error: 'Offline or unreachable' };
      }
      emitProg({ phase: 'download', pingMs, progress: 0.25 });
      const downloadMbps = await measureDownload();
      emitProg({ phase: 'upload', pingMs, downloadMbps, progress: 0.6 });
      const uploadMbps = await measureUpload();
      emitProg({ phase: 'done', pingMs, downloadMbps, uploadMbps, progress: 1 });
      return { ok: true, pingMs, downloadMbps, uploadMbps, testedAt: Date.now() };
    });

    // Windows Power & Battery Listener (Charging & Low Battery <= 20% / <= 10%)
    let warned20 = false;
    let warned10 = false;
    let lastKnownPower = null;
    const readBatteryInfo = () => new Promise((resolve) => {
      if (process.platform !== 'win32') return resolve(null);
      const { execFile } = require('child_process');
      const ps = 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress';
      execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
        if (err || !stdout) return resolve(null);
        try {
          const d = JSON.parse(String(stdout).trim());
          const pct = Number(d?.EstimatedChargeRemaining);
          const status = Number(d?.BatteryStatus);
          if (!Number.isFinite(pct)) return resolve(null);
          const onBattery = status !== 2 && powerMonitor.isOnBatteryPower();
          const info = { percent: Math.max(0, Math.min(100, Math.round(pct))), onBattery, isCharging: !onBattery };
          lastKnownPower = info;
          resolve(info);
        } catch {
          resolve(null);
        }
      });
    });

    const checkBatteryThresholds = async () => {
      const info = await readBatteryInfo();
      if (!info) return;
      send('island:power-event', { type: 'power-status', isCharging: info.isCharging, percent: info.percent });
      if (!info.onBattery) {
        if (info.percent > 20) warned20 = false;
        if (info.percent > 10) warned10 = false;
        return;
      }
      if (info.percent > 20) warned20 = false;
      if (info.percent > 10) warned10 = false;
      if (info.percent <= 10 && !warned10) {
        warned10 = true;
        warned20 = true;
        send('island:power-event', { type: 'low-battery', percent: info.percent, level: 'critical' });
      } else if (info.percent <= 20 && !warned20) {
        warned20 = true;
        send('island:power-event', { type: 'low-battery', percent: info.percent, level: 'warning' });
      }
    };

    powerMonitor.on('on-ac', () => {
      const cachedPct = lastKnownPower?.percent ?? null;
      if (cachedPct != null && cachedPct > 20) warned20 = false;
      if (cachedPct != null && cachedPct > 10) warned10 = false;
      // Emit immediately with cached percent (or null so renderer uses live navigator.getBattery)
      send('island:power-event', { type: 'charging', percent: cachedPct, isCharging: true });
      readBatteryInfo().then((info) => {
        if (info) send('island:power-event', { type: 'power-status', isCharging: true, percent: info.percent });
      });
    });

    powerMonitor.on('on-battery', () => {
      send('island:power-event', { type: 'power-status', isCharging: false, percent: lastKnownPower?.percent ?? null });
      checkBatteryThresholds();
    });

    // Warm battery cache once on startup
    readBatteryInfo();

    const batteryPoll = setInterval(checkBatteryThresholds, 30000);
    app.on('will-quit', () => clearInterval(batteryPoll));

    handle('power:get-status', () => readBatteryInfo());

    handle('power:pick-sound', async (kind) => {
      const safeKind = kind === 'low-battery' ? 'low-battery' : 'charging';
      const result = await dialog.showOpenDialog({
        title: `Choose ${safeKind === 'charging' ? 'Charging' : 'Low Battery'} Sound`,
        properties: ['openFile'],
        filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'ogg'] }],
      });
      if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
      const srcPath = result.filePaths[0];
      const ext = path.extname(srcPath).toLowerCase() || '.mp3';
      const dir = path.join(app.getPath('userData'), 'power-sounds');
      fs.mkdirSync(dir, { recursive: true });
      const destPath = path.join(dir, `${safeKind}${ext}`);
      fs.copyFileSync(srcPath, destPath);
      const url = `island-media://local/?path=${encodeURIComponent(destPath)}&v=${Date.now()}`;
      return { ok: true, url, fileName: path.basename(srcPath) };
    });

    handle('sys:open-settings', (page) => {
      const ALLOWED = new Set(['network-wifi', 'bluetooth', 'sound', 'display']);
      const target = ALLOWED.has(String(page)) ? String(page) : 'network-wifi';
      return shell.openExternal(`ms-settings:${target}`);
    });

    // Local Wi-Fi QR File Share
    handle('share:lan-start', async (filePath) => (lanShareServer ? lanShareServer.startShare(filePath) : null));
    handle('share:lan-stop', async () => (lanShareServer ? lanShareServer.stopShare() : true));
    handle('share:lan-status', () => (lanShareServer ? lanShareServer.getStatus() : null));

    // Universal Link Video & Audio Downloader (yt-dlp + bundled FFmpeg)
    handle('download:status', () => (videoDownloader ? videoDownloader.getStatus() : { ready: false, busy: false }));
    handle('download:inspect', async (url) => {
      if (!videoDownloader) throw new Error('Downloader not ready');
      return videoDownloader.inspect(url, (prog) => {
        send('download:progress', prog);
      });
    });
    handle('download:start', async (params) => {
      if (!videoDownloader) throw new Error('Downloader not ready');
      const res = await videoDownloader.startDownload(params, (prog) => {
        send('download:progress', prog);
      });
      if (res?.ok && res.filePath && clipboardShelf) {
        clipboardShelf.addFile(res.filePath, 'downloaded');
      }
      return res;
    });
    handle('download:cancel', () => (videoDownloader ? videoDownloader.cancel() : false));

    // Chunked Local Disk I/O for WebRTC Across-the-Internet P2P File Share
    handle('p2p:stat-file', async (filePath) => {
      const resolved = path.resolve(String(filePath || ''));
      if (!resolved || !fs.existsSync(resolved)) throw new Error('File not found');
      const st = fs.statSync(resolved);
      if (!st.isFile()) throw new Error('Not a file');
      return { filePath: resolved, name: path.basename(resolved), size: st.size };
    });

    handle('p2p:read-chunk', async ({ filePath, offset, length }) => {
      const fh = await fs.promises.open(path.resolve(String(filePath)), 'r');
      try {
        const len = Math.max(1, Math.min(2 * 1024 * 1024, Number(length) || 65536));
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await fh.read(buf, 0, len, Math.max(0, Number(offset) || 0));
        return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
      } finally {
        await fh.close();
      }
    });

    handle('p2p:recv-begin', async ({ transferId, fileName }) => {
      const recvDir = path.join(app.getPath('downloads'), 'Island Received');
      fs.mkdirSync(recvDir, { recursive: true });
      const safeName = path.basename(String(fileName || `received_${Date.now()}`)).replace(/[<>:"/\\|?*]/g, '_');
      const ext = path.extname(safeName);
      const stem = path.basename(safeName, ext);
      let outPath = path.join(recvDir, safeName);
      let idx = 1;
      while (fs.existsSync(outPath)) {
        outPath = path.join(recvDir, `${stem}_${idx}${ext}`);
        idx += 1;
      }
      const stream = fs.createWriteStream(outPath);
      p2pRecvStreams.set(String(transferId), { stream, outPath });
      return { outPath };
    });

    handle('p2p:recv-chunk', async ({ transferId, chunk }) => {
      const entry = p2pRecvStreams.get(String(transferId));
      if (!entry) throw new Error('Unknown P2P transfer');
      const buf = Buffer.from(chunk);
      if (!entry.stream.write(buf)) {
        await new Promise((resolve) => entry.stream.once('drain', resolve));
      }
      return true;
    });

    handle('p2p:recv-finish', async ({ transferId, cancel = false }) => {
      const id = String(transferId);
      const entry = p2pRecvStreams.get(id);
      if (!entry) return { ok: false };
      p2pRecvStreams.delete(id);
      await new Promise((resolve) => entry.stream.end(resolve));
      if (cancel) {
        try { fs.unlinkSync(entry.outPath); } catch { }
        return { ok: false };
      }
      if (clipboardShelf) {
        clipboardShelf.addFile(entry.outPath, 'received');
      }
      return { ok: true, outPath: entry.outPath };
    });

    // Dedicated Pet Window IPC
    listen('pet:move-by', ({ dx, dy }) => {
      if (!petWin || petWin.isDestroyed()) return;
      const display = screen.getPrimaryDisplay();
      const { x: dispX, y: dispY, width: dispW, height: dispH } = display ? display.workArea : { x: 0, y: 0, width: 1920, height: 1040 };
      const [currX, currY] = petWin.getPosition();
      const minX = dispX + 16;
      const maxX = dispX + dispW - PET_WIN_W - 16;
      const minY = dispY + 16;
      const maxY = dispY + dispH - PET_WIN_H - 16;
      const newX = Math.max(minX, Math.min(maxX, Math.round(currX + (Number(dx) || 0))));
      const newY = Math.max(minY, Math.min(maxY, Math.round(currY + (Number(dy) || 0))));
      petWin.setPosition(newX, newY);
      if (store) store.set('pet_pos', { x: newX, y: newY });
      send('pet:pos-changed', { x: newX, y: newY });
    });

    handle('video:get-source-id', async () => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 120, height: 120 },
        });
        const matched = findMediaSource(sources);
        return matched ? matched.id : (sources[0] ? sources[0].id : null);
      } catch (err) {
        console.warn('[video] error getting sources:', err.message);
        return null;
      }
    });

    handle('video:resolve-youtube-id', async (_event, query) => {
      return resolveYouTubeId(query);
    });

    listen('pet:set-pos', ({ x, y }) => {
      if (!petWin || petWin.isDestroyed()) return;
      const nx = Math.round(Number(x) || 0);
      const ny = Math.round(Number(y) || 0);
      petWin.setPosition(nx, ny);
      if (store) store.set('pet_pos', { x: nx, y: ny });
      send('pet:pos-changed', { x: nx, y: ny });
    });

    listen('pet:reset-pos', () => {
      placePetWindow();
      if (petWin && !petWin.isDestroyed()) {
        const [x, y] = petWin.getPosition();
        if (store) store.set('pet_pos', { x, y });
        send('pet:pos-changed', { x, y });
      }
    });

    handle('pet:get-pos', () => {
      if (!petWin || petWin.isDestroyed()) return { x: 0, y: 0 };
      const [x, y] = petWin.getPosition();
      return { x, y };
    });

    listen('pet:set-visible', (vis) => {
      const isVis = Boolean(vis);
      if (store) store.set('island_pet_visible', isVis);
      if (windowManager) {
        windowManager.setPetVisible(isVis, () => createPetWindow());
      } else {
        if (!petWin || petWin.isDestroyed()) {
          if (isVis) {
            createPetWindow();
            if (visible) petWin.showInactive();
          }
          return;
        }
        if (isVis && visible) petWin.showInactive();
        else {
          petWin.hide();
          petWin.destroy();
          petWin = null;
        }
      }
    });

    handle('pet:get-visible', () => {
      return store ? store.get('island_pet_visible', false) : false;
    });

    // Multi-Window Management & Controls (Phase 1A)
    listen('workspace:open', () => {
      windowManager?.openWorkspace();
    });

    listen('companion:open', (payload) => {
      windowManager?.openCompanion({ wake: payload?.wake !== false });
    });

    listen('companion:close', () => {
      windowManager?.closeCompanion();
    });

    listen('companion:set-awake', (payload) => {
      windowManager?.setCompanionAwake(Boolean(payload?.awake));
    });

    listen('companion:move-by', (payload) => {
      windowManager?.moveCompanionBy(payload?.dx, payload?.dy);
    });

    listen('settings:open', (payload) => {
      windowManager?.openSettings(payload?.tab);
    });

    ipcMain.on('window:control', (event, payload) => {
      windowManager?.handleWindowControl(event.sender, payload?.action);
    });

    ipcMain.handle('window:is-maximized', (event) => {
      if (!trusted(event)) throw new Error('Untrusted sender');
      return windowManager ? windowManager.isWindowMaximized(event.sender) : false;
    });

    // Appearance Mode (Phase 1A.2)
    handle('settings:get-appearance-mode', () => {
      return store ? store.get('appearance_mode', 'dynamic_frosted') : 'dynamic_frosted';
    });

    listen('settings:set-appearance-mode', (mode) => {
      const valid = mode === 'dark_frosted' ? 'dark_frosted' : 'dynamic_frosted';
      if (store) store.set('appearance_mode', valid);
      send('appearance:mode-changed', { mode: valid });
    });

    // Gemini Voice Service
    handle('gemini:process-speech', (params) => {
      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      return geminiVoiceService.processSpeech(params);
    });

    handle('gemini:synthesize-speech', (params) => {
      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      return geminiVoiceService.synthesizeSpeech(params);
    });

    handle('lyrics:translate', async (params = {}) => {
      const { title = '', artist = '', lines = [], targetLang = 'English' } = params || {};
      const sample = (Array.isArray(lines) ? lines : []).slice(0, 6).map((l) => l?.text || '').join('|');
      const cacheKey = `${String(title).trim().toLowerCase()}|${String(artist).trim().toLowerCase()}|${targetLang}|${lines.length}|${sample}`;

      if (store) {
        const cache = store.get('lyrics_translations_v1', {});
        if (cache[cacheKey] && Array.isArray(cache[cacheKey].lines)) {
          return { ok: true, lines: cache[cacheKey].lines, cached: true };
        }
      }

      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      let result = geminiVoiceService.hasKey()
        ? await geminiVoiceService.translateLyrics({ title, artist, lines, targetLang })
        : { ok: false, error: 'GEMINI_API_KEY not configured.' };

      // Automatic fallback to Groq Llama 3.3 70B when Gemini hits 503/429/timeout or key missing
      if (!result?.ok) {
        if (!groqService) groqService = new GroqService({ store });
        if (groqService.hasKey()) {
          const groqRes = await groqService.translateLyrics({ title, artist, lines, targetLang });
          if (groqRes?.ok) {
            result = groqRes;
          }
        }
      }

      if (result?.ok && Array.isArray(result.lines) && store) {
        const cache = store.get('lyrics_translations_v1', {});
        const keys = Object.keys(cache);
        if (keys.length >= 200) {
          delete cache[keys[0]];
        }
        cache[cacheKey] = { lines: result.lines, cachedAt: Date.now() };
        store.set('lyrics_translations_v1', cache);
      }
      return result;
    });

    handle('gemini:get-status', () => {
      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      return { hasKey: geminiVoiceService.hasKey(), provider: 'gemini' };
    });

    handle('gemini:chat', (params) => {
      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      return geminiVoiceService.chat(params || {});
    });

    handle('web:search', async (rawQuery) => {
      const q = String(rawQuery || '').trim();
      if (!q) return { ok: false, results: [] };
      const results = [];

      // Read keys lazily from process.env or .env file
      const readEnvKey = (name) => {
        if (process.env[name] && process.env[name].trim()) return process.env[name].trim();
        try {
          const envPath = path.join(__dirname, '..', '.env');
          if (fs.existsSync(envPath)) {
            const raw = fs.readFileSync(envPath, 'utf8');
            const m = raw.match(new RegExp(`^${name}\\s*=\\s*(.+)$`, 'm'));
            if (m) return m[1].trim().replace(/^["']|["']$/g, '');
          }
        } catch {}
        return '';
      };

      // 1. Serper.dev (real Google Search results)
      const serperKey = readEnvKey('SERPER_API_KEY');
      if (serperKey) {
        try {
          const res = await fetch('https://google.serper.dev/search', {
            method: 'POST',
            headers: { 'X-API-KEY': serperKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ q, num: 5 }),
          });
          if (res.ok) {
            const data = await res.json();
            const items = Array.isArray(data?.organic) ? data.organic : [];
            for (const item of items.slice(0, 5)) {
              let domain = '';
              try { domain = new URL(item.link).hostname.replace(/^www\./, ''); } catch {}
              results.push({
                title: String(item.title || '').trim(),
                url: String(item.link || '').trim(),
                domain,
                snippet: String(item.snippet || '').trim(),
              });
            }
            if (results.length > 0) return { ok: true, provider: 'serper', results };
          }
        } catch {}
      }

      // 2. Tavily (AI-cleaned web snippets)
      const tavilyKey = readEnvKey('TAVILY_API_KEY');
      if (tavilyKey) {
        try {
          const res = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ api_key: tavilyKey, query: q, max_results: 5, search_depth: 'basic' }),
          });
          if (res.ok) {
            const data = await res.json();
            const items = Array.isArray(data?.results) ? data.results : [];
            for (const item of items.slice(0, 5)) {
              let domain = '';
              try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}
              results.push({
                title: String(item.title || '').trim(),
                url: String(item.url || '').trim(),
                domain,
                snippet: String(item.content || '').trim(),
              });
            }
            if (results.length > 0) return { ok: true, provider: 'tavily', results };
          }
        } catch {}
      }

      return { ok: false, provider: null, results: [], error: 'Add SERPER_API_KEY or TAVILY_API_KEY in .env to enable live web search.' };
    });

    handle('doc:extract-text', async (filePath) => {
      try {
        if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: 'File not found.' };
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.pdf') {
          const pdfParse = require('pdf-parse');
          const buf = fs.readFileSync(filePath);
          const data = await pdfParse(buf);
          const text = String(data?.text || '').replace(/\r/g, '').trim();
          if (!text) return { ok: false, error: 'No readable text found in this PDF.' };
          return { ok: true, text: text.slice(0, 8000) };
        }
        const text = fs.readFileSync(filePath, 'utf8').trim();
        return { ok: true, text: text.slice(0, 8000) };
      } catch (err) {
        return { ok: false, error: err?.message || 'Could not read document.' };
      }
    });

    // Kokoro Local TTS Service (Isolated prototype)
    handle('kokoro:get-status', () => {
      if (!kokoroLocalService) kokoroLocalService = new KokoroLocalService();
      return kokoroLocalService.getStatus();
    });

    handle('kokoro:load-model', () => {
      if (!kokoroLocalService) kokoroLocalService = new KokoroLocalService();
      return kokoroLocalService.loadModel();
    });

    handle('kokoro:install-model', () => {
      if (!kokoroLocalService) kokoroLocalService = new KokoroLocalService();
      return kokoroLocalService.installModel();
    });

    handle('kokoro:synthesize', (params) => {
      if (!kokoroLocalService) kokoroLocalService = new KokoroLocalService();
      return kokoroLocalService.synthesize(params || {});
    });

    handle('kokoro:cancel', () => {
      if (!kokoroLocalService) return { ok: true, cancelled: false };
      return kokoroLocalService.cancel();
    });

    handle('kokoro:dispose', () => {
      if (!kokoroLocalService) return { ok: true, disposed: false };
      return kokoroLocalService.dispose();
    });

    // Native Windows SAPI Speech Synthesis Service
    handle('windows-tts:get-voices', () => {
      return windowsTtsService.getVoices();
    });

    handle('windows-tts:synthesize', (params) => {
      return windowsTtsService.synthesizeSpeech(params || {});
    });

    handle('windows-tts:cancel', () => {
      windowsTtsService.cancel();
      return { ok: true };
    });

    // Groq Service (Conversational Llama & Whisper STT)
    handle('groq:chat', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      return groqService.chat(params || {});
    });

    handle('groq:chat-stream', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      const streamId = params?.streamId || `stream_${Date.now()}`;
      return groqService.chatStream({
        ...params,
        streamId,
        onToken: (token, fullText) => {
          send('groq:stream-token', { streamId, token, fullText });
        },
        onSentenceChunk: (chunk) => {
          send('groq:stream-chunk', { streamId, ...chunk });
        },
      });
    });

    handle('groq:abort-stream', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      const streamId = typeof params === 'string' ? params : params?.streamId;
      return { ok: groqService.abortStream(streamId) };
    });

    handle('groq:transcribe', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      return groqService.transcribe(params || {});
    });

    handle('groq:get-status', () => {
      if (!groqService) groqService = new GroqService({ store });
      return groqService.getStatus();
    });

    // Ultron Local-First Intent Router & Ollama LLM
    handle('ultron:run-local', async (text) => {
      const sys = new SystemControlsService();
      return matchAndRunLocalIntent(String(text || ''), {
        setVolume: (lvl) => appVolumeController?.setVolume?.('', lvl, companionBridge) ?? sys.setVolume(lvl),
        setMute: (m) => appVolumeController?.setMute?.('', m, companionBridge) ?? sys.toggleMute(),
        setBrightness: (lvl) => sys.setBrightness(lvl),
      });
    });

    handle('ultron:confirm-action', (action) => executeConfirmedAction(action));
    handle('ultron:run-action', (action) => executeConfirmedAction(action));

    handle('ollama:get-status', () => {
      if (!ollamaService) ollamaService = new OllamaService();
      return ollamaService.getStatus();
    });

    handle('ollama:chat', (params) => {
      if (!ollamaService) ollamaService = new OllamaService();
      return ollamaService.chat(params || {});
    });

    handle('groq:set-key', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      const key = typeof params === 'string' ? params : (params?.key || params?.apiKey);
      return groqService.setKey(key, store);
    });

    handle('groq:clear-key', () => {
      if (!groqService) groqService = new GroqService({ store });
      return groqService.clearKey(store);
    });

    handle('groq:list-models', (params) => {
      if (!groqService) groqService = new GroqService({ store });
      return groqService.listModels(params || {});
    });

    // Unified Multi-Provider AI Status
    handle('ai:get-status', () => {
      if (!geminiVoiceService) geminiVoiceService = new GeminiVoiceService();
      if (!groqService) groqService = new GroqService({ store });
      if (!kokoroLocalService) kokoroLocalService = new KokoroLocalService();

      return {
        gemini: {
          hasKey: geminiVoiceService.hasKey(),
          provider: 'gemini',
        },
        groq: groqService.getStatus(),
        kokoro: kokoroLocalService.getStatus(),
      };
    });

    // OpenAI Realtime voice broker (development session creation)
    handle('realtime:create-session', (options) => {
      if (!realtimeBroker) realtimeBroker = new RealtimeSessionBroker();
      return realtimeBroker.createSession(options);
    });

    // Pet voice reaction broadcast
    listen('pet:set-voice-mood', (voiceState) => {
      send('voice:state', voiceState);
    });

    // Windows system accent color
    handle('system:get-accent-color', () => getSystemAccentColor());
  }

function wireFullscreen() {
      const scriptSource = fs.readFileSync(path.join(__dirname, 'ps', 'fullscreen.ps1'), 'utf8');
      fullscreenWatcher = new FullscreenWatcher({ workDir: path.join(app.getPath('userData'), 'scripts'), scriptSource });
      fullscreenWatcher.on('change', (isFullscreen) => {
        const autoHide = store ? store.get('autohide_fullscreen') !== false : true;
        const autoHidePet = store ? store.get('autohide_pet_fullscreen') !== false : true;

        if (isFullscreen) {
          // Do not treat Island's own maximized frameless windows (Jarvis / Settings / Companion) as fullscreen apps
          const ownWindowFocused = windowManager && [
            windowManager.workspaceWin,
            windowManager.settingsWin,
            windowManager.companionWin,
          ].some((w) => w && !w.isDestroyed() && w.isFocused());
          if (ownWindowFocused) {
            return;
          }
          if (autoHide && win && !win.isDestroyed()) {
            win.hide();
          }
          if (autoHidePet && petWin && !petWin.isDestroyed()) {
            petWin.hide();
          }
          send('fullscreen:change', true);
        } else {
          if (win && !win.isDestroyed() && visible) {
            win.showInactive();
          }
          const petVisible = store ? store.get('island_pet_visible', false) : false;
          if (petWin && !petWin.isDestroyed() && visible && petVisible) {
            petWin.showInactive();
          }
          send('fullscreen:change', false);
        }
      });
      fullscreenWatcher.start();
    }

// ---------------------------------------------------------------- lifecycle

if (!app.requestSingleInstanceLock()) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      logWindowLifecycle('second-instance:invoked');
      restoreAndShowWindow();
      send('hub:open');
    });

    // Keep running in the tray even though the window can't be closed.
    app.on('window-all-closed', () => { });

    app.whenReady().then(() => {
      Menu.setApplicationMenu(null);

      // Local media streaming protocol for <video> and <img> previews in dev & production
      const MEDIA_MIMES = {
        '.mp4': 'video/mp4',
        '.m4v': 'video/mp4',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.mkv': 'video/x-matroska',
        '.avi': 'video/x-msvideo',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.m4a': 'audio/mp4',
        '.flac': 'audio/flac',
        '.ogg': 'audio/ogg',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.avif': 'image/avif',
      };
      protocol.handle('island-media', (request) => {
        try {
          const parsed = new URL(request.url);
          const filePath = parsed.searchParams.get('path');
          if (!filePath || !fs.existsSync(filePath)) {
            return new Response('Not found', { status: 404 });
          }
          const stat = fs.statSync(filePath);
          if (!stat.isFile()) {
            return new Response('Forbidden', { status: 403 });
          }
          const ext = path.extname(filePath).toLowerCase();
          const mime = MEDIA_MIMES[ext] || 'application/octet-stream';
          const total = stat.size;
          const rangeHeader = request.headers.get('range');
          if (rangeHeader) {
            const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
            const start = match && match[1] ? Number(match[1]) : 0;
            const end = match && match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
            if (start >= total || start > end) {
              return new Response('', {
                status: 416,
                headers: { 'Content-Range': `bytes */${total}` },
              });
            }
            const chunkSize = end - start + 1;
            const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end }));
            return new Response(stream, {
              status: 206,
              headers: {
                'Content-Type': mime,
                'Content-Range': `bytes ${start}-${end}/${total}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(chunkSize),
              },
            });
          }
          const stream = Readable.toWeb(fs.createReadStream(filePath));
          return new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': mime,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(total),
            },
          });
        } catch {
          return new Response('Bad request', { status: 400 });
        }
      });
      session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
        if (permission === 'media' || permission === 'display-capture') return true;
        return false;
      });

      session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        if (permission === 'media' || permission === 'display-capture') {
          callback(true);
          return;
        }
        callback(false);
      });

      if (session.defaultSession.setDisplayMediaRequestHandler) {
        session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
          try {
            // Immediately fulfill with primary display and loopback audio.
            // Bypassing desktopCapturer.getSources avoids WebRTC thread assignment locks on Windows.
            callback({ video: { id: 'screen:0:0', name: 'Entire Screen' }, audio: 'loopback' });
          } catch {
            callback({ video: null, audio: null });
          }
        });
      }

      store = new Store(path.join(app.getPath('userData'), 'island-state.json'));
      inbox = sanitizeInbox(store.get('inbox', []));

      windowManager = new WindowManager({
        store,
        devUrl: DEV_URL,
        preloadPath: path.join(__dirname, 'preload.js'),
        distHtmlPath: path.join(__dirname, '..', 'dist', 'index.html'),
        iconPath: APP_ICON_PATH,
      });

      wireScheduler();
      wireIpc();
      createWindow();

      // Default pet visibility OFF for new installs; only instantiate petWin if explicitly enabled
      const petVisible = store ? store.get('island_pet_visible', false) : false;
      if (petVisible === true) {
        createPetWindow();
      }

      createTray();
      wireMedia();
      appVolumeController = new AppVolumeController({
        workDir: path.join(app.getPath('userData'), 'scripts'),
        scriptSource: fs.readFileSync(path.join(__dirname, 'ps', 'app-volume.ps1'), 'utf8'),
      });
      wireNotifyServer();
      wireFullscreen();

      clipboardShelf = new ClipboardShelfService({
        userDataDir: app.getPath('userData'),
        clipboard,
        nativeImage,
        shell,
        dialog,
      });
      clipboardShelf.on('changed', (items) => send('shelf:changed', items));
      clipboardShelf.start();

      lanShareServer = new LanShareServer();
      lanShareServer.on('status', (status) => send('share:lan-status', status));

      videoDownloader = new VideoDownloaderService({
        userDataDir: app.getPath('userData'),
        downloadsDir: app.getPath('downloads'),
      });
      originalsVault = new OriginalsVault(app.getPath('userData'));

      realtimeBroker = new RealtimeSessionBroker();

      globalShortcut.register(HUB_SHORTCUT, openHub);
      globalShortcut.register(VOICE_SHORTCUT, toggleVoice);
      globalShortcut.register(WORKSPACE_SHORTCUT, () => windowManager?.openWorkspace());
      globalShortcut.register(COMPANION_SHORTCUT, () => windowManager?.openCompanion({ wake: true }));
      globalShortcut.register(SETTINGS_SHORTCUT, () => windowManager?.openSettings());

      if (store && store.get('custom_bar_enabled', false)) {
        const hideNative = Boolean(store.get('hide_native_taskbar', true));
        windowManager?.openCustomBar({ taskbarManager, hideNativeTaskbar: hideNative });
      }

      for (const event of ['display-metrics-changed', 'display-added', 'display-removed']) {
        screen.on(event, () => {
          placeWindow();
          placePetWindow();
          if (store && store.get('custom_bar_enabled', false)) {
            const hideNative = Boolean(store.get('hide_native_taskbar', true));
            windowManager?.repositionCustomBar({ taskbarManager, hideNativeTaskbar: hideNative });
            if (hideNative) taskbarManager?.hideNativeTaskbar();
          }
        });
      }

      if (process.platform === 'win32' && systemPreferences && systemPreferences.on) {
        try {
          systemPreferences.on('accent-color-changed', (_event, newColor) => {
            const hex = (newColor && typeof newColor === 'string')
              ? `#${newColor.slice(0, 6)}`
              : getSystemAccentColor();
            if (hex) {
              send('system:accent-color', hex);
            }
          });
        } catch (err) {
          console.warn('[accent] listener error:', err.message);
        }
      }
    });

    app.on('will-quit', () => {
      osdMonitor.stop();
      globalShortcut.unregisterAll();
      if (taskbarManager) {
        try {
          taskbarManager.dispose();
        } catch {}
      }
      if (kokoroLocalService) {
        try {
          kokoroLocalService.dispose();
        } catch { }
      }
      if (media) media.stop();
      if (fullscreenWatcher) fullscreenWatcher.stop();
      if (clipboardShelf) clipboardShelf.stop();
      if (lanShareServer) lanShareServer.stopShare().catch(() => { });
      if (videoDownloader) videoDownloader.cancel();
      if (scheduler) scheduler.stop();
      if (notifyServer) notifyServer.close();
      if (store) store.flush();
    });
  }
