'use strict';

const { execFile } = require('child_process');
const path = require('path');

function clampPercent(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

class SystemControlsService {
  constructor() {
    this.scriptPath = path.join(__dirname, 'ps', 'system-controls.ps1');
    this._brightnessTimer = null;
    this._volumeTimer = null;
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
    return this._exec(['status'], 5000);
  }

  setBrightness(level) {
    const pct = clampPercent(level);
    return this._exec(['set-brightness', String(pct)], 3000);
  }

  setVolume(level) {
    const pct = clampPercent(level);
    return this._exec(['set-volume', String(pct)], 3000);
  }

  toggleMute() {
    return this._exec(['toggle-mute'], 3000);
  }

  toggleWifi() {
    return this._exec(['toggle-wifi'], 5000);
  }

  toggleBluetooth() {
    return this._exec(['toggle-bluetooth'], 5000);
  }
}

module.exports = { SystemControlsService, clampPercent };
