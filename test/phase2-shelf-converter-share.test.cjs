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
