'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const sharp = require('sharp');

const { classifyExtension, ClipboardShelfService } = require('../electron/clipboard-shelf');
const { detectMediaType, getSupportedTargets, convertFile } = require('../electron/converter');
const { LanShareServer } = require('../electron/share-lan');
const { curateFormats, parseProgressLine, formatAspectRatio, formatDownloaderError, validateHttpUrl } = require('../electron/downloader');

test('classifyExtension & detectMediaType categorize files accurately', () => {
  assert.equal(classifyExtension('photo.webp'), 'images');
  assert.equal(classifyExtension('clip.mp4'), 'videos');
  assert.equal(classifyExtension('track.flac'), 'audio');
  assert.equal(classifyExtension('notes.pdf'), 'files');

  assert.equal(detectMediaType('cover.png'), 'image');
  assert.equal(detectMediaType('song.mp3'), 'audio');
  assert.equal(detectMediaType('movie.mkv'), 'video');
  assert.equal(detectMediaType('archive.zip'), 'unsupported');

  assert.ok(getSupportedTargets('cover.png').includes('webp'));
  assert.ok(getSupportedTargets('cover.png').includes('ico'));
  assert.ok(getSupportedTargets('movie.mp4').includes('mp3'));
  assert.ok(getSupportedTargets('movie.mp4').includes('m4a'));
  assert.ok(getSupportedTargets('movie.mp4').includes('flac'));
});

test('Adaptive clipboard hub height and Live Activity dimensions compute cleanly', async () => {
  const { computeClipboardHubHeight, computeNotchDimensions, NOTCH_STATES } = await import('../src/lib/notch-state.js');
  assert.equal(computeClipboardHubHeight({ subTab: 'convert', hasConvFile: false }), 212);
  assert.equal(computeClipboardHubHeight({ subTab: 'convert', hasConvFile: true, isImageConv: true }), 348);
  assert.equal(computeClipboardHubHeight({ subTab: 'share', shareMode: 'lan', hasShareFile: false }), 234);
  assert.equal(computeClipboardHubHeight({ subTab: 'download', dlHasMeta: false, dlHasError: false }), 178);
  assert.equal(computeClipboardHubHeight({ subTab: 'download', dlHasMeta: false, dlHasError: true }), 216);
  assert.equal(computeClipboardHubHeight({ subTab: 'download', dlHasMeta: true }), 328);
  assert.equal(computeClipboardHubHeight({ subTab: 'clips', itemCount: 0 }), 206);
  assert.equal(computeClipboardHubHeight({ subTab: 'clips', itemCount: 4 }), 258);
  assert.equal(computeClipboardHubHeight({ subTab: 'clips', itemCount: 6 }), 360);

  const actDim = computeNotchDimensions({ notchState: NOTCH_STATES.COMPACT, mode: 'activity', activityLabel: 'Converting .WEBP' });
  assert.equal(actDim.height, 38);
  assert.ok(actDim.width >= 206 && actDim.width <= 286);

  const dropDim = computeNotchDimensions({ notchState: NOTCH_STATES.COMPACT, mode: 'idle', isDropTarget: true });
  assert.deepEqual(dropDim, { width: 320, height: 74, bottomRadius: 24 });
});

