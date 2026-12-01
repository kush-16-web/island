'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { EventEmitter } = require('events');

function getLocalLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isV4 = net.family === 'IPv4' || net.family === 4;
      if (isV4 && !net.internal && net.address) {
        const lower = name.toLowerCase();
        // Deprioritize virtual adapters (vEthernet / WSL / VMware / VirtualBox)
        const isVirtual = /vethernet|wsl|virtual|vmware|vbox|hyper-v|docker/i.test(lower);
        candidates.push({ address: net.address, priority: isVirtual ? 2 : 1 });
      }
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0]?.address || '127.0.0.1';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

class LanShareServer extends EventEmitter {
  constructor() {
    super();
    this.server = null;
    this.activeShare = null;
  }

  getStatus() {
    return this.activeShare ? { ...this.activeShare } : null;
  }

  async startShare(filePath) {
    const resolved = path.resolve(String(filePath || ''));
    if (!resolved || !fs.existsSync(resolved)) {
      throw new Error('File does not exist');
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error('Only single files are supported');
    }

    await this.stopShare();

    const token = crypto.randomBytes(5).toString('hex');
    const fileName = path.basename(resolved);
    const fileSize = stat.size;

    const server = http.createServer((req, res) => {
      const reqUrl = String(req.url || '');
      const cleanPath = reqUrl.split('?')[0];

      if (cleanPath === `/s/${token}`) {
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(fileName)} — Island Quick Share</title>
<style>
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #070709; color: #f4f4f6; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; box-sizing: border-box; }
  .card { width: 100%; max-width: 390px; background: rgba(24,25,30,0.92); border: 1px solid rgba(255,255,255,0.12); border-radius: 26px; padding: 28px 24px; text-align: center; box-shadow: 0 24px 60px rgba(0,0,0,0.65); }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px; background: #000; border: 1px solid rgba(255,255,255,0.12); font-size: 12px; color: rgba(255,255,255,0.78); margin-bottom: 18px; }
  .name { font-size: 18px; font-weight: 650; word-break: break-word; margin: 0 0 6px; }
  .size { font-size: 13px; color: rgba(255,255,255,0.55); margin: 0 0 22px; }
  .btn { display: block; width: 100%; box-sizing: border-box; padding: 14px 18px; border-radius: 14px; background: #ffffff; color: #09090b; font-size: 15px; font-weight: 650; text-decoration: none; }
  .sub { margin-top: 14px; font-size: 11.5px; color: rgba(255,255,255,0.42); }
</style>
</head>
<body>
  <div class="card">
    <div class="pill">Island Quick Share · Same Wi-Fi</div>
    <h1 class="name">${escapeHtml(fileName)}</h1>
    <p class="size">${escapeHtml(formatSize(fileSize))}</p>
    <a class="btn" href="/d/${token}" download="${escapeHtml(fileName)}">Download File</a>
    <p class="sub">Direct local Wi-Fi transfer · Zero cloud upload</p>
  </div>
</body>
</html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (cleanPath === `/d/${token}`) {
        if (!fs.existsSync(resolved)) {
          res.writeHead(404);
          res.end('File no longer available');
          return;
        }
        const currentSize = fs.statSync(resolved).size;
        const encodedName = encodeURIComponent(fileName);
        const range = req.headers.range;

        if (this.activeShare) {
          this.activeShare.downloads += 1;
          this.emit('status', this.getStatus());
        }

        if (range) {
          const match = range.match(/bytes=(\d+)-(\d*)/);
          if (match) {
            const start = Number(match[1]);
            const end = match[2] ? Math.min(currentSize - 1, Number(match[2])) : currentSize - 1;
            if (start < currentSize && start <= end) {
              res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${currentSize}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': end - start + 1,
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
              });
              fs.createReadStream(resolved, { start, end }).pipe(res);
              return;
            }
          }
        }

        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': currentSize,
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
        });
        fs.createReadStream(resolved).pipe(res);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Island Quick Share: Invalid or expired link.');
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '0.0.0.0', () => resolve());
    });

    const address = server.address();
    const port = address && address.port;
    const lanIp = getLocalLanIp();
    const shareUrl = `http://${lanIp}:${port}/s/${token}`;

    const QRCode = require('qrcode');
    const qrDataUrl = await QRCode.toDataURL(shareUrl, {
      margin: 1,
      width: 220,
      color: { dark: '#ffffff', light: '#00000000' },
    });

    this.server = server;
    this.activeShare = {
      active: true,
      filePath: resolved,
      fileName,
      fileSize,
      sizeLabel: formatSize(fileSize),
      url: shareUrl,
      qrDataUrl,
      downloads: 0,
      startedAt: Date.now(),
    };
    this.emit('status', this.getStatus());
    return this.getStatus();
  }

  async stopShare() {
    if (this.server) {
      const s = this.server;
      this.server = null;
      await new Promise((resolve) => s.close(() => resolve()));
    }
    if (this.activeShare) {
      this.activeShare = null;
      this.emit('status', null);
    }
    return true;
  }
}

module.exports = { LanShareServer, getLocalLanIp };
