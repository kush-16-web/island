'use strict';
// electron/kokoro-tts.js: Isolated Kokoro Local TTS Service for Island.
// Runs off the UI thread in the Electron process.
// STRICT CONSTRAINTS:
// 1. NEVER automatically downloads model weights without explicit user action.
// 2. Keeps inference off the main UI thread.
// 3. Captures benchmark metrics: cold-start, warm-start, synthesis duration, memory usage, audio duration.
// 4. Provides explicit Stop/Cancel and clean disposal.
// 5. Preserves offline isolation and never falls back silently to cloud AI.

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { app } = require('electron');

// Matches Hangul Syllables, Jamo, and Compatibility Jamo
const HANGUL_REGEX = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7AF\uD7B0-\uD7FF]/;

class KokoroLocalService {
  constructor() {
    this.model = null;
    this.worker = null;
    this.workerSeq = 0;
    this.workerPending = new Map();
    this.workerLoaded = false;
    this.isLoading = false;
    this.isCancelling = false;
    this.dtype = 'q8'; // Lightweight 8-bit quantized model for CPU testing
    this.currentVoice = 'af_heart';

    // Benchmark performance metrics
    this.metrics = {
      coldStartMs: null,
      warmStartMs: null,
      synthesisMs: null,
      audioDurationSec: null,
      memoryUsedMb: null,
    };

    // Dedicated local cache directory for Kokoro ONNX weights
    let basePath = process.cwd();
    try {
      if (app && typeof app.getPath === 'function') {
        basePath = app.getPath('userData');
      }
    } catch {}
    this.modelDir = path.join(basePath, 'models', 'kokoro');
  }

  /**
   * Check whether local Kokoro model files are present.
   */
  isModelInstalled() {
    try {
      if (!fs.existsSync(this.modelDir)) return false;
      const files = fs.readdirSync(this.modelDir);
      // Check for any onnx files or transformers cache folders
      return files.some((f) => f.endsWith('.onnx') || f.includes('Kokoro') || f === 'onnx-community');
    } catch {
      return false;
    }
  }

  /**
   * Return current service status and benchmark metrics.
   */
  getStatus() {
    const installed = this.isModelInstalled();
    return {
      installed,
      isLoaded: Boolean(this.model || this.workerLoaded),
      isLoading: this.isLoading,
      currentVoice: this.currentVoice,
      modelDir: this.modelDir,
      supportedLanguages: ['en-us', 'en-gb'],
      metrics: { ...this.metrics },
      availableFemaleVoices: [
        { id: 'af_heart', name: 'Heart (Warm & Expressive)', lang: 'en-us' },
        { id: 'af_bella', name: 'Bella (Clear & Cheerful)', lang: 'en-us' },
        { id: 'af_nicole', name: 'Nicole (Calm & Natural)', lang: 'en-us' },
        { id: 'af_sarah', name: 'Sarah (Crisp & Friendly)', lang: 'en-us' },
        { id: 'af_sky', name: 'Sky (Gentle & Smooth)', lang: 'en-us' },
      ],
    };
  }

  /**
   * Explicit user-triggered model installation.
   * Downloads the lightweight quantized ONNX weights to the local cache directory.
   */
  async installModel(progressCallback = () => {}) {
    if (this.isLoading) {
      return { ok: false, error: 'Installation or loading is already in progress' };
    }

    this.isLoading = true;
    try {
      fs.mkdirSync(this.modelDir, { recursive: true });

      const { env } = require('@huggingface/transformers');
      const { KokoroTTS } = require('kokoro-js');

      // Enable remote downloads strictly for this explicit setup call
      env.allowRemoteModels = true;
      env.localModelPath = this.modelDir;
      env.cacheDir = this.modelDir;

      progressCallback({ status: 'downloading', message: 'Downloading lightweight Kokoro ONNX model (q8)...' });

      const startTime = performance.now();
      const model = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-ONNX', {
        dtype: this.dtype,
        progress_callback: (progress) => {
          progressCallback({ status: 'progress', progress });
        },
      });

