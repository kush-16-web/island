'use strict';

const { execFile, spawn } = require('child_process');
const path = require('path');

function clampPercent(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

class SystemControlsService {
  constructor() {
    this.scriptPath = path.join(__dirname, 'ps', 'system-controls.ps1');
    this._daemon = null;
    this._stdoutBuf = '';
    this._reqId = 1;
    this._pending = new Map();
  }

  _ensureDaemon() {
    if (this._daemon && !this._daemon.killed) return this._daemon;
    try {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath, 'daemon'],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
      );
      this._stdoutBuf = '';
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        this._stdoutBuf += chunk;
        let idx;
        while ((idx = this._stdoutBuf.indexOf('\n')) >= 0) {
          const line = this._stdoutBuf.slice(0, idx).trim();
          this._stdoutBuf = this._stdoutBuf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            const entry = this._pending.get(msg.id);
            if (entry) {
              clearTimeout(entry.timer);
              this._pending.delete(msg.id);
              entry.resolve(msg.res || { ok: false });
            }
          } catch {}
        }
      });
      proc.on('exit', () => {
        if (this._daemon === proc) this._daemon = null;
        for (const [, entry] of this._pending) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: 'Control worker restarted' });
        }
        this._pending.clear();
      });
      this._daemon = proc;
      return proc;
    } catch {
      return null;
    }
  }

  _sendDaemon(action, value = '', timeout = 4000) {
    const proc = this._ensureDaemon();
    if (!proc || !proc.stdin || proc.stdin.destroyed) {
      return this._exec(value !== '' ? [action, String(value)] : [action], timeout);
    }
    return new Promise((resolve) => {
      const id = this._reqId++;
      const timer = setTimeout(() => {
        this._pending.delete(id);
        resolve({ ok: false, error: 'Control command timed out' });
      }, timeout);
      this._pending.set(id, { resolve, timer });
      try {
        proc.stdin.write(`${JSON.stringify({ id, action, value: String(value) })}\n`);
      } catch {
        clearTimeout(timer);
        this._pending.delete(id);
        resolve({ ok: false, error: 'Failed to write to control worker' });
      }
    });
  }

  _exec(args, timeout = 4500) {
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath, ...args],
        { timeout, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({ ok: false, error: err?.message || 'Control command failed' });
            return;
          }
          try {
            resolve(JSON.parse(String(stdout).trim()));
          } catch {
            resolve({ ok: false, error: 'Invalid control response' });
          }
        }
      );
    });
  }

  getStatus() {
    return this._sendDaemon('status', '', 8000);
  }

  setBrightness(level) {
    const pct = clampPercent(level);
    return this._sendDaemon('set-brightness', String(pct), 2500);
  }

  setVolume(level) {
    const pct = clampPercent(level);
    return this._sendDaemon('set-volume', String(pct), 2500);
  }

  toggleMute() {
    return this._sendDaemon('toggle-mute', '', 2500);
  }

  toggleWifi() {
    return this._sendDaemon('toggle-wifi', '', 5000);
  }

  toggleBluetooth() {
    return this._sendDaemon('toggle-bluetooth', '', 5000);
  }

  openQuickSettings() {
    return this._sendDaemon('open-quick-settings', '', 1500);
  }
}

module.exports = { SystemControlsService, clampPercent };
