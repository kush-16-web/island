'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');

const YTDLP_RELEASE_URL = process.platform === 'win32'
  ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
  : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

function formatBytesLabel(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (!s) return '';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatAspectRatio(w, h) {
  const width = Number(w) || 0;
  const height = Number(h) || 0;
  if (!width || !height) return '';
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(ratio - 9 / 16) < 0.06) return '9:16';
  if (Math.abs(ratio - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(ratio - 1) < 0.05) return '1:1';
  if (Math.abs(ratio - 21 / 9) < 0.12) return '21:9';
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return `${ratio.toFixed(2)}:1`;
}

function resolveFfmpegPath() {
  try {
    let bin = require('@ffmpeg-installer/ffmpeg').path;
    if (bin && bin.includes('app.asar')) {
      bin = bin.replace('app.asar', 'app.asar.unpacked');
    }
    return bin;
  } catch {
    return null;
  }
}

function formatDownloaderError(rawMessage) {
  const txt = String(rawMessage || '')
    .replace(/^Error invoking remote method\s+'[^']+'\s*:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
  if (/Unsupported URL/i.test(txt)) {
    return 'This site hides its player or uses an embedded stream. Paste a direct .mp4 / .m3u8 link, or a YouTube, Reels, X, or Reddit URL.';
  }
  if (/DRM|Widevine|protected/i.test(txt)) {
    return 'This video uses DRM protection and cannot be downloaded.';
  }
  if (/Private video|Sign in|403|Forbidden|members-only/i.test(txt)) {
    return 'This video is private, login-gated, or blocked by the site.';
  }
  if (/Video unavailable|not available|404/i.test(txt)) {
    return 'Video is unavailable or removed.';
  }
  return txt.replace(/^ERROR:\s*/i, '') || 'Could not download from this link.';
}

function validateHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Enter a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// links are supported');
  }
  return parsed.toString();
}

function resolveQualityTitle(height) {
  if (height >= 2000) return `${height}p 4K`;
  if (height >= 1400) return `${height}p 2K`;
  if (height >= 720) return `${height}p HD`;
  return `${height}p`;
}

function curateFormats(info = {}) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  let bestAudioBytes = 0;
  for (const f of formats) {
    if (f && f.vcodec === 'none' && f.acodec && f.acodec !== 'none') {
      const sz = Number(f.filesize || f.filesize_approx || 0);
      if (sz > bestAudioBytes) bestAudioBytes = sz;
    }
  }

  const byHeight = new Map();
  for (const f of formats) {
    if (!f || !f.vcodec || f.vcodec === 'none') continue;
    const h = Number(f.height) || 0;
    if (h < 144) continue;
    const w = Number(f.width) || 0;
    const sz = Number(f.filesize || f.filesize_approx || 0);
    const fps = Math.round(Number(f.fps) || 0);
    const prev = byHeight.get(h);
    const score = (f.ext === 'mp4' ? 10 : 0) + (Number(f.tbr) || 0) * 0.001;
    if (!prev || score > prev._score) {
      byHeight.set(h, {
        _score: score,
        height: h,
        width: w,
        fps,
        bytes: sz > 0 && f.acodec === 'none' ? sz + bestAudioBytes : sz,
      });
    }
  }

  const heights = Array.from(byHeight.values())
    .sort((a, b) => b.height - a.height)
    .slice(0, 5);

  const options = [];
  for (const item of heights) {
    const aspect = formatAspectRatio(item.width, item.height);
    const resStr = item.width && item.height ? `${item.width}×${item.height}` : `${item.height}p`;
    options.push({
      id: `v_${item.height}`,
      mode: 'video',
      ext: 'mp4',
      label: resolveQualityTitle(item.height),
      shortLabel: `${item.height}p`,
      height: item.height,
      width: item.width,
      fps: item.fps,
      aspect,
      resStr,
      sizeLabel: formatBytesLabel(item.bytes) || 'Auto',
      formatExpr: `bv*[height<=${item.height}][vcodec^=avc]+ba[ext=m4a]/bv*[height<=${item.height}][ext=mp4]+ba[ext=m4a]/b[height<=${item.height}][ext=mp4]/bv*[height<=${item.height}]+ba/b`,
    });
  }

  if (options.length === 0) {
    const fallbackAspect = formatAspectRatio(info.width, info.height);
    options.push({
      id: 'v_best',
      mode: 'video',
      ext: 'mp4',
      label: 'Best Video (MP4)',
      shortLabel: 'Best MP4',
      height: Number(info.height) || 0,
      width: Number(info.width) || 0,
      fps: Math.round(Number(info.fps) || 0),
      aspect: fallbackAspect,
      resStr: info.width && info.height ? `${info.width}×${info.height}` : 'Auto',
      sizeLabel: formatBytesLabel(info.filesize || info.filesize_approx) || 'Auto',
      formatExpr: 'bv*[vcodec^=avc]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
    });
  }

  options.push(
    {
      id: 'a_mp3',
      mode: 'audio',
      ext: 'mp3',
      label: 'Audio · MP3',
      shortLabel: 'MP3',
      aspect: '',
      resStr: '320 kbps',
      sizeLabel: formatBytesLabel(bestAudioBytes) || 'Audio',
      formatExpr: 'ba/b',
    },
    {
      id: 'a_m4a',
      mode: 'audio',
      ext: 'm4a',
      label: 'Audio · M4A',
      shortLabel: 'M4A',
      aspect: '',
      resStr: 'AAC',
      sizeLabel: formatBytesLabel(bestAudioBytes) || 'Audio',
      formatExpr: 'ba/b',
    }
  );

  return options;
}

