'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const IMAGE_INPUTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.tiff', '.tif', '.bmp', '.svg']);
const AUDIO_INPUTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.wma']);
const VIDEO_INPUTS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.wmv', '.flv']);

const IMAGE_TARGETS = ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'tiff'];
const AUDIO_TARGETS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'];
const VIDEO_TARGETS = ['mp4', 'webm', 'gif', 'mp3', 'wav', 'm4a', 'flac'];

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

function escapeXmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computePixelCropRect(imgWidth, imgHeight, crop, evenOnly = false) {
  if (!crop || !Number.isFinite(crop.w) || !Number.isFinite(crop.h)) return null;
  const cx = Math.max(0, Math.min(1, Number(crop.x) || 0));
  const cy = Math.max(0, Math.min(1, Number(crop.y) || 0));
  const cw = Math.max(0.05, Math.min(1 - cx, Number(crop.w) || 1));
  const ch = Math.max(0.05, Math.min(1 - cy, Number(crop.h) || 1));
  if (cx <= 0.002 && cy <= 0.002 && cw >= 0.996 && ch >= 0.996) return null;

  let left = Math.max(0, Math.round(cx * imgWidth));
  let top = Math.max(0, Math.round(cy * imgHeight));
  let width = Math.max(8, Math.min(imgWidth - left, Math.round(cw * imgWidth)));
  let height = Math.max(8, Math.min(imgHeight - top, Math.round(ch * imgHeight)));

  if (evenOnly) {
    width = Math.max(2, Math.floor(width / 2) * 2);
    height = Math.max(2, Math.floor(height / 2) * 2);
  }
  return { left, top, width, height };
}

let bgPipelinePromise = null;
async function loadBgRemovalPipeline(cacheDir) {
  if (bgPipelinePromise) return bgPipelinePromise;
  bgPipelinePromise = (async () => {
    const sharp = require('sharp');
    const tf = await import('@huggingface/transformers');
    if (cacheDir) {
      tf.env.cacheDir = cacheDir;
      tf.env.allowLocalModels = true;
    }

    // Patch RawImage.prototype.resize globally so neither input images nor internal
    // pipeline masks ever invoke @huggingface/transformers's conflicting nested sharp DLL.
    tf.RawImage.prototype.resize = async function patchedResize(width, height) {
      const w = Math.max(1, Math.round(width));
      const h = Math.max(1, Math.round(height));
      if (this.width === w && this.height === h) return this;
        let pipeline = sharp(Buffer.from(this.data), {
          raw: { width: this.width, height: this.height, channels: this.channels },
      }).resize(w, h, { fit: 'fill' });
      if (this.channels === 1) {
        pipeline = pipeline.toColourspace('b-w');
      }
      const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
      return new tf.RawImage(new Uint8ClampedArray(data), info.width, info.height, info.channels);
    };

    const candidates = ['briaai/RMBG-2.0', 'onnx-community/BiRefNet', 'briaai/RMBG-1.4'];
    let lastErr = null;
    for (const modelId of candidates) {
      try {
        const segmenter = await tf.pipeline('background-removal', modelId, {
          dtype: 'fp32',
        });
        return { tf, mode: 'pipeline', segmenter, modelId };
      } catch (err) {
        lastErr = err;
      }
    }
    // Fallback to explicit AutoModel + AutoProcessor for RMBG-1.4
    try {
      const model = await tf.AutoModel.from_pretrained('briaai/RMBG-1.4', {
        config: { model_type: 'custom' },
      });
      const processor = await tf.AutoProcessor.from_pretrained('briaai/RMBG-1.4', {
        config: {
          do_normalize: true,
          do_pad: false,
          do_rescale: true,
          do_resize: true,
          image_mean: [0.5, 0.5, 0.5],
          feature_extractor_type: 'ImageFeatureExtractor',
          image_std: [1, 1, 1],
          resample: 2,
          rescale_factor: 0.00392156862745098,
          size: { width: 1024, height: 1024 },
        },
      });
      return { tf, mode: 'manual', model, processor, modelId: 'briaai/RMBG-1.4' };
    } catch (err) {
      throw lastErr || err;
    }
  })().catch((err) => {
    bgPipelinePromise = null;
    throw err;
  });
  return bgPipelinePromise;
}