      this.model = model;
      this.metrics.coldStartMs = Math.round(performance.now() - startTime);
      this.isLoading = false;

      return {
        ok: true,
        installed: true,
        coldStartMs: this.metrics.coldStartMs,
        message: 'Kokoro ONNX model successfully installed and cached locally.',
      };
    } catch (err) {
      this.isLoading = false;
      return {
        ok: false,
        error: `Failed to install Kokoro model: ${err.message}`,
      };
    } finally {
      // Re-lock remote downloads for safety
      try {
        const { env } = require('@huggingface/transformers');
        env.allowRemoteModels = false;
      } catch {}
    }
  }

  _ensureWorker() {
    if (this.worker) return this.worker;
    const workerPath = path.join(__dirname, 'kokoro-worker.js');
    const worker = new Worker(workerPath, {
      workerData: {
        modelDir: this.modelDir,
        dtype: this.dtype,
      },
    });
    worker.on('message', (msg) => {
      if (!msg || !msg.id) return;
      const pending = this.workerPending.get(msg.id);
      if (!pending) return;
      this.workerPending.delete(msg.id);
      pending.resolve(msg);
    });
    worker.on('error', (err) => {
      for (const pending of this.workerPending.values()) {
        pending.resolve({ ok: false, error: err?.message || 'Kokoro worker error' });
      }
      this.workerPending.clear();
      this.workerLoaded = false;
      if (this.worker === worker) this.worker = null;
    });
    worker.on('exit', () => {
      for (const pending of this.workerPending.values()) {
        pending.resolve({ ok: false, error: 'Kokoro worker stopped' });
      }
      this.workerPending.clear();
      this.workerLoaded = false;
      if (this.worker === worker) this.worker = null;
    });
    this.worker = worker;
    return worker;
  }

  _callWorker(type, payload = {}) {
    const worker = this._ensureWorker();
    const id = ++this.workerSeq;
    return new Promise((resolve) => {
      this.workerPending.set(id, { resolve });
      try {
        worker.postMessage({ id, type, payload });
      } catch (err) {
        this.workerPending.delete(id);
        resolve({ ok: false, error: err?.message || 'Failed to message Kokoro worker' });
      }
    });
  }

  /**
   * Load local model into memory inside the worker thread with cold-start timing.
   * Does NOT download weights if not installed.
   */
  async loadModel() {
    if (this.workerLoaded || this.model) {
      return { ok: true, alreadyLoaded: true };
    }

    if (!this.isModelInstalled()) {
      return {
        ok: false,
        error: 'Kokoro model weights are not installed yet. Please run the setup step to install.',
      };
    }

    this.isLoading = true;
    const res = await this._callWorker('load');
    this.isLoading = false;

    if (res?.ok) {
      this.workerLoaded = true;
      if (res.coldStartMs) this.metrics.coldStartMs = res.coldStartMs;
      return {
        ok: true,
        alreadyLoaded: Boolean(res.alreadyLoaded),
        coldStartMs: this.metrics.coldStartMs,
      };
    }

    return {
      ok: false,
      error: `Could not load local Kokoro model: ${res?.error || 'Unknown error'}`,
    };
  }

  /**
   * Synthesize text to speech off the main thread with benchmark measurement.
   */
  async synthesize({ text, voice = 'af_heart', speed = 1.0 }) {
    if (!text || !text.trim()) {
      return { ok: false, error: 'No text provided for synthesis' };
    }

    const trimmedText = text.trim();

    // Check for Korean characters: Kokoro phonemizer only bundles English dictionaries
    if (HANGUL_REGEX.test(trimmedText)) {
      const hasLatin = /[A-Za-z0-9]/.test(trimmedText);
      if (!hasLatin) {
        this._logDiagnostic({
          event: 'unsupported_language_rejected',
          language: 'ko',
          reason: 'Kokoro local engine only supports English phonemization (en-us, en-gb)',
        });
        return {
          ok: false,
          error: 'Korean speech synthesis is not supported by the local Kokoro engine (English voices only).',
          unsupportedLanguage: 'ko',
          supportedLanguages: ['en-us', 'en-gb'],
        };
      }
    }

    // For mixed text, strip unsupported characters so English portion synthesizes cleanly
    let cleanText = trimmedText;
    if (HANGUL_REGEX.test(cleanText)) {
      cleanText = cleanText.replace(new RegExp(HANGUL_REGEX, 'g'), '').replace(/\s+/g, ' ').trim();
      if (!cleanText) {
        return {
          ok: false,
          error: 'Korean speech synthesis is not supported by the local Kokoro engine (English voices only).',
          unsupportedLanguage: 'ko',
          supportedLanguages: ['en-us', 'en-gb'],
        };
      }
    }

    if (!this.isModelInstalled()) {
      return {
        ok: false,
        error: 'Kokoro model weights are not installed yet. Please run the setup step to install.',
      };
    }

    this.isCancelling = false;
    this.currentVoice = voice;

    const res = await this._callWorker('synthesize', {
      text: cleanText,
      voice,
      speed: Math.max(0.5, Math.min(2.0, Number(speed) || 1.0)),
    });

    if (res?.suppressedWarnings > 0) {
      this._logDiagnostic({
        event: 'espeak_dictionary_warnings_suppressed',
        count: res.suppressedWarnings,
        reason: 'Missing non-English dictionary in bundled eSpeak-NG data directory',
      });
    }

    if (this.isCancelling) {
      this.isCancelling = false;
      return { ok: false, error: 'Synthesis cancelled by user' };
    }

    if (!res?.ok) {
      return {
        ok: false,
        error: `Kokoro synthesis error: ${res?.error || 'Unknown worker error'}`,
      };
    }

    this.workerLoaded = true;
    if (res.coldStartMs) this.metrics.coldStartMs = res.coldStartMs;
    if (res.isCold) {
      this.metrics.synthesisMs = res.synthMs;
    } else {
      this.metrics.warmStartMs = res.synthMs;
      this.metrics.synthesisMs = res.synthMs;
    }
    this.metrics.memoryUsedMb = res.memDiffMb || 0;
    this.metrics.audioDurationSec = res.audioDurationSec || 0;

    return {
      ok: true,
      audioBase64: res.audioBase64,
      sampleRate: res.sampleRate || 24000,
      voice: res.voice || voice,
      metrics: {
        coldStartMs: this.metrics.coldStartMs,
        warmStartMs: this.metrics.warmStartMs,
        synthesisMs: res.synthMs,
        audioDurationSec: res.audioDurationSec,
        memoryUsedMb: this.metrics.memoryUsedMb,
      },
    };
  }

  /**
   * Stop / cancel in-progress synthesis.
   */
  cancel() {
    this.isCancelling = true;
    return { ok: true, cancelled: true };
  }

  /**
   * Cleanly dispose of the loaded ONNX model and terminate the worker thread to free RAM.
   */
  dispose() {
    this.model = null;
    this.workerLoaded = false;
    this.isLoading = false;
    this.isCancelling = false;

    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      for (const pending of this.workerPending.values()) {
        pending.resolve({ ok: false, error: 'Kokoro disposed' });
      }
      this.workerPending.clear();
      try { w.terminate(); } catch {}
    }

    if (typeof global.gc === 'function') {
      try {
        global.gc();
      } catch {}
    }

    return {
      ok: true,
      disposed: true,
      message: 'Kokoro model resources released successfully.',
    };
  }

  /**
   * Helper to append diagnostic records for Kokoro without flooding terminal.
   */
  _logDiagnostic(record) {
    try {
      let basePath = process.cwd();
      if (app && typeof app.getPath === 'function') {
        basePath = app.getPath('userData');
      }
      const logPath = path.join(basePath, 'kokoro-diagnostics.jsonl');
      fs.appendFileSync(logPath, JSON.stringify({ timestamp: new Date().toISOString(), ...record }) + '\n', 'utf8');
    } catch {}
  }

  /**
   * Helper to convert Float32Array audio samples into standard 16-bit mono WAV Buffer.
   */
  _encodeWav(samples, sampleRate = 24000) {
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
}

module.exports = { KokoroLocalService };