function parseProgressLine(line) {
  const txt = String(line || '').trim();
  if (!txt) return null;
  const dlMatch = txt.match(/\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?(\S+)(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i);
  if (dlMatch) {
    return {
      phase: 'downloading',
      progress: Math.max(0, Math.min(99, Math.round(Number(dlMatch[1]) || 0))),
      totalSize: dlMatch[2] || '',
      speed: dlMatch[3] || '',
      eta: dlMatch[4] || '',
    };
  }
  if (/^\[(?:Merger|ExtractAudio|VideoConvertor|Fixup)/i.test(txt)) {
    return { phase: 'merging', progress: 98, speed: '', eta: '' };
  }
  return null;
}

function downloadHttpsWithRedirects(url, destPath, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) {
      reject(new Error('Could not initialize video engine (too many redirects)'));
      return;
    }
    const req = https.get(url, { headers: { 'User-Agent': 'Island-Desktop/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        downloadHttpsWithRedirects(nextUrl, destPath, onProgress, redirects + 1).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Could not initialize video engine (HTTP ${res.statusCode})`));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      let received = 0;
      const tmpPath = `${destPath}.tmp`;
      const out = fs.createWriteStream(tmpPath);

      res.on('data', (chunk) => {
        received += chunk.length;
        if (total > 0 && typeof onProgress === 'function') {
          onProgress(Math.min(99, Math.round((received / total) * 100)));
        }
      });
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          try {
            if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
            fs.renameSync(tmpPath, destPath);
            if (process.platform !== 'win32') fs.chmodSync(destPath, 0o755);
            resolve(destPath);
          } catch (err) {
            reject(err);
          }
        });
      });
      out.on('error', (err) => reject(err));
    });
    req.on('error', (err) => reject(err));
  });
}

