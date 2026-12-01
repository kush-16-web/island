'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class OriginalsVault {
  constructor(userDataDir) {
    this.originalsDir = path.join(userDataDir, 'originals');
    this.manifestPath = path.join(userDataDir, 'originals-manifest.json');
    this.entries = {};
    this._load();
  }

  _load() {
    try {
      fs.mkdirSync(this.originalsDir, { recursive: true });
      if (fs.existsSync(this.manifestPath)) {
        const raw = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8'));
        if (raw && typeof raw === 'object') this.entries = raw;
      }
    } catch {
      this.entries = {};
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.manifestPath), { recursive: true });
      fs.writeFileSync(this.manifestPath, JSON.stringify(this.entries, null, 2), 'utf8');
    } catch {}
  }

  _key(targetPath) {
    return path.resolve(String(targetPath || '')).toLowerCase();
  }

  hasOriginal(targetPath) {
    if (!targetPath) return false;
    const entry = this.entries[this._key(targetPath)];
    return Boolean(entry?.backupPath && fs.existsSync(entry.backupPath));
  }

  ensureBackup(targetPath) {
    const resolved = path.resolve(String(targetPath || ''));
    if (!resolved || !fs.existsSync(resolved)) return null;
    const k = this._key(resolved);
    if (this.entries[k]?.backupPath && fs.existsSync(this.entries[k].backupPath)) {
      return this.entries[k].backupPath;
    }

    fs.mkdirSync(this.originalsDir, { recursive: true });
    const hash = crypto.createHash('sha1').update(k).digest('hex').slice(0, 14);
    const ext = path.extname(resolved);
    const backupPath = path.join(this.originalsDir, `${hash}_${Date.now()}${ext}`);
    fs.copyFileSync(resolved, backupPath);

    this.entries[k] = {
      targetPath: resolved,
      backupPath,
      savedAt: Date.now(),
    };
    this._save();
    return backupPath;
  }

  revert(targetPath) {
    const resolved = path.resolve(String(targetPath || ''));
    const k = this._key(resolved);
    const entry = this.entries[k];
    if (!entry?.backupPath || !fs.existsSync(entry.backupPath)) {
      throw new Error('No original backup available to revert');
    }
    fs.copyFileSync(entry.backupPath, resolved);
    try { fs.unlinkSync(entry.backupPath); } catch {}
    delete this.entries[k];
    this._save();
    return { ok: true, filePath: resolved };
  }
}

module.exports = { OriginalsVault };
