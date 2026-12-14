'use strict';
// electron/kokoro-worker.js: Runs Kokoro ONNX inference off the Electron main thread.

const { parentPort, workerData } = require('worker_threads');

const modelDir = workerData?.modelDir || '';
const dtype = workerData?.dtype || 'q8';

let model = null;

function encodeWav(samples, sampleRate = 24000) {
  const buffer = Buffer.alloc(44 + samples.length * 2);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // 16-bit
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(s < 0 ? s * 0x8000 : s * 0x7fff, offset);
  }

  return buffer;
}

async function ensureModelLoaded() {
  if (model) return { alreadyLoaded: true, coldStartMs: 0 };
  const start = performance.now();
  const { env } = require('@huggingface/transformers');
  const { KokoroTTS } = require('kokoro-js');

  env.allowRemoteModels = false;
  env.localModelPath = modelDir;
  env.cacheDir = modelDir;

  model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
    dtype,
    local_files_only: true,
  });

  return { alreadyLoaded: false, coldStartMs: Math.round(performance.now() - start) };
}

parentPort.on('message', async (msg) => {
  if (!msg || !msg.id) return;
  const { id, type, payload } = msg;

  try {
    if (type === 'load') {
      const res = await ensureModelLoaded();
      parentPort.postMessage({ id, ok: true, ...res });
      return;
    }

    if (type === 'synthesize') {
      const { text, voice = 'af_heart', speed = 1.0 } = payload || {};
      const memBefore = process.memoryUsage().heapUsed;
      const isCold = !model;
      let coldStartMs = 0;
      if (!model) {
        const loadRes = await ensureModelLoaded();
        coldStartMs = loadRes.coldStartMs;
      }

      const synthStart = performance.now();
      const origStderrWrite = process.stderr.write;
      let suppressedWarnings = 0;
      let result;

      try {
        process.stderr.write = function (chunk, ...args) {
          const str = typeof chunk === 'string' ? chunk : chunk?.toString?.() || '';
          if (str.includes('/usr/share/espeak-ng-data/')) {
            suppressedWarnings++;
            return true;
          }
          return origStderrWrite.apply(process.stderr, [chunk, ...args]);
        };

        result = await model.generate(text, {
          voice,
          speed: Math.max(0.5, Math.min(2.0, Number(speed) || 1.0)),
        });
      } finally {
        process.stderr.write = origStderrWrite;
      }

      const synthMs = Math.round(performance.now() - synthStart);
      const memAfter = process.memoryUsage().heapUsed;
      const memDiffMb = Math.max(0, Math.round(((memAfter - memBefore) / (1024 * 1024)) * 100) / 100);

      const rawAudio = result.audio;
      const sampleRate = result.sampling_rate || 24000;
      const audioDurationSec = Math.round((rawAudio.length / sampleRate) * 100) / 100;
      const wavBuffer = encodeWav(rawAudio, sampleRate);
      const audioBase64 = wavBuffer.toString('base64');

      parentPort.postMessage({
        id,
        ok: true,
        isCold,
        coldStartMs,
        synthMs,
        memDiffMb,
        audioDurationSec,
        sampleRate,
        voice,
        audioBase64,
        suppressedWarnings,
      });
      return;
    }

    if (type === 'dispose') {
      model = null;
      if (typeof global.gc === 'function') {
        try { global.gc(); } catch {}
      }
      parentPort.postMessage({ id, ok: true, disposed: true });
      return;
    }

    parentPort.postMessage({ id, ok: false, error: `Unknown worker message type: ${type}` });
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
});