function wrapRawImage(tf, sharp, data, width, height, channels) {
  const rawImg = new tf.RawImage(
    data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data),
    width,
    height,
    channels
  );
  rawImg.resize = async (targetW, targetH) => {
    const w = Math.max(1, Math.round(targetW));
    const h = Math.max(1, Math.round(targetH));
    if (rawImg.width === w && rawImg.height === h) return rawImg;
    const resized = await sharp(Buffer.from(rawImg.data), {
      raw: { width: rawImg.width, height: rawImg.height, channels: rawImg.channels },
    })
      .resize(w, h, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });
    return wrapRawImage(tf, sharp, resized.data, resized.info.width, resized.info.height, resized.info.channels);
  };
  return rawImg;
}

async function createRawImageFromBuffer(tf, sharp, pngBuffer) {
  const { data, info } = await sharp(pngBuffer)
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return wrapRawImage(tf, sharp, data, info.width, info.height, info.channels);
}

async function applyRemoveBackground(pngBuffer, width, height, cacheDir, onProgress = null) {
  const sharp = require('sharp');
  onProgress?.(20);
  const session = await loadBgRemovalPipeline(cacheDir);
  onProgress?.(55);

  const image = await createRawImageFromBuffer(session.tf, sharp, pngBuffer);

  if (session.mode === 'pipeline') {
    const out = await session.segmenter(image);
    onProgress?.(82);
    const cutout = Array.isArray(out) ? out[0] : out;
    if (cutout && cutout.data && cutout.channels >= 4) {
      return sharp(Buffer.from(cutout.data), {
        raw: { width: cutout.width, height: cutout.height, channels: cutout.channels },
      })
        .resize(width, height)
        .png()
        .toBuffer();
    }
    if (cutout?.mask?.data) {
      const maskBuf = await sharp(Buffer.from(cutout.mask.data), {
        raw: { width: cutout.mask.width, height: cutout.mask.height, channels: 1 },
      })
        .resize(width, height)
        .toBuffer();
      const rgbBuf = await sharp(pngBuffer).toColourspace('srgb').removeAlpha().raw().toBuffer();
      return sharp(rgbBuf, { raw: { width, height, channels: 3 } })
        .joinChannel(maskBuf, { raw: { width, height, channels: 1 } })
        .png()
        .toBuffer();
    }
  }

  const { pixel_values } = await session.processor(image);
  const { output } = await session.model({ input: pixel_values });
  onProgress?.(82);

  const maskTensor = output[0].mul(255).to('uint8');
  const maskImage = await session.tf.RawImage.fromTensor(maskTensor);
  const maskResizedBuf = await sharp(Buffer.from(maskImage.data), {
    raw: { width: maskImage.width, height: maskImage.height, channels: 1 },
  })
    .resize(width, height)
    .toBuffer();

  const rgbBuf = await sharp(pngBuffer).toColourspace('srgb').removeAlpha().raw().toBuffer();
  return sharp(rgbBuf, { raw: { width, height, channels: 3 } })
    .joinChannel(maskResizedBuf, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
}

async function removeBackgroundPreview(inputPath, cacheDir = null) {
  const sharp = require('sharp');
  if (!inputPath || !fs.existsSync(inputPath)) {
    throw new Error('Image file not found.');
  }
  const normalized = await sharp(inputPath)
    .rotate()
    .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .png()
    .toBuffer({ resolveWithObject: true });

  const cutoutBuf = await applyRemoveBackground(
    normalized.data,
    normalized.info.width,
    normalized.info.height,
    cacheDir
  );
  return {
    ok: true,
    previewUrl: `data:image/png;base64,${cutoutBuf.toString('base64')}`,
  };
}

function buildTextOverlaySvg(width, height, overlay) {
  const text = String(overlay?.text || '').trim();
  if (!text || width < 16 || height < 16) return null;

  const sizeKey = overlay.size || 'md';
  const ratio = sizeKey === 'sm' ? 0.045 : sizeKey === 'lg' ? 0.095 : 0.068;
  const fontSize = Math.max(16, Math.min(180, Math.round(Math.min(width, height) * ratio)));
  const isPill = overlay.style === 'pill';

  const pos = overlay.position || 'bottom';
  const padY = Math.round(height * 0.08);
  const defaultY = pos === 'top' ? padY + fontSize : pos === 'center' ? Math.round(height / 2 + fontSize * 0.35) : height - padY;

  const hasCustomXY = Number.isFinite(overlay.x) && Number.isFinite(overlay.y);
  const centerX = hasCustomXY
    ? Math.max(24, Math.min(width - 24, Math.round(Number(overlay.x) * width)))
    : Math.round(width / 2);
  const y = hasCustomXY
    ? Math.max(fontSize + 8, Math.min(height - 12, Math.round(Number(overlay.y) * height + fontSize * 0.35)))
    : defaultY;

  const approxCharW = fontSize * 0.56;
  const textW = Math.min(width - 24, Math.max(fontSize * 2, Math.round(text.length * approxCharW)));
  const pillPadX = Math.round(fontSize * 0.6);
  const pillPadY = Math.round(fontSize * 0.32);
  const pillW = Math.min(width - 12, textW + pillPadX * 2);
  const pillH = Math.round(fontSize * 1.25 + pillPadY * 2);
  const pillX = Math.max(6, Math.min(width - pillW - 6, Math.round(centerX - pillW / 2)));
  const pillY = Math.max(4, Math.round(y - fontSize * 0.92 - pillPadY));

  const safeText = escapeXmlText(text);
  const pillRect = isPill
    ? `<rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="rgba(0,0,0,0.68)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>`
    : '';
  const filterDef = isPill
    ? ''
    : '<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000000" flood-opacity="0.85"/></filter></defs>';
  const textFilter = isPill ? '' : ' filter="url(#sh)"';

  return Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${filterDef}${pillRect}<text x="${centerX}" y="${y}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#ffffff"${textFilter}>${safeText}</text></svg>`
  );
}

async function convertImage({
  inputPath,
  targetFormat,
  quality = 88,
  maxWidth = 0,
  rotateDeg = 0,
  crop = null,
  removeBg = false,
  modelCacheDir = null,
  textOverlay = null,
  outputPath,
  onProgress = null,
}) {
  const sharp = require('sharp');
  const fmt = String(targetFormat || 'png').toLowerCase().trim();
  const q = Math.max(10, Math.min(100, Number(quality) || 88));
  const rot = ((Number(rotateDeg) || 0) % 360 + 360) % 360;

  let pipeline = sharp(inputPath, { animated: fmt === 'gif' || fmt === 'webp' && !crop && !removeBg && rot === 0 }).rotate();
  if (rot !== 0) {
    const oriented = await sharp(inputPath).rotate().toBuffer();
    pipeline = sharp(oriented).rotate(rot);
  }

  if (crop) {
    const { data, info } = await pipeline.png().toBuffer({ resolveWithObject: true });
    const rect = computePixelCropRect(info.width, info.height, crop, false);
    pipeline = sharp(data);
    if (rect) pipeline = pipeline.extract(rect);
  }

  const widthLimit = Number(maxWidth) || 0;
  if (widthLimit > 0) {
    pipeline = pipeline.resize({ width: widthLimit, withoutEnlargement: true });
  }

  if (removeBg) {
    const { data, info } = await pipeline.png().toBuffer({ resolveWithObject: true });
    const cutoutBuf = await applyRemoveBackground(data, info.width, info.height, modelCacheDir, onProgress);
    pipeline = sharp(cutoutBuf);
  }

  if (textOverlay?.text && String(textOverlay.text).trim() && fmt !== 'ico') {
    const { data, info } = await pipeline.png().toBuffer({ resolveWithObject: true });
    const svgBuf = buildTextOverlaySvg(info.width, info.height, textOverlay);
    pipeline = sharp(data);
    if (svgBuf) {
      pipeline = pipeline.composite([{ input: svgBuf, top: 0, left: 0 }]);
    }
  }

  if (fmt === 'ico') {
    const pngBuf = await pipeline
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

function buildFfmpegArgs(inputPath, outputPath, targetFormat, quality = 88, cropRect = null) {
  const fmt = String(targetFormat || 'mp3').toLowerCase().trim();
  const q = Math.max(10, Math.min(100, Number(quality) || 88));
  const args = ['-y', '-i', inputPath, '-progress', 'pipe:1', '-nostats'];
  const cropFilter = cropRect ? `crop=${cropRect.width}:${cropRect.height}:${cropRect.left}:${cropRect.top}` : '';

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
    if (cropFilter) args.push('-vf', cropFilter);
    args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', crf, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k');
  } else if (fmt === 'webm') {
    const crf = q >= 85 ? '26' : '32';
    if (cropFilter) args.push('-vf', cropFilter);
    args.push('-c:v', 'libvpx-vp9', '-crf', crf, '-b:v', '0', '-c:a', 'libopus');
  } else if (fmt === 'gif') {
    const vf = cropFilter ? `${cropFilter},fps=15,scale=480:-1:flags=lanczos` : 'fps=15,scale=480:-1:flags=lanczos';
    args.push('-vf', vf, '-loop', '0');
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

function convertWithFfmpeg({ inputPath, targetFormat, quality = 88, cropRect = null, outputPath, onProgress }) {
  return new Promise((resolve, reject) => {
    const ffmpegBin = resolveFfmpegPath();
    if (!ffmpegBin || !fs.existsSync(ffmpegBin)) {
      reject(new Error('Media converter engine unavailable'));
      return;
    }

    const args = buildFfmpegArgs(inputPath, outputPath, targetFormat, quality, cropRect);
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
        reject(new Error('Could not convert this media file. Try another format or file.'));
      }
    });
  });
}

async function convertFile({
  inputPath,
  targetFormat,
  quality = 88,
  maxWidth = 0,
  rotateDeg = 0,
  crop = null,
  naturalWidth = 0,
  naturalHeight = 0,
  removeBg = false,
  modelCacheDir = null,
  textOverlay = null,
  saveMode = 'copy', // 'copy' | 'overwrite'
  originalsVault = null,
  outputDir = null,
  onProgress = null,
}) {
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

  const isOverwrite = saveMode === 'overwrite' && path.extname(inputPath).toLowerCase() === `.${fmt}`;
  const tempPath = isOverwrite
    ? path.join(path.dirname(inputPath), `.island_tmp_${Date.now()}.${fmt}`)
    : buildUniqueOutputPath(inputPath, fmt, outputDir);

  if (typeof onProgress === 'function') onProgress(5);

  let res;
  try {
    if (kind === 'image') {
      res = await convertImage({
        inputPath,
        targetFormat: fmt,
        quality,
        maxWidth,
        rotateDeg,
        crop,
        removeBg,
        modelCacheDir,
        textOverlay,
        outputPath: tempPath,
        onProgress,
      });
    } else {
      const cropRect = (kind === 'video' && crop && naturalWidth > 0 && naturalHeight > 0)
        ? computePixelCropRect(naturalWidth, naturalHeight, crop, true)
        : null;
      res = await convertWithFfmpeg({
        inputPath,
        targetFormat: fmt,
        quality,
        cropRect,
        outputPath: tempPath,
        onProgress,
      });
    }

    if (isOverwrite) {
      if (originalsVault) originalsVault.ensureBackup(inputPath);
      fs.copyFileSync(tempPath, inputPath);
      try { fs.unlinkSync(tempPath); } catch { }
      res.outputPath = inputPath;
      res.sizeBytes = fs.statSync(inputPath).size;
      res.overwritten = true;
    }
  } catch (err) {
    if (isOverwrite && fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch { }
    }
    throw err;
  }

  if (typeof onProgress === 'function') onProgress(100);
  return { ...res, kind, targetFormat: fmt };
}

module.exports = {
  detectMediaType,
  getSupportedTargets,
  buildUniqueOutputPath,
  computePixelCropRect,
  convertFile,
  removeBackgroundPreview,
  wrapPngAsIco,
};
