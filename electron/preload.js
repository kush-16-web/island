'use strict';
// The only bridge between the web UI and the OS side. Nothing here exposes Node or the filesystem.

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = new Set([
  'notification',
  'ring',
  'media',
  'scheduler:state',
  'inbox:state',
  'hub:toggle',
  'hub:open',
  'window:blur',
  'window:pos-changed',
  'window:dock-changed',
  'pet:pos-changed',
  'fullscreen:change',
  'video:ambient-update',
  'voice:toggle',
  'voice:state',
  'system:accent-color',
  'companion:playback-state',
  'companion:status-changed',
  'companion:awake-changed',
  'companion:blur',
  'groq:stream-token',
  'groq:stream-chunk',
  'window:maximize-change',
  'settings:tab-change',
  'pet:visibility-changed',
  'appearance:mode-changed',
  'notch:visibility-changed',
  'notch:reveal',
  'media:volume-changed',
  'media:source-mode-changed',
  'shelf:changed',
  'convert:progress',
  'share:lan-status',
  'download:progress',
  'aura:settings-changed',
  'net:speed-progress',
  'island:osd-update',
  'island:power-event',
]);

contextBridge.exposeInMainWorld('island', {
  getState: () => ipcRenderer.invoke('state:get'),

  // Sanitized window & UI lifecycle diagnostics
  logLifecycle: (event, extra) => ipcRenderer.send('window:log-lifecycle', { event, ...extra }),
  getCrashDiagnostics: () => ipcRenderer.invoke('diagnostics:get-crash-logs'),
  getSystemDiagnostics: () => ipcRenderer.invoke('diagnostics:get-system-status'),

  // Window behaviour: the window is click-through except over the island and pet.
  setIgnoreMouse: (ignore) => ipcRenderer.send('win:ignore-mouse', Boolean(ignore)),
  setFocusable: (focusable) => ipcRenderer.send('win:focusable', Boolean(focusable)),

  // Window position & 4-edge docking
  startWindowDrag: () => ipcRenderer.send('window:drag-start'),
  moveWindowDrag: () => ipcRenderer.send('window:drag-move'),
  moveWindowBy: (dx, dy) => ipcRenderer.send('window:move-by', { dx, dy }),
  endWindowDrag: () => ipcRenderer.send('window:drag-end'),
  setWindowPreset: (preset, edge) => ipcRenderer.send('window:set-preset', { preset, edge }),
  resetWindowPos: () => ipcRenderer.send('window:reset-pos'),
  getWindowPos: () => ipcRenderer.invoke('window:get-pos'),
  getWindowDock: () => ipcRenderer.invoke('window:get-dock'),
  getCursorContext: () => ipcRenderer.invoke('win:get-cursor-context'),
  setIslandExpanded: (expanded) => ipcRenderer.send('island:expand', Boolean(expanded)),

  // Multi-Window Management & Controls (Phase 1A)
  openWorkspace: () => ipcRenderer.send('workspace:open'),
  openCompanion: (opts) => ipcRenderer.send('companion:open', opts || {}),
  closeCompanion: () => ipcRenderer.send('companion:close'),
  setCompanionAwake: (awake) => ipcRenderer.send('companion:set-awake', { awake: Boolean(awake) }),
  moveCompanionBy: (dx, dy) => ipcRenderer.send('companion:move-by', { dx, dy }),
  openSettings: (tab) => ipcRenderer.send('settings:open', { tab }),
  windowControl: (action) => ipcRenderer.send('window:control', { action }),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  getAppearanceMode: () => ipcRenderer.invoke('settings:get-appearance-mode'),
  setAppearanceMode: (mode) => ipcRenderer.send('settings:set-appearance-mode', mode),
  getNotchVisibilityMode: () => ipcRenderer.invoke('notch:get-visibility-mode'),
  setNotchVisibilityMode: (mode) => ipcRenderer.invoke('notch:set-visibility-mode', mode),
  getNotchDisplays: () => ipcRenderer.invoke('notch:get-displays'),
  setNotchDisplay: (displayId) => ipcRenderer.invoke('notch:set-display', displayId),
  getAuraSettings: () => ipcRenderer.invoke('aura:get-settings'),
  setAuraSettings: (settings) => ipcRenderer.send('aura:set-settings', settings),
  openCinema: () => ipcRenderer.send('cinema:open'),
  closeCinema: () => ipcRenderer.send('cinema:close'),

  // Standalone Desktop Pet Window
  movePetBy: (dx, dy) => ipcRenderer.send('pet:move-by', { dx, dy }),
  setPetPos: (x, y) => ipcRenderer.send('pet:set-pos', { x, y }),
  getPetPos: () => ipcRenderer.invoke('pet:get-pos'),
  resetPetPos: () => ipcRenderer.send('pet:reset-pos'),
  setPetVisible: (vis) => ipcRenderer.send('pet:set-visible', Boolean(vis)),
  getPetVisible: () => ipcRenderer.invoke('pet:get-visible'),
  setVoiceMood: (voiceState) => ipcRenderer.send('pet:set-voice-mood', voiceState),

  // Fullscreen autohide & dock mode settings
  getAutohide: () => ipcRenderer.invoke('settings:get-autohide'),
  setAutohide: (enabled) => ipcRenderer.invoke('settings:set-autohide', enabled),
  getAutohidePet: () => ipcRenderer.invoke('settings:get-autohide-pet'),
  setAutohidePet: (enabled) => ipcRenderer.invoke('settings:set-autohide-pet', enabled),
  getDockMode: () => ipcRenderer.invoke('settings:get-dock-mode'),
  setDockMode: (mode) => ipcRenderer.invoke('settings:set-dock-mode', mode),
  getSnapThreshold: () => ipcRenderer.invoke('settings:get-snap-threshold'),
  setSnapThreshold: (dist) => ipcRenderer.invoke('settings:set-snap-threshold', dist),
  getSystemAccentColor: () => ipcRenderer.invoke('system:get-accent-color'),

  // Gemini Voice Service
  gemini: {
    processSpeech: (params) => ipcRenderer.invoke('gemini:process-speech', params),
    synthesizeSpeech: (params) => ipcRenderer.invoke('gemini:synthesize-speech', params),
    chat: (params) => ipcRenderer.invoke('gemini:chat', params),
    getStatus: () => ipcRenderer.invoke('gemini:get-status'),
    translateLyrics: (params) => ipcRenderer.invoke('lyrics:translate', params),
  },
  webSearch: (query) => ipcRenderer.invoke('web:search', String(query || '')),
  extractDocumentText: (filePath) => ipcRenderer.invoke('doc:extract-text', String(filePath || '')),

  // Groq Service (Conversational Llama & Whisper STT)
  groq: {
    chat: (params) => ipcRenderer.invoke('groq:chat', params),
    chatStream: (params) => ipcRenderer.invoke('groq:chat-stream', params),
    abortStream: (streamId) => ipcRenderer.invoke('groq:abort-stream', typeof streamId === 'string' ? { streamId } : streamId),
    transcribe: (params) => ipcRenderer.invoke('groq:transcribe', params),
    getStatus: () => ipcRenderer.invoke('groq:get-status'),
    setKey: (keyOrParams) => ipcRenderer.invoke('groq:set-key', typeof keyOrParams === 'string' ? { key: keyOrParams } : keyOrParams),
    clearKey: () => ipcRenderer.invoke('groq:clear-key'),
    listModels: (params) => ipcRenderer.invoke('groq:list-models', params || {}),
  },

  // Unified Multi-Provider AI Status & Controls
  ai: {
    getStatus: () => ipcRenderer.invoke('ai:get-status'),
    setGroqKey: (key) => ipcRenderer.invoke('groq:set-key', { key }),
    clearGroqKey: () => ipcRenderer.invoke('groq:clear-key'),
  },

  // Kokoro Local TTS Prototype Service (CPU ONNX)
  kokoro: {
    getStatus: () => ipcRenderer.invoke('kokoro:get-status'),
    loadModel: (options) => ipcRenderer.invoke('kokoro:load-model', options),
    installModel: () => ipcRenderer.invoke('kokoro:install-model'),
    synthesize: (params) => ipcRenderer.invoke('kokoro:synthesize', params),
    cancel: () => ipcRenderer.invoke('kokoro:cancel'),
    dispose: () => ipcRenderer.invoke('kokoro:dispose'),
  },

  // Native Windows SAPI TTS Service
  windowsTts: {
    getVoices: () => ipcRenderer.invoke('windows-tts:get-voices'),
    synthesizeSpeech: (params) => ipcRenderer.invoke('windows-tts:synthesize', params),
    cancel: () => ipcRenderer.invoke('windows-tts:cancel'),
  },

  // OpenAI Realtime voice broker (ephemeral token)
  realtime: {
    createSession: (options) => ipcRenderer.invoke('realtime:create-session', options),
  },

  scheduler: {
    addAlarm: (input) => ipcRenderer.invoke('scheduler:add-alarm', input),
    addTimer: (input) => ipcRenderer.invoke('scheduler:add-timer', input),
    snooze: (input) => ipcRenderer.invoke('scheduler:snooze', input),
    remove: (id) => ipcRenderer.invoke('scheduler:remove', id),
    setEnabled: (id, enabled) => ipcRenderer.invoke('scheduler:set-enabled', id, enabled),
  },

  media: {
    control: (action) => ipcRenderer.send('media:control', action),
    seek: (posSec) => ipcRenderer.send('media:seek', Number(posSec)),
    getVolume: () => ipcRenderer.invoke('media:get-volume'),
    setVolume: (level) => ipcRenderer.invoke('media:set-volume', Number(level)),
    setMute: (muted) => ipcRenderer.invoke('media:set-mute', Boolean(muted)),
    getSourceMode: () => ipcRenderer.invoke('media:get-source-mode'),
    setSourceMode: (mode) => ipcRenderer.invoke('media:set-source-mode', String(mode)),
    openUrl: (url) => ipcRenderer.send('media:open-url', String(url)),
    getVideoSourceId: () => ipcRenderer.invoke('video:get-source-id'),
    resolveYouTubeId: (query) => ipcRenderer.invoke('video:resolve-youtube-id', query),
    sampleStageColor: () => ipcRenderer.invoke('video:sample-stage-color'),
  },

  inbox: {
    clear: () => ipcRenderer.send('inbox:clear'),
    remove: (id) => ipcRenderer.send('inbox:remove', id),
    markRead: () => ipcRenderer.send('inbox:mark-read'),
  },

  companion: {
    getStatus: () => ipcRenderer.invoke('companion:get-status'),
    getDiagnostics: () => ipcRenderer.invoke('companion:get-diagnostics'),
    dispatchCommand: (cmd) => ipcRenderer.invoke('companion:dispatch', cmd),
  },

  weather: {
    getTelemetry: (params) => ipcRenderer.invoke('weather:get-telemetry', params),
  },

  shelf: {
    list: () => ipcRenderer.invoke('shelf:list'),
    addFile: (filePath) => ipcRenderer.invoke('shelf:add-file', String(filePath)),
    addText: (text) => ipcRenderer.invoke('shelf:add-text', String(text)),
    copy: (id) => ipcRenderer.invoke('shelf:copy', String(id)),
    open: (id) => ipcRenderer.invoke('shelf:open', String(id)),
    reveal: (id) => ipcRenderer.invoke('shelf:reveal', String(id)),
    remove: (id) => ipcRenderer.invoke('shelf:remove', String(id)),
    clear: (category) => ipcRenderer.invoke('shelf:clear', category ? String(category) : 'all'),
    pickFiles: () => ipcRenderer.invoke('shelf:pick-files'),
    pasteClipboard: () => ipcRenderer.invoke('shelf:paste'),
    readClipboardText: () => ipcRenderer.invoke('shelf:read-clipboard'),
    writeClipboardText: (text) => ipcRenderer.invoke('clipboard:write-text', String(text || '')),
    fetchUrlText: (url) => ipcRenderer.invoke('url:fetch-text', String(url || '')),
    getFilePath: (file) => (webUtils && typeof webUtils.getPathForFile === 'function' ? webUtils.getPathForFile(file) : file?.path || ''),
  },

  converter: {
    inspect: (filePath) => ipcRenderer.invoke('convert:inspect', String(filePath)),
    run: (params) => ipcRenderer.invoke('convert:run', params),
    bgPreview: (filePath) => ipcRenderer.invoke('convert:bg-preview', String(filePath)),
    revert: (filePath) => ipcRenderer.invoke('convert:revert', String(filePath)),
    getMediaBaseUrl: () => ipcRenderer.invoke('media:get-base-url'),
    getRates: (base = 'USD') => ipcRenderer.invoke('converter:fx-rates', String(base || 'USD')),
  },

  network: {
    runSpeedTest: () => ipcRenderer.invoke('net:speed-test'),
    onSpeedProgress: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_e, data) => cb(data);
      ipcRenderer.on('net:speed-progress', listener);
      return () => ipcRenderer.removeListener('net:speed-progress', listener);
    },
  },

  osd: {
    onUpdate: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_e, data) => cb(data);
      ipcRenderer.on('island:osd-update', listener);
      return () => ipcRenderer.removeListener('island:osd-update', listener);
    },
  },

  power: {
    getStatus: () => ipcRenderer.invoke('power:get-status'),
    pickSound: (kind) => ipcRenderer.invoke('power:pick-sound', String(kind || 'charging')),
    onEvent: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_e, data) => cb(data);
      ipcRenderer.on('island:power-event', listener);
      return () => ipcRenderer.removeListener('island:power-event', listener);
    },
  },

  systemControls: {
    getStatus: () => ipcRenderer.invoke('sys:get-status'),
    setBrightness: (val) => ipcRenderer.invoke('sys:set-brightness', Number(val)),
    setVolume: (val) => ipcRenderer.invoke('sys:set-volume', Number(val)),
    toggleMute: () => ipcRenderer.invoke('sys:toggle-mute'),
    toggleWifi: () => ipcRenderer.invoke('sys:toggle-wifi'),
    toggleBluetooth: () => ipcRenderer.invoke('sys:toggle-bluetooth'),
    openQuickSettings: () => ipcRenderer.invoke('sys:open-quick-settings'),
    openWindowsSettings: (page) => ipcRenderer.invoke('sys:open-settings', String(page || 'network-wifi')),
  },

  taskbar: {
    getState: () => ipcRenderer.invoke('taskbar:get-state'),
    setEnabled: (enabled) => ipcRenderer.invoke('taskbar:set-enabled', Boolean(enabled)),
    setHideNative: (hide) => ipcRenderer.invoke('taskbar:set-hide-native', Boolean(hide)),
    setControlCenterOpen: (open) => ipcRenderer.invoke('taskbar:set-cc-open', Boolean(open)),
    launchApp: (target) => ipcRenderer.invoke('taskbar:launch-app', String(target || '')),
    getDockItems: () => ipcRenderer.invoke('taskbar:get-dock-items'),
    focusOrLaunch: (item) => ipcRenderer.invoke('taskbar:focus-or-launch', item),
  },

  cleaner: {
    scan: () => ipcRenderer.invoke('cleaner:scan'),
    run: (actionId) => ipcRenderer.invoke('cleaner:run', String(actionId || '')),
    reveal: (targetPath) => ipcRenderer.invoke('cleaner:reveal', String(targetPath || '')),
  },

  translator: {
    translate: (payload) => ipcRenderer.invoke('translate:text', payload || {}),
    tts: (payload) => ipcRenderer.invoke('translate:tts', payload || {}),
  },

  share: {
    startLan: (filePath) => ipcRenderer.invoke('share:lan-start', String(filePath)),
    stopLan: () => ipcRenderer.invoke('share:lan-stop'),
    getLanStatus: () => ipcRenderer.invoke('share:lan-status'),
    statFile: (filePath) => ipcRenderer.invoke('p2p:stat-file', String(filePath)),
    readChunk: (params) => ipcRenderer.invoke('p2p:read-chunk', params),
    recvBegin: (params) => ipcRenderer.invoke('p2p:recv-begin', params),
    recvChunk: (params) => ipcRenderer.invoke('p2p:recv-chunk', params),
    recvFinish: (params) => ipcRenderer.invoke('p2p:recv-finish', params),
  },

  downloader: {
    status: () => ipcRenderer.invoke('download:status'),
    inspect: (url) => ipcRenderer.invoke('download:inspect', String(url)),
    start: (params) => ipcRenderer.invoke('download:start', params),
    cancel: () => ipcRenderer.invoke('download:cancel'),
  },

  ultron: {
    runLocal: (text) => ipcRenderer.invoke('ultron:run-local', String(text || '')),
    confirmAction: (action) => ipcRenderer.invoke('ultron:confirm-action', action),
    runAction: (action) => ipcRenderer.invoke('ultron:run-action', action),
  },

  ollama: {
    getStatus: () => ipcRenderer.invoke('ollama:get-status'),
    chat: (params) => ipcRenderer.invoke('ollama:chat', params),
  },

  on: (channel, callback) => {
    if (!CHANNELS.has(channel)) throw new Error(`Unknown channel: ${channel}`);
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
