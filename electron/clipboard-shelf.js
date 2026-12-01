'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp', '.tiff', '.tif', '.ico', '.svg']);
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.wmv', '.flv']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.wma']);

const MAX_ITEMS = 45;

function classifyExtension(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'images';
  if (VIDEO_EXTS.has(ext)) return 'videos';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return 'files';
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function looksLikeUrl(text) {
  const trimmed = String(text || '').trim();
  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

class ClipboardShelfService extends EventEmitter {
  constructor({ userDataDir, clipboard, nativeImage, shell, dialog }) {
    super();
    this.userDataDir = userDataDir;
    this.clipboard = clipboard;
    this.nativeImage = nativeImage;
    this.shell = shell;
    this.dialog = dialog;

    this.shelfFile = path.join(userDataDir, 'clipboard-shelf.json');
    this.filesDir = path.join(userDataDir, 'shelf-captures');
    this.items = [];
    this.pollTimer = null;
    this.lastTextHash = '';
    this.lastImageHash = '';
    this.lastFilePath = '';
    this.skipNextCapture = false;

    this._load();
  }

  _load() {
    try {
      fs.mkdirSync(this.filesDir, { recursive: true });
      if (fs.existsSync(this.shelfFile)) {
        const raw = JSON.parse(fs.readFileSync(this.shelfFile, 'utf8'));
        if (Array.isArray(raw)) {
          this.items = raw.slice(0, MAX_ITEMS);
        }
      }
    } catch {
      this.items = [];
    }
  }

  _save() {
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true });
      fs.writeFileSync(this.shelfFile, JSON.stringify(this.items, null, 2), 'utf8');
    } catch { }
  }

  _emitChanged() {
    this._save();
    this.emit('changed', this.list());
  }

  list() {
    return this.items.map((item) => ({ ...item }));
  }

  start() {
    if (this.pollTimer || !this.clipboard) return;
    // Seed hashes with current clipboard without duplicating on launch unless empty
    try {
      const text = this.clipboard.readText() || '';
      if (text) this.lastTextHash = crypto.createHash('sha1').update(text).digest('hex');
      const img = this.clipboard.readImage();
      if (img && !img.isEmpty()) {
        this.lastImageHash = crypto.createHash('sha1').update(img.toPNG()).digest('hex');
      }
    } catch { }

    this.pollTimer = setInterval(() => this._poll(), 700);
  }

  stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _poll() {
    if (!this.clipboard) return;
    try {
      // 1. Check copied Explorer file path on Windows (Ctrl+C on file)
      if (process.platform === 'win32' && typeof this.clipboard.readBuffer === 'function') {
        try {
          const buf = this.clipboard.readBuffer('FileNameW');
          if (buf && buf.length > 2) {
            const decoded = buf.toString('ucs2').split('\0')[0].trim();
            if (decoded && decoded !== this.lastFilePath && fs.existsSync(decoded)) {
              const stat = fs.statSync(decoded);
              if (stat.isFile()) {
                this.lastFilePath = decoded;
                if (this.skipNextCapture) {
                  this.skipNextCapture = false;
                } else {
                  this.addFile(decoded, 'clipboard');
                }
                return;
              }
            }
          }
        } catch { }
      }

      // 2. Check copied text / URL
      const text = this.clipboard.readText() || '';
      if (text && text.trim()) {
        const trimmed = text.trim();
        const hash = crypto.createHash('sha1').update(trimmed).digest('hex');
        if (hash !== this.lastTextHash) {
          this.lastTextHash = hash;
          if (this.skipNextCapture) {
            this.skipNextCapture = false;
          } else {
            this.addText(trimmed, 'clipboard');
          }
          return;
        }
      }

      // 3. Check copied image / screenshot
      const img = this.clipboard.readImage();
      if (img && !img.isEmpty()) {
        const png = img.toPNG();
        if (png && png.length > 0) {
          const hash = crypto.createHash('sha1').update(png).digest('hex');
          if (hash !== this.lastImageHash) {
            this.lastImageHash = hash;
            if (this.skipNextCapture) {
              this.skipNextCapture = false;
            } else {
              this._addClipboardImage(img, png, hash);
            }
          }
        }
      }
    } catch { }
  }

  pasteFromClipboard() {
    if (!this.clipboard) return null;
    try {
      if (process.platform === 'win32' && typeof this.clipboard.readBuffer === 'function') {
        try {
          const buf = this.clipboard.readBuffer('FileNameW');
          if (buf && buf.length > 2) {
            const decoded = buf.toString('ucs2').split('\0')[0].trim();
            if (decoded && fs.existsSync(decoded) && fs.statSync(decoded).isFile()) {
              this.lastFilePath = decoded;
              return this.addFile(decoded, 'paste');
            }
          }
        } catch { }
      }

      const img = this.clipboard.readImage();
      if (img && !img.isEmpty()) {
        const png = img.toPNG();
        if (png && png.length > 0) {
          const hash = crypto.createHash('sha1').update(png).digest('hex');
          this.lastImageHash = hash;
          this._addClipboardImage(img, png, hash);
          return this.items[0] || null;
        }
      }

      const text = (this.clipboard.readText() || '').trim();
      if (text) {
        this.lastTextHash = crypto.createHash('sha1').update(text).digest('hex');
        return this.addText(text, 'paste');
      }
    } catch { }
    return null;
  }

  _addClipboardImage(img, pngBuffer, hash) {
    fs.mkdirSync(this.filesDir, { recursive: true });
    const fileName = `clipboard_${Date.now()}.png`;
    const fullPath = path.join(this.filesDir, fileName);
    fs.writeFileSync(fullPath, pngBuffer);

    const thumb = img.resize({ width: 160 });
    const previewUrl = thumb.toDataURL();
    const sizeInfo = img.getSize();

    this.items = this.items.filter((x) => x.hash !== hash);
    this.items.unshift({
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'image',
      category: 'images',
      source: 'clipboard',
      title: `Screenshot (${sizeInfo.width}×${sizeInfo.height})`,
      filePath: fullPath,
      ext: '.png',
      sizeBytes: pngBuffer.length,
      sizeLabel: formatBytes(pngBuffer.length),
      previewUrl,
      hash,
      createdAt: Date.now(),
    });
    if (this.items.length > MAX_ITEMS) this.items.length = MAX_ITEMS;
    this._emitChanged();
  }

  addText(text, source = 'manual') {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const hash = crypto.createHash('sha1').update(clean).digest('hex');
    const isUrl = looksLikeUrl(clean);
    const category = isUrl ? 'links' : 'text';

    // Deduplicate and move to top
    this.items = this.items.filter((x) => x.hash !== hash);
    const item = {
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: isUrl ? 'link' : 'text',
      category,
      source,
      title: clean.length > 90 ? `${clean.slice(0, 87)}…` : clean,
      text: clean,
      hash,
      createdAt: Date.now(),
    };
    this.items.unshift(item);
    if (this.items.length > MAX_ITEMS) this.items.length = MAX_ITEMS;
    this._emitChanged();
    return item;
  }

  addFile(filePath, source = 'drop') {
    const resolved = path.resolve(String(filePath || ''));
    if (!resolved || !fs.existsSync(resolved)) return null;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;

    const category = classifyExtension(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const name = path.basename(resolved);
    let previewUrl = null;

      if (category === 'images' && this.nativeImage && stat.size < 15 * 1024 * 1024) {
        try {
          const img = this.nativeImage.createFromPath(resolved);
          if (img && !img.isEmpty()) {
            previewUrl = img.resize({ width: 320 }).toDataURL();
          }
        } catch { }
      }

      this.items = this.items.filter((x) => x.filePath !== resolved);
      const item = {
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'file',
        category,
        source,
        title: name,
        filePath: resolved,
        ext,
        sizeBytes: stat.size,
        sizeLabel: formatBytes(stat.size),
        previewUrl,
        createdAt: Date.now(),
      };
      this.items.unshift(item);
      if (this.items.length > MAX_ITEMS) this.items.length = MAX_ITEMS;
      this._emitChanged();
      return item;
    }

    copyItem(id) {
      const item = this.items.find((x) => x.id === id);
      if (!item || !this.clipboard) return false;
      this.skipNextCapture = true;
      try {
        if (item.text) {
          this.clipboard.writeText(item.text);
          this.lastTextHash = crypto.createHash('sha1').update(item.text).digest('hex');
          return true;
        }
        if (item.filePath && fs.existsSync(item.filePath)) {
          if (item.category === 'images' && this.nativeImage) {
            const img = this.nativeImage.createFromPath(item.filePath);
            if (img && !img.isEmpty()) {
              this.clipboard.writeImage(img);
              return true;
            }
          }
          this.clipboard.writeText(item.filePath);
          this.lastTextHash = crypto.createHash('sha1').update(item.filePath).digest('hex');
          return true;
        }
      } catch {
        this.skipNextCapture = false;
      }
      return false;
    }

    openItem(id) {
      const item = this.items.find((x) => x.id === id);
      if (!item || !this.shell) return false;
      if (item.kind === 'link' && item.text) {
        this.shell.openExternal(item.text);
        return true;
      }
      if (item.filePath && fs.existsSync(item.filePath)) {
        this.shell.openPath(item.filePath);
        return true;
      }
      return false;
    }

    revealItem(id) {
      const item = this.items.find((x) => x.id === id);
      if (!item || !item.filePath || !fs.existsSync(item.filePath) || !this.shell) return false;
      this.shell.showItemInFolder(item.filePath);
      return true;
    }

    removeItem(id) {
      const prevLen = this.items.length;
      this.items = this.items.filter((x) => x.id !== id);
      if (this.items.length !== prevLen) {
        this._emitChanged();
        return true;
      }
      return false;
    }

    clear(category = 'all') {
      if (!category || category === 'all') {
        this.items = [];
      } else if (category === 'media_files') {
        this.items = this.items.filter((x) => x.category === 'links' || x.category === 'text');
      } else {
        this.items = this.items.filter((x) => x.category !== category);
      }
      this._emitChanged();
      return true;
    }

  async pickFiles(parentWindow = null) {
      if (!this.dialog) return [];
      const res = await this.dialog.showOpenDialog(parentWindow || undefined, {
        title: 'Add Files to Island Shelf',
        properties: ['openFile', 'multiSelections'],
      });
      if (res.canceled || !Array.isArray(res.filePaths)) return [];
      const added = [];
      for (const fp of res.filePaths) {
        const item = this.addFile(fp, 'picker');
        if (item) added.push(item);
      }
      return added;
    }
  }

module.exports = { ClipboardShelfService, classifyExtension, formatBytes };