test('Downloader parser extracts curated resolutions, aspect ratios, audio options, and progress', () => {
  assert.equal(formatAspectRatio(1920, 1080), '16:9');
  assert.equal(formatAspectRatio(1080, 1920), '9:16');
  assert.throws(() => validateHttpUrl('ftp://bad.example/file'), /http/i);
  assert.ok(validateHttpUrl('https://youtube.com/watch?v=dQw4w9WgXcQ').startsWith('https://'));

  const curated = curateFormats({
    width: 1920,
    height: 1080,
    formats: [
      { format_id: '251', vcodec: 'none', acodec: 'opus', filesize: 3 * 1024 * 1024 },
      { format_id: '137', vcodec: 'avc1', acodec: 'none', ext: 'mp4', width: 1920, height: 1080, fps: 60, filesize: 24 * 1024 * 1024 },
      { format_id: '136', vcodec: 'avc1', acodec: 'none', ext: 'mp4', width: 1280, height: 720, fps: 30, filesize: 12 * 1024 * 1024 },
    ],
  });
  assert.equal(curated[0].shortLabel, '1080p');
  assert.equal(curated[0].aspect, '16:9');
  assert.ok(curated.some((f) => f.mode === 'audio' && f.ext === 'mp3'));
  assert.ok(curated.some((f) => f.mode === 'audio' && f.ext === 'm4a'));

  const friendlyErr = formatDownloaderError("Error invoking remote method 'download:inspect': Error: ERROR: Unsupported URL: https://bingebang.sx/movie/watch/x");
  assert.match(friendlyErr, /hides its player|embedded stream/i);
  assert.doesNotMatch(friendlyErr, /Error invoking remote/i);

  const prog = parseProgressLine('[download]  48.2% of   27.0MiB at    4.12MiB/s ETA 00:03');
  assert.deepEqual(prog, {
    phase: 'downloading',
    progress: 48,
    totalSize: '27.0MiB',
    speed: '4.12MiB/s',
    eta: '00:03',
  });
});

test('ClipboardShelfService adds, deduplicates, categorizes, and clears items', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-shelf-'));
  const sampleFile = path.join(tmpDir, 'demo.mp4');
  fs.writeFileSync(sampleFile, Buffer.from('fake-mp4-bytes'));

  const shelf = new ClipboardShelfService({
    userDataDir: tmpDir,
    clipboard: null,
    nativeImage: null,
    shell: null,
    dialog: null,
  });

  const linkItem = shelf.addText('https://github.com/denislupookov/altersend');
  assert.equal(linkItem.category, 'links');
  const textItem = shelf.addText('hello island shelf');
  assert.equal(textItem.category, 'text');
  const fileItem = shelf.addFile(sampleFile);
  assert.equal(fileItem.category, 'videos');

  // Deduplicating moves existing link back to top without duplicate count
  shelf.addText('https://github.com/denislupookov/altersend');
  assert.equal(shelf.list().length, 3);
  assert.equal(shelf.list()[0].category, 'links');

  shelf.clear('text');
  assert.equal(shelf.list().length, 2);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Offline converter transforms PNG -> WEBP and PNG -> ICO via Sharp', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-conv-'));
  const srcPng = path.join(tmpDir, 'test-icon.png');
  await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 120, b: 40, alpha: 1 } },
  }).png().toFile(srcPng);

  const webpRes = await convertFile({
    inputPath: srcPng,
    targetFormat: 'webp',
    quality: 85,
    rotateDeg: 90,
    textOverlay: { text: 'Island', position: 'bottom', style: 'pill', size: 'md' },
    outputDir: tmpDir,
  });
  assert.equal(webpRes.ok, true);
  assert.ok(fs.existsSync(webpRes.outputPath));
  assert.ok(webpRes.sizeBytes > 0);

  const icoRes = await convertFile({
    inputPath: srcPng,
    targetFormat: 'ico',
    outputDir: tmpDir,
  });
  assert.equal(icoRes.ok, true);
  const icoBuf = fs.readFileSync(icoRes.outputPath);
  assert.equal(icoBuf.readUInt16LE(2), 1); // ICO header type = 1

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('LanShareServer serves local download page, QR dataURL, and binary stream', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'island-lan-'));
  const payloadPath = path.join(tmpDir, 'hello.txt');
  fs.writeFileSync(payloadPath, 'Island LAN Share Works!', 'utf8');

  const srv = new LanShareServer();
  const status = await srv.startShare(payloadPath);
  assert.equal(status.active, true);
  assert.ok(status.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.ok(status.url.includes('/s/'));

  const downloadUrl = status.url.replace('/s/', '/d/');
  const body = await new Promise((resolve, reject) => {
    http.get(downloadUrl, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });

  assert.equal(body, 'Island LAN Share Works!');
  await srv.stopShare();
  assert.equal(srv.getStatus(), null);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
