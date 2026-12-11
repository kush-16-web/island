'use strict';
// electron/groq.js: Secure Groq Service for Island (Chat & Whisper STT)
// Runs strictly in the Electron main process.
// NEVER exposes GROQ_API_KEY to the renderer, bundle, or diagnostic logs.

const fs = require('fs');
const https = require('https');
const path = require('path');
const { app, safeStorage } = require('electron');

const GROQ_DEFAULT_CHAT_MODEL = 'openai/gpt-oss-120b';
const GROQ_FAST_CHAT_MODEL = 'openai/gpt-oss-20b';
const GROQ_REASONING_CHAT_MODEL = 'openai/gpt-oss-120b';
const GROQ_TIERED_CHAT_MODEL = 'llama-3.3-70b-versatile';
const GROQ_LEGACY_CHAT_MODEL = 'llama-3.1-8b-instant';
const GROQ_DEFAULT_WHISPER_MODEL = 'whisper-large-v3-turbo';
const GROQ_ACCURATE_WHISPER_MODEL = 'whisper-large-v3';

// Official Groq Catalog Chat Models
const GROQ_CATALOG_CHAT_MODELS = [
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Recommended • Fast)', description: 'Production open-weight MoE, 131k context, native tool use' },
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (High Reasoning)', description: 'Production high-capacity MoE, complex reasoning & tools' },
  { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B (Tiered / Enterprise)', description: 'May require Enterprise model access on Groq' },
  { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B (Tiered / Enterprise)', description: 'May require Enterprise model access on Groq' },
];

// Standard Island Tool Definitions for OpenAI-compatible function calling
const ISLAND_MUSIC_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'play_track',
      description: 'Play or search for a specific track, song, or artist in Island media',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Name of the song, album, or artist' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'play_favorite',
      description: 'Play a specific song from user favorites library. Only call this when the user explicitly asks to play a favorite song, not for conversational questions.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Name of the favorite song or artist' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'play_random_favorite',
      description: 'Shuffle and play a random track from user favorites. Only call this when the user explicitly asks to play or shuffle favorites, not for conversational questions or opinion queries.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pause',
      description: 'Pause current audio/video playback',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'resume',
      description: 'Resume paused playback',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'next_track',
      description: 'Skip to the next song',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'previous_track',
      description: 'Skip to the previous song',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_current_track',
      description: 'Get information about the currently playing song and artist',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_current_to_favorites',
      description: 'Save the currently playing track to favorites',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remove_current_from_favorites',
      description: 'Remove the current track from favorites',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_favorites',
      description: 'Open the favorites menu',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_favorites',
      description: 'Show, list, or display user favorites and saved songs in chat',
      parameters: {
        type: 'object',
        properties: {
          filter: { type: 'string', enum: ['all', 'spotify', 'youtube'], description: 'Optional provider filter' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'count_favorites',
      description: 'Count or report the number of saved favorite tracks the user has',
      parameters: {
        type: 'object',
        properties: {
          filter: { type: 'string', enum: ['all', 'spotify', 'youtube'], description: 'Optional provider filter' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_volume',
      description: 'Set or change the music playback volume level (0-100%)',
      parameters: {
        type: 'object',
        properties: {
          level: { type: 'number', description: 'Volume level from 0 to 100 or decimal 0.0 to 1.0' },
        },
        required: ['level'],
      },
    },
  },
];

// Standard Island Scheduler Tool Definitions (5 tools)
const ISLAND_SCHEDULER_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'set_timer',
      description: 'Set a countdown timer in Island scheduler',
      parameters: {
        type: 'object',
        properties: {
          durationMs: { type: 'number', description: 'Duration in milliseconds' },
          label: { type: 'string', description: 'Optional label or purpose of the timer' },
        },
        required: ['durationMs'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_alarm',
      description: 'Set a clock alarm in Island scheduler',
      parameters: {
        type: 'object',
        properties: {
          time: { type: 'string', description: 'Alarm clock time in 24-hour HH:MM format (e.g. 07:00, 19:30)' },
          label: { type: 'string', description: 'Optional label or purpose of the alarm' },
        },
        required: ['time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_timer',
      description: 'Cancel an active countdown timer',
      parameters: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Optional label of the timer to cancel' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_alarm',
      description: 'Cancel an alarm',
      parameters: {
        type: 'object',
        properties: {
          time: { type: 'string', description: 'Time of the alarm to cancel in HH:MM format' },
          label: { type: 'string', description: 'Optional label of the alarm' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_schedule_status',
      description: 'Check active timers, alarms, or remaining time on timers',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['timer', 'alarm', 'all'], description: 'What to query' },
        },
      },
    },
  },
];

// Standard Island Weather Tool Definitions (1 tool)
const ISLAND_WEATHER_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get current weather and forecast for a given city or the local default area.',
      parameters: {
        type: 'object',
        properties: {
          location: {
            type: 'string',
            description: 'City name (e.g. Surat, Mumbai, New York) or empty for current/default location.',
          },
          timeframe: {
            type: 'string',
            enum: ['current', 'tomorrow', 'evening'],
            description: 'Timeframe for the weather report.',
          },
          questionType: {
            type: 'string',
            enum: ['general', 'rain', 'heat', 'temperature'],
            description: 'Type of weather question.',
          },
        },
      },
    },
  },
];

const ALL_ISLAND_TOOLS = [...ISLAND_MUSIC_TOOLS, ...ISLAND_SCHEDULER_TOOLS, ...ISLAND_WEATHER_TOOLS];

class GroqService {
  constructor(options = {}) {
    this.store = options.store || null;
    this.apiKey = options.apiKey || this._loadApiKey();
    this.accessibleModels = this._loadAccessibleModels();
    this.activeStreams = new Map();
  }

  /**
   * Determine if the user text is an ordinary conversational question or topic query
   * that must not trigger execution of tools (Fix 1 & Fix 2).
   */
  _isConversationalQuestion(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.trim().toLowerCase();

    // Interrogatives and conversational inquiry patterns
    const isQuestion =
      /^(?:what(?:'s|\s+is|\s+are)?|who(?:'s|\s+is|\s+are)?|why\s+|how\s+|when\s+|where\s+|tell\s+me(?:\s+about)?|do\s+you\s+(?:like|think|have|know)|can\s+you\s+explain|what\s+do\s+you\s+think|describe)\b/i.test(clean);

    // Explicit music status query
    const isPlaybackQuery = /^(?:what(?:'s|\s+is)\s+(?:playing|this\s+song|this\s+track)|current\s+song|song\s+name|what\s+song\s+is\s+this)\b/i.test(clean);

    // Explicit command verbs
    const hasExplicitMusicCommand = /^(?:play|pause|resume|skip|stop|shuffle)\b/i.test(clean);

    // Weather questions must not be suppressed
    const isWeather = this._hasWeatherIntent(clean);

    return isQuestion && !isPlaybackQuery && !hasExplicitMusicCommand && !isWeather;
  }

  /**
   * Check if utterance relates to weather or atmospheric conditions.
   */
  _hasWeatherIntent(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.trim().toLowerCase();
    return /\b(?:weather|temperature|forecast|rain|raining|sunny|how\s+hot|is\s+it\s+hot|how\s+cold|is\s+it\s+cold)\b/i.test(clean);
  }

  /**
   * Check if utterance or recent context contains music intent.
   */
  _hasMusicIntent(text, history = []) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.trim().toLowerCase();

    const hasMusicWords = /\b(?:songs?|tracks?|music|audio|tune|playlist|album|artist|singer|band|spotify|youtube|apple\s+music)\b/i.test(clean);
    const hasPlaybackVerbs = /\b(?:play|pause|resume|skip|stop|shuffle|volume)\b/i.test(clean);
    const hasFavoritesActions = /\b(?:saved\s+songs?|favou?rites?(\s+songs?)?|favs)\b/i.test(clean);

    // Conversational follow-up: "play another one" / "another one"
    const isFollowUp = /^(?:play\s+)?another\s+(?:one|song|track)$/i.test(clean) || /^another\s+one$/i.test(clean);
    if (isFollowUp) {
      const recentTurns = (history || []).slice(-4);
      const recentMusic = recentTurns.some(t => t.content && /\b(?:song|track|music|play|playing|spotify|youtube)\b/i.test(t.content));
      if (recentMusic) return true;
    }

    return (hasPlaybackVerbs && hasMusicWords) || hasFavoritesActions || hasPlaybackVerbs;
  }

  /**
   * Check if utterance relates to Island scheduler (timers, alarms).
   */
  _hasSchedulerIntent(text) {
    if (!text || typeof text !== 'string') return false;
    const clean = text.trim().toLowerCase();
    return /\b(?:timer|alarm|countdown|stopwatch|remind\s+me\s+in)\b/i.test(clean);
  }

  /**
   * Resolve which tools are eligible for a given turn (Fix 1: Tool gating).
   * Conversational questions without media intent are provided ZERO tools.
   */
  resolveEligibleTools(text, options = {}) {
    if (!text || typeof text !== 'string') return [];
    const clean = text.trim();
    const history = options.history || [];

    const hasWeather = this._hasWeatherIntent(clean);

    // If conversational question without playback or weather intent, provide NO tools!
    if (this._isConversationalQuestion(clean) && !hasWeather) {
      return [];
    }

    const hasMusic = this._hasMusicIntent(clean, history);
    const hasScheduler = this._hasSchedulerIntent(clean);

    let eligible = [];
    if (hasMusic) eligible = eligible.concat(ISLAND_MUSIC_TOOLS);
    if (hasScheduler) eligible = eligible.concat(ISLAND_SCHEDULER_TOOLS);
    if (hasWeather) eligible = eligible.concat(ISLAND_WEATHER_TOOLS);

    return eligible;
  }

  setStore(store) {
    this.store = store;
    if (!this.apiKey) {
      this.apiKey = this._loadApiKey();
    }
    if (!this.accessibleModels) {
      this.accessibleModels = this._loadAccessibleModels();
    }
  }

  _loadAccessibleModels() {
    if (this.store && typeof this.store.get === 'function') {
      try {
        const cached = this.store.get('groq_accessible_models', null);
        if (cached && typeof cached === 'object') return cached;
      } catch {}
    }
    return null;
  }

  _loadApiKey() {
    // 1. Check process environment first so .env / OS keys take priority
    if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()) {
      this.keySource = 'env';
      return process.env.GROQ_API_KEY.trim();
    }

    // 2. Check .env file candidates in project root
    try {
      const candidates = [
        path.join(__dirname, '..', '.env'),
        path.join(process.cwd(), '.env'),
        ...(app && typeof app.getAppPath === 'function' ? [path.join(app.getAppPath(), '.env')] : []),
      ];

      for (const envPath of candidates) {
        if (fs.existsSync(envPath)) {
          const content = fs.readFileSync(envPath, 'utf8');
          const match = content.match(/^\s*GROQ_API_KEY\s*=\s*(?:['"](.*?)['"]|([^\r\n#]+))/m);
          if (match) {
            const key = (match[1] || match[2] || '').trim();
            if (key) {
              this.keySource = 'env';
              return key;
            }
          }
        }
      }
    } catch {}

    // 3. Fallback to encrypted / plain store from Settings
    if (this.store) {
      const encryptedKey = this.store.get('groq_api_key_encrypted', null);
      if (encryptedKey && safeStorage && safeStorage.isEncryptionAvailable()) {
        try {
          const decrypted = safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
          if (decrypted && decrypted.trim()) {
            this.keySource = 'settings';
            return decrypted.trim();
          }
        } catch {
          // If decryption fails, fall back to plain store
        }
      }
      const plainKey = this.store.get('groq_api_key', null);
      if (plainKey && typeof plainKey === 'string' && plainKey.trim()) {
        this.keySource = 'settings';
        return plainKey.trim();
      }
    }

    this.keySource = null;
    return null;
  }

  hasKey() {
    if (!this.apiKey) {
      this.apiKey = this._loadApiKey();
    }
    return Boolean(this.apiKey && this.apiKey.length > 10);
  }

  getKeyMasked() {
    if (!this.apiKey) {
      this.apiKey = this._loadApiKey();
    }
    if (!this.apiKey || this.apiKey.length < 8) return null;
    const prefix = this.apiKey.slice(0, 4);
    const suffix = this.apiKey.slice(-4);
    return `${prefix}...${suffix}`;
  }

  setKey(key, store = this.store) {
    if (!key || typeof key !== 'string' || !key.trim()) {
      return this.clearKey(store);
    }

    const trimmed = key.trim();
    this.apiKey = trimmed;

    if (store) {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        try {
          const encrypted = safeStorage.encryptString(trimmed).toString('base64');
          store.set('groq_api_key_encrypted', encrypted);
          store.set('groq_api_key', null); // remove unencrypted
          if (typeof store.flush === 'function') store.flush();
          return { ok: true, encrypted: true };
        } catch {
          store.set('groq_api_key', trimmed);
          if (typeof store.flush === 'function') store.flush();
          return { ok: true, encrypted: false };
        }
      } else {
        store.set('groq_api_key', trimmed);
        if (typeof store.flush === 'function') store.flush();
        return { ok: true, encrypted: false };
      }
    }

    return { ok: true, encrypted: false };
  }

  clearKey(store = this.store) {
    this.apiKey = null;
    if (store) {
      store.set('groq_api_key_encrypted', null);
      store.set('groq_api_key', null);
      if (typeof store.flush === 'function') store.flush();
    }
    return { ok: true };
  }

  getStatus() {
    const hasKey = this.hasKey();
    return {
      provider: 'groq',
      hasKey,
      keySource: hasKey ? (this.keySource || 'settings') : null,
      keyMasked: this.getKeyMasked(),
      defaultChatModel: GROQ_DEFAULT_CHAT_MODEL,
      fastChatModel: GROQ_FAST_CHAT_MODEL,
      reasoningChatModel: GROQ_REASONING_CHAT_MODEL,
      tieredChatModel: GROQ_TIERED_CHAT_MODEL,
      defaultWhisperModel: GROQ_DEFAULT_WHISPER_MODEL,
      accurateWhisperModel: GROQ_ACCURATE_WHISPER_MODEL,
      catalogChatModels: GROQ_CATALOG_CHAT_MODELS,
      accessibleModels: this.accessibleModels || null,
    };
  }

  /**
   * Safe discovery of accessible models for the configured Groq account.
   * Calls GET https://api.groq.com/openai/v1/models
   * Never leaks API key.
   */
  async listModels({ force = false } = {}) {
    if (!this.hasKey()) {
      return {
        ok: false,
        error: 'GROQ_API_KEY is not configured. Please add your key in Settings -> AI Assistant.',
        code: 'NO_KEY',
      };
    }

    const startTime = Date.now();

    return new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/models',
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Accept': 'application/json',
        },
        timeout: 12000,
      }, (res) => {
        let body = '';
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const durationMs = Date.now() - startTime;
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const data = JSON.parse(body);
              const list = Array.isArray(data?.data) ? data.data : [];
              const rawIds = list.map((item) => item?.id).filter(Boolean);

              const whisperModels = rawIds.filter((id) => id.startsWith('whisper-'));
              // Chat models: exclude whisper models and guard/moderation models
              const chatModels = rawIds.filter((id) => (
                !id.startsWith('whisper-') &&
                !id.includes('guard') &&
                !id.includes('moderation') &&
                !id.includes('safeguard')
              ));

              const result = {
                ok: true,
                rawIds,
                chatModels,
                whisperModels,
                hasGptOss20b: chatModels.includes('openai/gpt-oss-20b'),
                hasGptOss120b: chatModels.includes('openai/gpt-oss-120b'),
                hasLlama8b: chatModels.includes('llama-3.1-8b-instant'),
                hasLlama70b: chatModels.includes('llama-3.3-70b-versatile'),
                checkedAt: new Date().toISOString(),
              };

              this.accessibleModels = result;
              if (this.store && typeof this.store.set === 'function') {
                this.store.set('groq_accessible_models', result);
                if (typeof this.store.flush === 'function') this.store.flush();
              }

              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                provider: 'groq',
                callType: 'list-models',
                ok: true,
                httpStatus: res.statusCode,
                durationMs,
                count: rawIds.length,
              });

              resolve(result);
            } catch (err) {
              resolve({
                ok: false,
                error: `Failed to parse Groq models response: ${err.message}`,
              });
            }
          } else {
            const errDetails = this._extractError(body, res);
            this._logDiagnostic({
              timestamp: new Date().toISOString(),
              provider: 'groq',
              callType: 'list-models',
              ok: false,
              httpStatus: res.statusCode,
              durationMs,
              error: errDetails,
            });

            let userError = errDetails.message;
            if (errDetails.statusCode === 401) {
              userError = 'Invalid Groq API Key. Please verify your key in Settings.';
            } else if (errDetails.statusCode === 403) {
              userError = 'Groq account lacks permissions to view models.';
            } else if (errDetails.statusCode === 429) {
              userError = 'Groq rate limit reached while checking models.';
            }

            resolve({
              ok: false,
              error: userError,
              code: errDetails.code,
              statusCode: errDetails.statusCode,
            });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          ok: false,
          error: 'Connection to Groq API timed out (12s)',
        });
      });

      req.on('error', (err) => {
        resolve({
          ok: false,
          error: err.message || 'Network error reaching Groq API',
        });
      });

      req.end();
    });
  }

  /**
   * Safe JSON-Line diagnostic logging for Groq operations
   * Never leaks API keys, prompts, full transcripts, or private audio.
   */
  _logDiagnostic(record) {
    try {
      const logDir = (app && typeof app.getPath === 'function')
        ? app.getPath('userData')
        : path.join(__dirname, '..');
      const logPath = path.join(logDir, 'groq-diagnostics.jsonl');
      fs.appendFileSync(logPath, JSON.stringify(record) + '\n', 'utf8');
    } catch {}
  }

  /**
   * Parse Groq error responses safely.
   */
  _extractError(body, res) {
    let errorObj = null;
    try {
      const parsed = JSON.parse(body);
      errorObj = parsed?.error || null;
    } catch {}

    const statusCode = res?.statusCode || null;
    const headers = res?.headers || {};

    let retryDelay = headers['retry-after'] || null;
    let message = errorObj?.message || (statusCode ? `HTTP ${statusCode} from Groq` : 'Unknown Groq error');
    let code = errorObj?.code || statusCode;
    let type = errorObj?.type || null;

    let retryDelaySeconds = null;
    let isDailyQuota = false;

    if (retryDelay) {
      const parsed = parseInt(String(retryDelay), 10);
      if (!isNaN(parsed)) retryDelaySeconds = parsed;
    }

    if (!retryDelaySeconds && message) {
      const match = message.match(/try again in\s+(?:(\d+)h)?(?:(\d+)m)?([0-9.]+)s/i);
      if (match) {
        const hours = parseInt(match[1] || '0', 10);
        const mins = parseInt(match[2] || '0', 10);
        const secs = parseFloat(match[3] || '0');
        retryDelaySeconds = Math.ceil(hours * 3600 + mins * 60 + secs);
      }
    }

    if (retryDelaySeconds !== null && retryDelaySeconds > 90) {
      isDailyQuota = true;
      retryDelaySeconds = null;
    }

    if (statusCode === 429 && (message.toLowerCase().includes('daily') || message.toLowerCase().includes('quota') || isDailyQuota)) {
      isDailyQuota = true;
    }

    return {
      statusCode,
      code,
      type,
      message,
      isDailyQuota,
      retryDelaySeconds: isDailyQuota ? 0 : (retryDelaySeconds ? Math.min(60, retryDelaySeconds) : (statusCode === 429 ? 30 : null)),
    };
  }

  /**
   * Conversational Chat API:
   * Calls /openai/v1/chat/completions with tool calling support.
   */
  async chat({
    text,
    history = [],
    assistantName,
    userName = 'Friend',
    model = GROQ_DEFAULT_CHAT_MODEL,
    temperature = 0.6,
    language = 'en',
    tools = undefined,
    imageBase64 = null,
    imageMimeType = 'image/png',
    chatMode = false,
    islandContext = null,
    _failedModels = [],
    _originalModel = null,
  }) {
    if (!this.hasKey()) {
      return {
        ok: false,
        error: 'GROQ_API_KEY is not configured. Add it to .env or Settings.',
        code: 'NO_KEY',
      };
    }

    const hasImage = Boolean(imageBase64 && typeof imageBase64 === 'string');
    const isVisionModel = /llama-4|vision/i.test(model || '');
    const requestedModel = hasImage && !isVisionModel
      ? 'meta-llama/llama-4-scout-17b-16e-instruct'
      : (model || GROQ_DEFAULT_CHAT_MODEL);
    const originModel = _originalModel || requestedModel;

    const resolvedName = (assistantName || 'Assistant').trim();
    const preferredLang = (language || 'en').toLowerCase();
    const langInstruction = preferredLang === 'en'
      ? `Default to English for all responses. You also naturally understand Hindi, Hinglish, and other languages, but only switch languages when the user clearly and intentionally speaks in that language or asks you to speak in it. Never switch languages due to a single foreign word, proper noun, song title (e.g. Pashmina), or noisy transcription.`
      : preferredLang === 'hi'
      ? `Respond naturally in Hindi or Hinglish. If the user addresses you in English, respond in English.`
      : `Default to English, but naturally accommodate the language intentionally used by the user. Do not switch languages on isolated proper nouns or song titles.`;

    const now = new Date();
    let tz = 'Asia/Kolkata';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    } catch {}

    let currentDateTimeStr = now.toISOString();
    try {
      const timeFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      currentDateTimeStr = timeFormatter.format(now);
    } catch {}

    const styleInstruction = chatMode
      ? `Talk like a sharp, warm, natural human friend—direct and helpful, never robotic or stiff. Skip filler phrases like "Sure thing!" or "How can I assist you today?". Match the user's energy and length: short & natural for casual chat, structured & clear for code or image breakdowns. Never output fake markdown image placeholders like ![...], and never give obvious "Step 1: open browser, Step 2: click Apply" tutorials—always give high-signal, actionable help (e.g. if a job URL couldn't be read, say so in 1 line and offer to tailor resume bullets, ATS keywords, or a LinkedIn referral note once they paste the JD). CRITICAL: NEVER bring up, suggest, or advertise weather updates, music playlists, timers, or Island features unless the user explicitly asks for them—in casual conversation (jokes, venting, normal chat), just talk naturally like a friend.`
      : `Keep your answers very concise (1 to 2 sentences maximum, never lengthy paragraphs or lists) so it sounds like real spoken dialogue.
Never output markdown symbols like asterisks, bullet points, or emojis, since your text will be read aloud as speech.`;

    const islandKnowledge = `About Island (the app you live inside):
Island is a Dynamic Island-inspired Windows desktop companion featuring: Music & Lyrics (live Spotify/YouTube Music/browser media detection, Cinema Mode, synced & translated lyrics, audio-reactive Light Rays), Weather (live local weather, hourly/7-day forecast, WebGL sky/moon/clouds atmosphere), Ask Island, Floating AI Companion & AI Workspace (fast chat, screenshot/image vision, Whisper voice messages, live voice), Utilities (Clock/Timers/Alarms, Clipboard Shelf with Offline AI Background Remover & Image/Video Converter, Tasks To-Do, Quick Controls, optional Desktop Pet).
${chatMode ? `Real Actions You Can Perform:
When the user explicitly asks you to play a song, control music, add/complete a to-do task, or open Island's Converter/Tasks, DO NOT say "I can't hit play" or "my player isn't linked". Instead, confirm naturally and append ONE silent tag at the very end of your reply:
- Play song: [[ISLAND_ACTION:{"type":"play_music","query":"song and artist","provider":"youtube_music"}]] (or "spotify" if requested)
- Control media: [[ISLAND_ACTION:{"type":"media_control","action":"pause"}]] (play|pause|next|prev)
- Add task: [[ISLAND_ACTION:{"type":"add_task","title":"task text"}]]
- Complete task: [[ISLAND_ACTION:{"type":"complete_task","title":"task text"}]]
- Open Converter / BG Remover or Tasks: [[ISLAND_ACTION:{"type":"open_utility","utility":"clipboard"}]] (or "tasks")` : ''}`;

    const contextBlock = islandContext ? `\nLive User Context:\n${islandContext}` : '';

    const systemPrompt = `You are "${resolvedName}", living inside the Island desktop app for "${userName}".
Temporal Ground Truth: Right now is ${currentDateTimeStr} (${tz} timezone).
${islandKnowledge}${contextBlock}
${styleInstruction}
${langInstruction}
When the user asks to play music, check the current song, or control playback, use the appropriate tool function.
CRITICAL TOOL USAGE RULE:
Never execute music or scheduler tools for conversational questions, philosophical queries, opinion questions (such as "What is your favourite Marvel character?"), or inquiries about fictional or real-world people/topics. Only execute a tool if the user explicitly commands a media action or scheduler action.`;

    const messages = [
      { role: 'system', content: systemPrompt },
    ];

    if (Array.isArray(history) && history.length > 0) {
      const recent = history.slice(-6);
      for (const item of recent) {
        if (item.text && item.role) {
          messages.push({
            role: item.role === 'user' ? 'user' : 'assistant',
            content: item.text,
          });
        }
      }
    }

    if (hasImage) {
      const promptText = (text && text.trim()) ? text.trim() : 'Describe and answer based on this image.';
      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: promptText },
          {
            type: 'image_url',
            image_url: { url: `data:${imageMimeType || 'image/png'};base64,${cleanBase64}` },
          },
        ],
      });
    } else if (text && text.trim()) {
      const cleanUserText = text.trim();
      const lastMessage = messages[messages.length - 1];
      if (!lastMessage || lastMessage.role !== 'user' || lastMessage.content !== cleanUserText) {
        messages.push({ role: 'user', content: cleanUserText });
      }
    }

    // Fix 1: Tool eligibility layer (skip tools on vision calls so vision models stay compatible)
    const eligibleTools = hasImage
      ? []
      : (tools !== undefined
          ? tools
          : this.resolveEligibleTools(text, { history: messages }));

    const payload = {
      model: requestedModel,
      messages,
      temperature,
      max_tokens: chatMode ? 2048 : 250,
    };

    if (Array.isArray(eligibleTools) && eligibleTools.length > 0) {
      payload.tools = eligibleTools;
      payload.tool_choice = 'auto';
    }

    const postData = JSON.stringify(payload);
    const startTime = Date.now();

    return new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/chat/completions',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: 15000,
      }, (res) => {
        let body = '';
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const durationMs = Date.now() - startTime;
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const data = JSON.parse(body);
              const choice = data?.choices?.[0];
              const msg = choice?.message || {};
              const replyText = msg.content?.trim() || '';

              // Check for structured tool call
              let actionTag = null;
              if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
                const call = msg.tool_calls[0];
                const fnName = call?.function?.name;
                let fnArgs = {};
                try {
                  fnArgs = JSON.parse(call?.function?.arguments || '{}');
                } catch {}

                actionTag = {
                  action: fnName,
                  query: fnArgs.query || undefined,
                };
              }

              // Embed action tag if model called tool
              let finalModelText = replyText;
              if (actionTag) {
                const tagStr = `[[ACTION:${JSON.stringify(actionTag)}]]`;
                finalModelText = finalModelText ? `${finalModelText} ${tagStr}` : tagStr;
              }

              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                provider: 'groq',
                model: requestedModel,
                callType: 'chat',
                ok: true,
                httpStatus: res.statusCode,
                durationMs,
                tokens: data?.usage || null,
              });

              resolve({
                ok: true,
                text: finalModelText,
                hasAction: Boolean(actionTag),
                action: actionTag,
                provider: 'groq',
                model: requestedModel,
                fallbackFrom: originModel !== requestedModel ? originModel : undefined,
                usage: data?.usage || null,
              });
            } catch (err) {
              resolve({
                ok: false,
                error: `Failed to parse Groq chat response: ${err.message}`,
              });
            }
          } else {
            const errDetails = this._extractError(body, res);

            // Robust multi-model fallback on 404 (model_not_found) or 403 (forbidden model access)
            // Rules:
            // 1. NEVER retry the same model that just failed
            // 2. Bound retries strictly to avoid loops
            // 3. Only fall back to an un-attempted candidate
            const currentFailed = Array.isArray(_failedModels) ? [..._failedModels] : [];
            if (!currentFailed.includes(requestedModel)) {
              currentFailed.push(requestedModel);
            }

            let nextCandidate = null;
            if ((res.statusCode === 404 || res.statusCode === 403) && currentFailed.length < 3) {
              // Priority candidate pool:
              // 1. Verified accessible chat models from cached /openai/v1/models (if available)
              // 2. Standard production models: GROQ_DEFAULT_CHAT_MODEL ('openai/gpt-oss-20b'), GROQ_REASONING_CHAT_MODEL ('openai/gpt-oss-120b')
              const candidatesPool = [
                ...(this.accessibleModels?.chatModels || []),
                GROQ_DEFAULT_CHAT_MODEL,
                GROQ_REASONING_CHAT_MODEL,
              ];

              for (const cand of candidatesPool) {
                if (cand && !currentFailed.includes(cand)) {
                  nextCandidate = cand;
                  break;
                }
              }
            }

            if (nextCandidate && nextCandidate !== requestedModel) {
              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                provider: 'groq',
                model: requestedModel,
                callType: 'chat-fallback',
                note: `Model '${requestedModel}' returned ${res.statusCode}. Automatically retrying with accessible candidate '${nextCandidate}'.`,
              });

              return this.chat({
                text,
                history,
                assistantName,
                userName,
                model: nextCandidate,
                temperature,
                _failedModels: currentFailed,
                _originalModel: originModel,
              }).then(resolve);
            }

            // No valid fallback candidate available or all candidates failed
            this._logDiagnostic({
              timestamp: new Date().toISOString(),
              provider: 'groq',
              model: requestedModel,
              callType: 'chat',
              ok: false,
              httpStatus: res.statusCode,
              durationMs,
              error: errDetails,
            });

            let userError = errDetails.message;
            if (errDetails.statusCode === 401) {
              userError = 'Invalid Groq API Key. Please verify your key in Settings.';
            } else if (errDetails.statusCode === 404 || errDetails.statusCode === 403) {
              userError = `The model '${requestedModel}' is not accessible on this Groq account (${errDetails.message}). Click 'Check Access' in Settings to view accessible models.`;
            } else if (errDetails.isDailyQuota) {
              userError = 'Groq daily request limit reached. Please try again later or switch provider.';
            } else if (errDetails.statusCode === 429) {
              userError = 'Groq rate limit reached. Catching breath for a moment.';
            }

            resolve({
              ok: false,
              error: userError,
              code: errDetails.code,
              isDailyQuota: errDetails.isDailyQuota,
              retryDelaySeconds: errDetails.retryDelaySeconds,
              provider: 'groq',
              model: requestedModel,
            });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          ok: false,
          error: 'Connection to Groq API timed out (15s)',
          provider: 'groq',
          model,
        });
      });

      req.on('error', (err) => {
        resolve({
          ok: false,
          error: err.message || 'Network error reaching Groq API',
          provider: 'groq',
          model,
        });
      });

      req.write(postData);
      req.end();
    });
  }

  /**
   * Conversational Streaming Chat API (Phase 3):
   * Calls /openai/v1/chat/completions with stream: true and SSE parsing.
   * Emits tokens and sentence/clause chunks progressively.
   * Strictly enforces tool-call safety: never dispatches incomplete or unauthorized tools.
   */
  async chatStream({
    streamId = `stream_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text,
    history = [],
    assistantName,
    userName = 'Friend',
    model = GROQ_DEFAULT_CHAT_MODEL,
    temperature = 0.6,
    language = 'en',
    tools = undefined,
    chatMode = false,
    islandContext = null,
    onToken = null,
    onSentenceChunk = null,
  }) {
    if (!this.hasKey()) {
      return {
        ok: false,
        error: 'GROQ_API_KEY is not configured. Please add your key in Settings -> AI Assistant.',
        code: 'NO_KEY',
      };
    }

    const requestedModel = model || GROQ_DEFAULT_CHAT_MODEL;
    const resolvedName = (assistantName || 'Assistant').trim();
    const preferredLang = (language || 'en').toLowerCase();
    const langInstruction = preferredLang === 'en'
      ? `Default to English for all responses. You also naturally understand Hindi, Hinglish, and other languages, but only switch languages when the user clearly and intentionally speaks in that language or asks you to speak in it. Never switch languages due to a single foreign word, proper noun, song title (e.g. Pashmina), or noisy transcription.`
      : preferredLang === 'hi'
      ? `Respond naturally in Hindi or Hinglish. If the user addresses you in English, respond in English.`
      : `Default to English, but naturally accommodate the language intentionally used by the user. Do not switch languages on isolated proper nouns or song titles.`;

    const now = new Date();
    let tz = 'Asia/Kolkata';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    } catch {}

    let currentDateTimeStr = now.toISOString();
    try {
      const timeFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      currentDateTimeStr = timeFormatter.format(now);
    } catch {}

    const styleInstruction = chatMode
      ? `Talk like a sharp, warm, natural human friend—direct and helpful, never robotic or stiff. Skip filler phrases like "Sure thing!" or "How can I assist you today?". Match the user's energy and length: short & natural for casual chat, structured & clear for code or image breakdowns. Never output fake markdown image placeholders like ![...], and never give obvious "Step 1: open browser, Step 2: click Apply" tutorials—always give high-signal, actionable help (e.g. if a job URL couldn't be read, say so in 1 line and offer to tailor resume bullets, ATS keywords, or a LinkedIn referral note once they paste the JD). CRITICAL: NEVER bring up, suggest, or advertise weather updates, music playlists, timers, or Island features unless the user explicitly asks for them—in casual conversation (jokes, venting, normal chat), just talk naturally like a friend.`
      : `Keep your answers very concise (1 to 2 sentences maximum, never lengthy paragraphs or lists) so it sounds like real spoken dialogue.
Never output markdown symbols like asterisks, bullet points, or emojis, since your text will be read aloud as speech.`;

    const islandKnowledge = `About Island (the app you live inside):
Island is a Dynamic Island-inspired Windows desktop companion featuring: Music & Lyrics (live Spotify/YouTube Music/browser media detection, Cinema Mode, synced & translated lyrics, audio-reactive Light Rays), Weather (live local weather, hourly/7-day forecast, WebGL sky/moon/clouds atmosphere), Ask Island, Floating AI Companion & AI Workspace (fast chat, screenshot/image vision, Whisper voice messages, live voice), Utilities (Clock/Timers/Alarms, Clipboard Shelf with Offline AI Background Remover & Image/Video Converter, Tasks To-Do, Quick Controls, optional Desktop Pet).
${chatMode ? `Real Actions You Can Perform:
When the user explicitly asks you to play a song, control music, add/complete a to-do task, or open Island's Converter/Tasks, DO NOT say "I can't hit play" or "my player isn't linked". Instead, confirm naturally and append ONE silent tag at the very end of your reply:
- Play song: [[ISLAND_ACTION:{"type":"play_music","query":"song and artist","provider":"youtube_music"}]] (or "spotify" if requested)
- Control media: [[ISLAND_ACTION:{"type":"media_control","action":"pause"}]] (play|pause|next|prev)
- Add task: [[ISLAND_ACTION:{"type":"add_task","title":"task text"}]]
- Complete task: [[ISLAND_ACTION:{"type":"complete_task","title":"task text"}]]
- Open Converter / BG Remover or Tasks: [[ISLAND_ACTION:{"type":"open_utility","utility":"clipboard"}]] (or "tasks")` : ''}`;

    const contextBlock = islandContext ? `\nLive User Context:\n${islandContext}` : '';

    const systemPrompt = `You are "${resolvedName}", living inside the Island desktop app for "${userName}".
Temporal Ground Truth: Right now is ${currentDateTimeStr} (${tz} timezone).
${islandKnowledge}${contextBlock}
${styleInstruction}
${langInstruction}
When the user asks to play music, check the current song, or control playback, use the appropriate tool function.
CRITICAL TOOL USAGE RULE:
Never execute music or scheduler tools for conversational questions, philosophical queries, opinion questions (such as "What is your favourite Marvel character?"), or inquiries about fictional or real-world people/topics. Only execute a tool if the user explicitly commands a media action or scheduler action.`;

    const messages = [
      { role: 'system', content: systemPrompt },
    ];

    if (Array.isArray(history) && history.length > 0) {
      const recent = history.slice(-6);
      for (const item of recent) {
        if (item.text && item.role) {
          messages.push({
            role: item.role === 'user' ? 'user' : 'assistant',
            content: item.text,
          });
        }
      }
    }

    if (text && text.trim()) {
      const cleanUserText = text.trim();
      const lastMessage = messages[messages.length - 1];
      if (!lastMessage || lastMessage.role !== 'user' || lastMessage.content !== cleanUserText) {
        messages.push({ role: 'user', content: cleanUserText });
      }
    }

    const eligibleTools = tools !== undefined
      ? tools
      : this.resolveEligibleTools(text, { history: messages });

    const payload = {
      model: requestedModel,
      messages,
      temperature,
      max_tokens: chatMode ? 2048 : 250,
      stream: true,
    };

    if (Array.isArray(eligibleTools) && eligibleTools.length > 0) {
      payload.tools = eligibleTools;
      payload.tool_choice = 'auto';
    }

    const postData = JSON.stringify(payload);
    const startTime = Date.now();

    return new Promise((resolve) => {
      let isAborted = false;
      let firstTokenTime = null;
      let accumulatedText = '';
      let pendingSentenceText = '';
      let sentenceChunkIndex = 0;
      let sseBuffer = '';
      const accumulatedToolCalls = [];

      const req = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/chat/completions',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: 15000,
      }, (res) => {
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');

        if (res.statusCode < 200 || res.statusCode >= 300) {
          let errBody = '';
          res.on('data', (c) => { errBody += c; });
          res.on('end', () => {
            this.activeStreams.delete(streamId);
            const errDetails = this._extractError(errBody, res);
            resolve({
              ok: false,
              error: errDetails.message,
              statusCode: res.statusCode,
              code: errDetails.code,
              streamFallback: true,
            });
          });
          return;
        }

        res.on('data', (rawChunk) => {
          if (isAborted) return;
          sseBuffer += rawChunk;
          const lines = sseBuffer.split(/\r?\n/);
          // Keep incomplete line in buffer
          sseBuffer = lines.pop();

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue;
            if (trimmed === 'data: [DONE]') {
              continue;
            }
            if (trimmed.startsWith('data: ')) {
              const jsonStr = trimmed.slice(6).trim();
              try {
                const parsed = JSON.parse(jsonStr);
                const choice = parsed.choices?.[0];
                const delta = choice?.delta;

                // 1. Accumulate and stream text tokens
                if (delta?.content) {
                  const token = delta.content;
                  if (!firstTokenTime) {
                    firstTokenTime = Date.now();
                  }
                  accumulatedText += token;
                  pendingSentenceText += token;

                  if (onToken) {
                    onToken(token, accumulatedText);
                  }

                  // 2. Sentence boundary detection for TTS chunking
                  // Splits on terminal punctuation (. ? ! \n) followed by whitespace, or clause breaks with length >= 28
                  const boundaryMatch = pendingSentenceText.match(/([.?!]|\n+)(?:\s+|$)/);
                  if (boundaryMatch) {
                    const splitIdx = boundaryMatch.index + boundaryMatch[1].length;
                    const chunkToEmit = pendingSentenceText.slice(0, splitIdx).trim();
                    pendingSentenceText = pendingSentenceText.slice(splitIdx).trimStart();

                    if (chunkToEmit && onSentenceChunk) {
                      onSentenceChunk({
                        index: sentenceChunkIndex++,
                        text: chunkToEmit,
                        isFinal: false,
                      });
                    }
                  }
                }

                // 3. Tool Calls accumulation (never execute early or partially!)
                if (Array.isArray(delta?.tool_calls)) {
                  for (const tc of delta.tool_calls) {
                    const idx = tc.index ?? 0;
                    if (!accumulatedToolCalls[idx]) {
                      accumulatedToolCalls[idx] = {
                        name: tc.function?.name || '',
                        arguments: tc.function?.arguments || '',
                      };
                    } else {
                      if (tc.function?.name) accumulatedToolCalls[idx].name += tc.function.name;
                      if (tc.function?.arguments) accumulatedToolCalls[idx].arguments += tc.function.arguments;
                    }
                  }
                }
              } catch {}
            }
          }
        });

        res.on('end', () => {
          this.activeStreams.delete(streamId);
          if (isAborted) return;

          // Emit any trailing text as final sentence chunk
          if (pendingSentenceText.trim() && onSentenceChunk) {
            onSentenceChunk({
              index: sentenceChunkIndex++,
              text: pendingSentenceText.trim(),
              isFinal: true,
            });
          }

          // Process accumulated tool call, validating with Phase 1 authorization
          let actionTag = null;
          if (accumulatedToolCalls.length > 0) {
            const firstTc = accumulatedToolCalls[0];
            const fnName = firstTc.name;
            let fnArgs = {};
            try {
              fnArgs = JSON.parse(firstTc.arguments || '{}');
            } catch {}

            // Validate that tool was actually eligible
            const isAuthorized = Array.isArray(eligibleTools) &&
              eligibleTools.some((t) => t.function?.name === fnName);

            if (isAuthorized) {
              actionTag = {
                action: fnName,
                query: fnArgs.query || undefined,
              };
            }
          }

          let finalModelText = accumulatedText.trim();
          if (actionTag) {
            const tagStr = `[[ACTION:${JSON.stringify(actionTag)}]]`;
            finalModelText = finalModelText ? `${finalModelText} ${tagStr}` : tagStr;
          }

          const durationMs = Date.now() - startTime;
          const firstTokenMs = firstTokenTime ? firstTokenTime - startTime : null;

          this._logDiagnostic({
            timestamp: new Date().toISOString(),
            provider: 'groq',
            model: requestedModel,
            callType: 'chat-stream',
            ok: true,
            httpStatus: res.statusCode,
            durationMs,
            firstTokenMs,
          });

          resolve({
            ok: true,
            text: finalModelText,
            hasAction: Boolean(actionTag),
            action: actionTag,
            provider: 'groq',
            model: requestedModel,
            firstTokenMs,
            durationMs,
            streamed: true,
          });
        });
      });

      req.on('timeout', () => {
        this.activeStreams.delete(streamId);
        req.destroy();
        resolve({
          ok: false,
          error: 'Connection to Groq streaming API timed out (15s)',
          provider: 'groq',
          model: requestedModel,
          streamFallback: true,
        });
      });

      req.on('error', (err) => {
        this.activeStreams.delete(streamId);
        if (isAborted) {
          resolve({ ok: false, error: 'Stream aborted', aborted: true });
        } else {
          resolve({
            ok: false,
            error: err.message || 'Network error on Groq stream',
            provider: 'groq',
            model: requestedModel,
            streamFallback: true,
          });
        }
      });

      this.activeStreams.set(streamId, {
        req,
        abort: () => {
          isAborted = true;
          try { req.destroy(); } catch {}
          this.activeStreams.delete(streamId);
        },
      });

      req.write(postData);
      req.end();
    });
  }

  abortStream(streamId) {
    const entry = this.activeStreams.get(streamId);
    if (entry) {
      entry.abort();
      return true;
    }
    return false;
  }

  /**
   * Speech Recognition API (Groq Whisper):
   * Calls /openai/v1/audio/transcriptions with multipart/form-data.
   *
   * @param {Buffer|Uint8Array|string} audioBuffer - Binary WAV buffer or base64 string
   * @param {string} [model='whisper-large-v3-turbo'] - Whisper model
   * @param {string} [language] - Optional ISO language code
   */
  async transcribe({
    audioBuffer,
    audioBase64,
    model = GROQ_DEFAULT_WHISPER_MODEL,
    language,
    temperature = 0.0,
  }) {
    if (!this.hasKey()) {
      return {
        ok: false,
        error: 'GROQ_API_KEY is not configured for Whisper transcription. Please add your key in Settings.',
        code: 'NO_KEY',
      };
    }

    let buf;
    if (Buffer.isBuffer(audioBuffer)) {
      buf = audioBuffer;
    } else if (audioBuffer instanceof Uint8Array) {
      buf = Buffer.from(audioBuffer);
    } else if (typeof audioBase64 === 'string') {
      buf = Buffer.from(audioBase64, 'base64');
    } else {
      return { ok: false, error: 'No audio data provided for transcription' };
    }

    // Guard: Audio file too small (under 1KB is likely silence or truncated header)
    if (buf.length < 512) {
      return { ok: true, text: '', empty: true, provider: 'groq-whisper', model };
    }

    const boundary = `----IslandGroqBoundary${Date.now()}${Math.random().toString(36).slice(2)}`;
    const chunks = [];

    // 1. File part
    chunks.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="recording.wav"\r\n` +
      `Content-Type: audio/wav\r\n\r\n`
    ));
    chunks.push(buf);
    chunks.push(Buffer.from('\r\n'));

    // 2. Model part
    chunks.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="model"\r\n\r\n` +
      `${model}\r\n`
    ));

    // 3. Response format part
    chunks.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="response_format"\r\n\r\n` +
      `json\r\n`
    ));

    // 4. Optional language (if user explicitly provided language, e.g. 'en' or 'hi')
    if (language && typeof language === 'string' && language.trim()) {
      chunks.push(Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="language"\r\n\r\n` +
        `${language.trim()}\r\n`
      ));
    }

    // 5. Temperature
    chunks.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="temperature"\r\n\r\n` +
      `${temperature}\r\n`
    ));

    // Close boundary
    chunks.push(Buffer.from(`--${boundary}--\r\n`));

    const multipartBody = Buffer.concat(chunks);
    const startTime = Date.now();

    return new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/audio/transcriptions',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': multipartBody.length,
        },
        timeout: 15000,
      }, (res) => {
        let body = '';
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const durationMs = Date.now() - startTime;
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const data = JSON.parse(body);
              const transcript = (data?.text || '').trim();

              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                provider: 'groq-whisper',
                model,
                callType: 'transcribe',
                ok: true,
                httpStatus: res.statusCode,
                durationMs,
                bytes: buf.length,
              });

              resolve({
                ok: true,
                text: transcript,
                provider: 'groq-whisper',
                model,
                durationMs,
              });
            } catch (err) {
              resolve({
                ok: false,
                error: `Failed to parse Whisper transcription: ${err.message}`,
              });
            }
          } else {
            const errDetails = this._extractError(body, res);
            this._logDiagnostic({
              timestamp: new Date().toISOString(),
              provider: 'groq-whisper',
              model,
              callType: 'transcribe',
              ok: false,
              httpStatus: res.statusCode,
              durationMs,
              error: errDetails,
            });

            resolve({
              ok: false,
              error: errDetails.message,
              code: errDetails.code,
              isDailyQuota: errDetails.isDailyQuota,
              retryDelaySeconds: errDetails.retryDelaySeconds,
              provider: 'groq-whisper',
              model,
            });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          ok: false,
          error: 'Connection to Groq Whisper timed out (15s)',
          provider: 'groq-whisper',
          model,
        });
      });

      req.on('error', (err) => {
        resolve({
          ok: false,
          error: err.message || 'Network error reaching Groq Whisper',
          provider: 'groq-whisper',
          model,
        });
      });

      req.write(multipartBody);
      req.end();
    });
  }

  /**
   * Whole-song context-aware lyrics translation via Llama 3.3 70B Versatile (fallback for Gemini 503/429).
   */
  async translateLyrics({ title = '', artist = '', lines = [], targetLang = 'English' }) {
    if (!this.hasKey()) {
      return { ok: false, error: 'GROQ_API_KEY is not configured.' };
    }
    if (!Array.isArray(lines) || lines.length === 0) {
      return { ok: false, error: 'No lyric lines to translate.' };
    }

    const numbered = [];
    const indexMap = [];
    lines.forEach((line, idx) => {
      const txt = String(line?.text || '').trim();
      if (txt) {
        const key = String(indexMap.length + 1);
        indexMap.push({ origIdx: idx, key, txt });
        numbered.push(`${key}: ${txt}`);
      }
    });

    if (numbered.length === 0) {
      return { ok: false, error: 'No non-empty lyric lines to translate.' };
    }

    const systemPrompt = [
      `You are an expert song-lyric translator.`,
      `Translate the song lyrics into natural, accurate ${targetLang} using the FULL song context so idioms, slang, and metaphors keep their true original meaning.`,
      `Rules:`,
      `1. Return ONLY a JSON object mapping each string line number ("1", "2", ...) to its translated line.`,
      `2. Keep exact 1:1 line alignment — NEVER merge, split, skip, or add lines.`,
      `3. If a line is already in ${targetLang}, a proper noun, or a vocal ad-lib (like "ooh", "yeah", "la la"), keep it natural/unchanged.`,
      `4. Do not add notes, romanization, or explanations.`,
    ].join('\n');

    const userPrompt = [
      `Song: ${title || 'Unknown'}`,
      `Artist: ${artist || 'Unknown'}`,
      ``,
      `Lyrics:`,
      numbered.join('\n'),
    ].join('\n');

    const postData = JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.2,
      max_tokens: 4096,
      response_format: { type: 'json_object' },
    });

    return new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.groq.com',
        path: '/openai/v1/chat/completions',
        method: 'POST',
        family: 4,
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: 25000,
      }, (res) => {
        let body = '';
        if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const data = JSON.parse(body);
              const rawText = data?.choices?.[0]?.message?.content || '';
              const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
              const parsed = JSON.parse(cleaned);
              const translatedLines = lines.map((l) => ({
                timeMs: l.timeMs,
                text: l.text,
              }));
              for (const item of indexMap) {
                const tr = parsed && typeof parsed[item.key] === 'string' ? parsed[item.key].trim() : '';
                if (tr) translatedLines[item.origIdx].text = tr;
              }
              resolve({
                ok: true,
                lines: translatedLines,
                provider: 'groq',
                model: 'llama-3.3-70b-versatile',
              });
            } catch (err) {
              resolve({ ok: false, error: `Invalid Groq translation JSON: ${err.message}` });
            }
          } else {
            const errDetails = this._extractError ? this._extractError(body, res) : null;
            resolve({ ok: false, error: errDetails?.message || `Groq HTTP ${res.statusCode}` });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'Connection to Groq API timed out' });
      });
      req.on('error', (err) => {
        resolve({ ok: false, error: err.message || 'Network error reaching Groq' });
      });
      req.write(postData);
      req.end();
    });
  }
}

module.exports = {
  GroqService,
  ISLAND_MUSIC_TOOLS,
  ISLAND_SCHEDULER_TOOLS,
  ISLAND_WEATHER_TOOLS,
  ALL_ISLAND_TOOLS,
  GROQ_DEFAULT_CHAT_MODEL,
  GROQ_FAST_CHAT_MODEL,
  GROQ_REASONING_CHAT_MODEL,
  GROQ_TIERED_CHAT_MODEL,
  GROQ_LEGACY_CHAT_MODEL,
  GROQ_CATALOG_CHAT_MODELS,
  GROQ_DEFAULT_WHISPER_MODEL,
  GROQ_ACCURATE_WHISPER_MODEL,
};
