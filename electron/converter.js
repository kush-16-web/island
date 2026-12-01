'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const IMAGE_INPUTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.tiff', '.tif', '.bmp', '.svg']);
const AUDIO_INPUTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.wma']);
const VIDEO_INPUTS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.wmv', '.flv']);

const IMAGE_TARGETS = ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'tiff'];
const AUDIO_TARGETS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'];
const VIDEO_TARGETS = ['mp4', 'webm', 'gif', 'mp3', 'wav'];

function detectMediaType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (IMAGE_INPUTS.has(ext)) return 'image';
  if (AUDIO_INPUTS.has(ext)) return 'audio';
  if (VIDEO_INPUTS.has(ext)) return 'video';
  return 'unsupported';
}

function getSupportedTargets(filePath) {
  const kind = detectMediaType(filePath);
  if (kind === 'image') return IMAGE_TARGETS;
  if (kind === 'audio') return AUDIO_TARGETS;
  if (kind === 'video') return VIDEO_TARGETS;
  return [];
}

function buildUniqueOutputPath(inputPath, targetExt, outputDir = null) {
  const ext = `.${String(targetExt || '').replace(/^\./, '').toLowerCase()}`;
  const dir = outputDir || path.dirname(inputPath);
  fs.mkdirSync(dir, { recursive: true });
  const base = path.basename(inputPath, path.extname(inputPath));
  let candidate = path.join(dir, `${base}_converted${ext}`);
  let n = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}_converted_${n}${ext}`);
    n += 1;
  }
  return candidate;
}

/**
 * Wraps a 256x256 PNG buffer into a standard Windows .ico container.
 */
function wrapPngAsIco(pngBuffer, width = 256, height = 256) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // image type = ICO
  header.writeUInt16LE(1, 4); // image count = 1

  const entry = Buffer.alloc(16);
  entry.writeUInt8(width >= 256 ? 0 : width, 0);
  entry.writeUInt8(height >= 256 ? 0 : height, 1);
  entry.writeUInt8(0, 2); // color palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngBuffer.length, 8);
  entry.writeUInt32LE(22, 12); // offset = 6 + 16

  return Buffer.concat([header, entry, pngBuffer]);
}

async function convertImage({ inputPath, targetFormat, quality = 88, maxWidth = 0, outputPath }) {
  const sharp = require('sharp');
  const fmt = String(targetFormat || 'png').toLowerCase().trim();
  const q = Math.max(10, Math.min(100, Number(quality) || 88));

  let pipeline = sharp(inputPath, { animated: fmt === 'gif' || fmt === 'webp' }).rotate();
  const widthLimit = Number(maxWidth) || 0;
  if (widthLimit > 0) {
    pipeline = pipeline.resize({ width: widthLimit, withoutEnlargement: true });
  }

  if (fmt === 'ico') {
    const pngBuf = await sharp(inputPath)
      .rotate()
      .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    fs.writeFileSync(outputPath, wrapPngAsIco(pngBuf, 256, 256));
    return { ok: true, outputPath, sizeBytes: fs.statSync(outputPath).size };
  }

  switch (fmt) {
    case 'jpg':
    case 'jpeg':
      pipeline = pipeline.flatten({ background: { r: 255, g: 255, b: 255 } }).jpeg({ quality: q, mozjpeg: true });
      break;
    case 'png':
      pipeline = pipeline.png({ compressionLevel: 9, palette: q < 80, quality: q });
      break;
    case 'webp':
      pipeline = pipeline.webp({ quality: q });
      break;
    case 'avif':
      pipeline = pipeline.avif({ quality: Math.min(90, q) });
      break;
    case 'gif':
      pipeline = pipeline.gif();
      break;
    case 'tiff':
      pipeline = pipeline.tiff({ quality: q });
      break;
    default:
      throw new Error(`Unsupported image target format: ${fmt}`);
  }

  await pipeline.toFile(outputPath);
  return { ok: true, outputPath, sizeBytes: fs.statSync(outputPath).size };
}

function resolveFfmpegPath() {
  try {
    let bin = require('@ffmpeg-installer/ffmpeg').path;
    if (bin && bin.includes('app.asar')) {
      bin = bin.replace('app.asar', 'app.asar.unpacked');
    }
    return bin;
  } catch {
    return 'ffmpeg';
  }
}

function buildFfmpegArgs(inputPath, outputPath, targetFormat, quality = 88) {
  const fmt = String(targetFormat || 'mp3').toLowerCase().trim();
  const q = Math.max(10, Math.min(100, Number(quality) || 88));
  const args = ['-y', '-i', inputPath, '-progress', 'pipe:1', '-nostats'];

  if (fmt === 'mp3') {
    const kbps = q >= 85 ? '320k' : q >= 60 ? '192k' : '128k';
    args.push('-vn', '-acodec', 'libmp3lame', '-b:a', kbps);
  } else if (fmt === 'wav') {
    args.push('-vn', '-acodec', 'pcm_s16le');
  } else if (fmt === 'flac') {
    args.push('-vn', '-acodec', 'flac');
  } else if (fmt === 'ogg') {
    args.push('-vn', '-acodec', 'libvorbis', '-q:a', q >= 80 ? '6' : '4');
  } else if (fmt === 'm4a' || fmt === 'aac') {
    const kbps = q >= 85 ? '256k' : '192k';
    args.push('-vn', '-acodec', 'aac', '-b:a', kbps);
  } else if (fmt === 'mp4') {
    const crf = q >= 85 ? '20' : q >= 60 ? '24' : '28';
    args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', crf, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k');
  } else if (fmt === 'webm') {
    const crf = q >= 85 ? '26' : '32';
    args.push('-c:v', 'libvpx-vp9', '-crf', crf, '-b:v', '0', '-c:a', 'libopus');
  } else if (fmt === 'gif') {
    args.push('-vf', 'fps=15,scale=480:-1:flags=lanczos', '-loop', '0');
  } else {
    throw new Error(`Unsupported media target format: ${fmt}`);
  }

  args.push(outputPath);
  return args;
}

function parseDurationUsFromStderr(chunk) {
  const m = String(chunk || '').match(/Duration:\s*(\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
  if (!m) return 0;
  const hrs = Number(m[1]);
  const mins = Number(m[2]);
  const secs = Number(m[3]);
  const cs = Number(m[4]);
  return ((hrs * 3600 + mins * 60 + secs) * 1000 + cs * 10) * 1000;
}

function convertWithFfmpeg({ inputPath, targetFormat, quality = 88, outputPath, onProgress }) {
  return new Promise((resolve, reject) => {
    const ffmpegBin = resolveFfmpegPath();
    if (!ffmpegBin || !fs.existsSync(ffmpegBin)) {
      reject(new Error('FFmpeg binary not available'));
      return;
    }

    const args = buildFfmpegArgs(inputPath, outputPath, targetFormat, quality);
    const child = spawn(ffmpegBin, args, { windowsHide: true });

    let totalDurationUs = 0;
    let stderrTail = '';

    child.stderr.on('data', (chunk) => {
      const txt = chunk.toString();
      stderrTail = (stderrTail + txt).slice(-2000);
      if (!totalDurationUs) {
        const parsed = parseDurationUsFromStderr(txt);
        if (parsed > 0) totalDurationUs = parsed;
      }
    });

    child.stdout.on('data', (chunk) => {
      if (typeof onProgress !== 'function') return;
      const lines = chunk.toString().split(/\r?\n/);
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const outUs = Number(line.split('=')[1]) || 0;
          if (totalDurationUs > 0) {
            const pct = Math.max(1, Math.min(99, Math.round((outUs / totalDurationUs) * 100)));
            onProgress(pct);
          }
        } else if (line === 'progress=end') {
          onProgress(100);
        }
      }
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve({ ok: true, outputPath, sizeBytes: fs.statSync(outputPath).size });
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-300)}`));
      }
    });
  });
}