async function probeEmbeddedStream(pageUrl) {
  let electron;
  try {
    electron = require('electron');
  } catch {
    return null;
  }
  const { BrowserWindow, session } = electron || {};
  if (!BrowserWindow || !session) return null;

  const probeSession = session.fromPartition(`stream-probe-${Date.now()}`, { cache: false });
  const candidates = [];
  const headersByUrl = new Map();

  const onBeforeSend = (details, callback) => {
    const u = String(details.url || '');
    if (/\.(?:m3u8|mp4|webm)(?:[?#]|$)/i.test(u) && !/doubleclick|googlesyndication|ads|analytics|tracking/i.test(u)) {
      const ref = details.requestHeaders?.Referer || details.requestHeaders?.referer || pageUrl;
      const ua = details.requestHeaders?.['User-Agent'] || details.requestHeaders?.['user-agent'] || '';
      headersByUrl.set(u, { referer: ref, userAgent: ua });
    }
    callback({ requestHeaders: details.requestHeaders });
  };

  const onHeaders = (details, callback) => {
    const u = String(details.url || '');
    const ct = String((details.responseHeaders?.['content-type'] || details.responseHeaders?.['Content-Type'] || [])[0] || '').toLowerCase();
    const isPlaylist = /\.m3u8(?:[?#]|$)/i.test(u) || ct.includes('mpegurl');
    const isVideo = /\.(?:mp4|webm)(?:[?#]|$)/i.test(u) || ct.startsWith('video/');
    if ((isPlaylist || isVideo) && !/doubleclick|googlesyndication|ads|analytics|tracking/i.test(u)) {
      const hdr = headersByUrl.get(u) || { referer: pageUrl, userAgent: '' };
      candidates.push({
        streamUrl: u,
        isPlaylist,
        referer: hdr.referer,
        userAgent: hdr.userAgent,
      });
    }
    callback({ cancel: false });
  };

  probeSession.webRequest.onBeforeSendHeaders(onBeforeSend);
  probeSession.webRequest.onHeadersReceived(onHeaders);

  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    show: false,
    webPreferences: {
      session: probeSession,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  try {
    await win.loadURL(pageUrl);
    let title = '';
    try {
      title = String(win.webContents.getTitle() || '').trim();
    } catch {}
    if (/just a moment|verify you are human|attention required|captcha/i.test(title)) {
      throw new Error('This site requires browser verification or uses protected playback.');
    }

    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      if (candidates.some((c) => c.isPlaylist)) {
        await new Promise((r) => setTimeout(r, 450));
        break;
      }
      if (candidates.length > 0 && Date.now() > deadline - 5500) break;
      await new Promise((r) => setTimeout(r, 350));
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => Number(b.isPlaylist) - Number(a.isPlaylist));
    return { ...candidates[0], pageTitle: title };
  } finally {
    try { probeSession.webRequest.onBeforeSendHeaders(null); } catch {}
    try { probeSession.webRequest.onHeadersReceived(null); } catch {}
    try { if (!win.isDestroyed()) win.destroy(); } catch {}
  }
}

class VideoDownloaderService {
  constructor({ userDataDir, downloadsDir }) {
    this.userDataDir = userDataDir;
    this.downloadsDir = path.join(downloadsDir, 'Island Downloads');
    this.binPath = path.join(userDataDir, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
    this.activeChild = null;
    this.ensurePromise = null;
  }

  hasBinary() {
    return fs.existsSync(this.binPath);
  }

  getStatus() {
    return {
      ready: this.hasBinary(),
      busy: Boolean(this.activeChild),
      downloadsDir: this.downloadsDir,
    };
  }

  async ensureBinary(onSetupProgress = null) {
    if (this.hasBinary()) return this.binPath;
    if (this.ensurePromise) return this.ensurePromise;

    fs.mkdirSync(path.dirname(this.binPath), { recursive: true });
    this.ensurePromise = downloadHttpsWithRedirects(YTDLP_RELEASE_URL, this.binPath, onSetupProgress)
      .finally(() => {
        this.ensurePromise = null;
      });
    return this.ensurePromise;
  }

  async runDumpJson(bin, targetUrl, extraArgs = []) {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, ['--dump-json', '--no-playlist', '--no-warnings', ...extraArgs, '--', targetUrl], {
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => { stdout += c.toString(); });
      child.stderr.on('data', (c) => { stderr += c.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0 && stdout.trim()) {
          resolve(stdout.trim());
        } else {
          const line = stderr.trim().split(/\r?\n/).filter((l) => !/^WARNING:/i.test(l)).pop();
          reject(new Error(line || 'Could not inspect this link'));
        }
      });
    });
  }

  async inspect(rawUrl, onProgress = null) {
    const cleanUrl = validateHttpUrl(rawUrl);
    const bin = await this.ensureBinary((pct) => onProgress?.({ phase: 'setup', progress: pct }));

    let rawJson = '';
    let resolvedUrl = cleanUrl;
    let referer = '';
    let userAgent = '';
    let pageTitle = '';

    try {
      rawJson = await this.runDumpJson(bin, cleanUrl);
    } catch (firstErr) {
      if (!/Unsupported URL/i.test(firstErr?.message || '')) {
        throw new Error(formatDownloaderError(firstErr.message));
      }
      onProgress?.({ phase: 'probe', progress: 0 });
      const probed = await probeEmbeddedStream(cleanUrl);
      if (!probed?.streamUrl) {
        throw new Error(formatDownloaderError(firstErr.message));
      }
      resolvedUrl = probed.streamUrl;
      referer = probed.referer || cleanUrl;
      userAgent = probed.userAgent || '';
      pageTitle = probed.pageTitle || '';

      const probeArgs = ['--referer', referer];
      if (userAgent) probeArgs.push('--user-agent', userAgent);
      try {
        rawJson = await this.runDumpJson(bin, resolvedUrl, probeArgs);
      } catch (probeErr) {
        throw new Error(formatDownloaderError(probeErr.message));
      }
    }

    const firstJsonLine = rawJson.split(/\r?\n/).find((l) => l.trim().startsWith('{')) || rawJson;
    const info = JSON.parse(firstJsonLine);
    const formats = curateFormats(info);
    const aspectRatio = formatAspectRatio(info.width, info.height) || formats[0]?.aspect || '';

    return {
      ok: true,
      url: resolvedUrl,
      referer,
      userAgent,
      title: pageTitle && (!info.title || /^master|index|playlist$/i.test(info.title)) ? pageTitle : (info.title || 'Video'),
      uploader: info.uploader || info.channel || info.extractor_key || new URL(cleanUrl).hostname.replace(/^www\./, ''),
      thumbnail: info.thumbnail || '',
      durationLabel: formatDuration(info.duration),
      aspectRatio,
      width: Number(info.width) || 0,
      height: Number(info.height) || 0,
      formats,
    };
  }

  async startDownload({ url, formatExpr, mode = 'video', ext = 'mp4', referer = '', userAgent = '' }, onProgress = null) {
    const cleanUrl = validateHttpUrl(url);
    const bin = await this.ensureBinary();
    fs.mkdirSync(this.downloadsDir, { recursive: true });

    if (this.activeChild) {
      throw new Error('Another download is already running');
    }

    const startedAt = Date.now();
    const ffmpegBin = resolveFfmpegPath();
    const outTemplate = path.join(this.downloadsDir, '%(title).90s.%(ext)s');
    const args = ['--encoding', 'utf-8', '--no-playlist', '--no-warnings', '--newline', '--progress', '--print', 'after_move:filepath'];

    if (ffmpegBin && fs.existsSync(ffmpegBin)) {
      args.push('--ffmpeg-location', ffmpegBin);
    }
    if (referer) args.push('--referer', referer);
    if (userAgent) args.push('--user-agent', userAgent);

    if (mode === 'audio') {
      const audioExt = ext === 'm4a' ? 'm4a' : 'mp3';
      args.push('-f', formatExpr || 'ba/b', '-x', '--audio-format', audioExt, '--audio-quality', '0');
    } else {
      args.push('-f', formatExpr || 'bv*+ba/b', '--merge-output-format', 'mp4');
    }

    args.push('-o', outTemplate, '--', cleanUrl);

    return new Promise((resolve, reject) => {
      this._cancelling = false;
      const child = spawn(bin, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      this.activeChild = child;

      let finalFilePath = '';
      let stdoutBuf = '';
      let stderrTail = '';

      child.stdout.on('data', (chunk) => {
        stdoutBuf += chunk.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim().replace(/^["']|["']$/g, '');
          if (!trimmed) continue;
          const prog = parseProgressLine(trimmed);
          if (prog) {
            onProgress?.(prog);
          } else if (path.isAbsolute(trimmed) && fs.existsSync(trimmed)) {
            finalFilePath = trimmed;
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
      });

      child.on('error', (err) => {
        this.activeChild = null;
        reject(err);
      });

      child.on('close', (code) => {
        const wasCancelled = this._cancelling;
        this._cancelling = false;
        this.activeChild = null;
        if (wasCancelled) {
          reject(new Error('Download cancelled'));
          return;
        }
        const rem = stdoutBuf.trim().replace(/^["']|["']$/g, '');
        if (!finalFilePath && rem && path.isAbsolute(rem) && fs.existsSync(rem)) {
          finalFilePath = rem;
        }
        if (code === 0 && (!finalFilePath || !fs.existsSync(finalFilePath))) {
          try {
            const recent = fs.readdirSync(this.downloadsDir)
              .filter((n) => !/\.(part|ytdl|temp|tmp)$/i.test(n))
              .map((n) => {
                const full = path.join(this.downloadsDir, n);
                const st = fs.statSync(full);
                return { full, st };
              })
              .filter((e) => e.st.isFile() && e.st.mtimeMs >= startedAt - 2000)
              .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
            if (recent[0]) finalFilePath = recent[0].full;
          } catch { }
        }
        if (code === 0 && finalFilePath && fs.existsSync(finalFilePath)) {
          onProgress?.({ phase: 'done', progress: 100, speed: '', eta: '' });
          resolve({
            ok: true,
            filePath: finalFilePath,
            fileName: path.basename(finalFilePath),
            sizeBytes: fs.statSync(finalFilePath).size,
          });
        } else {
          const line = stderrTail.trim().split(/\r?\n/).filter((l) => !/^WARNING:/i.test(l)).pop();
          reject(new Error(formatDownloaderError(line || `Download failed (code ${code})`)));
        }
      });
    });
  }

  cancel() {
    if (!this.activeChild) return false;
    this._cancelling = true;
    try {
      this.activeChild.kill();
    } catch { }
    this.activeChild = null;
    return true;
  }
}

module.exports = {
  VideoDownloaderService,
  curateFormats,
  parseProgressLine,
  formatAspectRatio,
  formatDuration,
  formatDownloaderError,
  validateHttpUrl,
};
