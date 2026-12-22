'use strict';

const { spawn } = require('child_process');
const path = require('path');

class OsdMonitorService {
  constructor() {
    this.scriptPath = path.join(__dirname, 'ps', 'osd-monitor.ps1');
    this._proc = null;
    this._buf = '';
    this._onUpdate = null;
    this._stopping = false;
  }

  start(onUpdate) {
    this._onUpdate = onUpdate;
    if (process.platform !== 'win32') return;
    if (this._proc && !this._proc.killed) return;
    this._stopping = false;

    try {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.scriptPath, '-ParentPid', String(process.pid)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this._buf = '';
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (errChunk) => {
        const msg = String(errChunk || '').trim();
        if (msg) console.error('[osd-monitor]', msg);
      });
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        this._buf += chunk;
        let idx;
        while ((idx = this._buf.indexOf('\n')) >= 0) {
          const line = this._buf.slice(0, idx).trim();
          this._buf = this._buf.slice(idx + 1);
          if (!line) continue;
          try {
            const payload = JSON.parse(line);
            if (payload && (payload.type === 'volume' || payload.type === 'brightness')) {
              this._onUpdate?.(payload);
            }
          } catch {}
        }
      });
      proc.on('exit', () => {
        if (this._proc === proc) this._proc = null;
      });
      this._proc = proc;
    } catch {}
  }

  stop() {
    this._stopping = true;
    const proc = this._proc;
    this._proc = null;
    if (proc && !proc.killed) {
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write('quit\n');
          proc.stdin.end();
        }
      } catch {}
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill();
        } catch {}
      }, 600).unref?.();
    }
  }
}

module.exports = new OsdMonitorService();