async function convertFile({ inputPath, targetFormat, quality = 88, maxWidth = 0, outputDir = null, onProgress = null }) {
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error('Input file not found');
  }
  const kind = detectMediaType(inputPath);
  if (kind === 'unsupported') {
    throw new Error(`Unsupported input file type: ${path.extname(inputPath)}`);
  }
  const allowed = getSupportedTargets(inputPath);
  const fmt = String(targetFormat || '').toLowerCase().trim();
  if (!allowed.includes(fmt)) {
    throw new Error(`Cannot convert ${kind} to .${fmt}`);
  }

  const outputPath = buildUniqueOutputPath(inputPath, fmt, outputDir);
  if (typeof onProgress === 'function') onProgress(5);

  if (kind === 'image') {
    const res = await convertImage({ inputPath, targetFormat: fmt, quality, maxWidth, outputPath });
    if (typeof onProgress === 'function') onProgress(100);
    return { ...res, kind, targetFormat: fmt };
  }

  const res = await convertWithFfmpeg({ inputPath, targetFormat: fmt, quality, outputPath, onProgress });
  return { ...res, kind, targetFormat: fmt };
}

module.exports = {
  detectMediaType,
  getSupportedTargets,
  buildUniqueOutputPath,
  convertFile,
  wrapPngAsIco,
};
