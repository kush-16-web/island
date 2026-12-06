'use strict';
// Secure Gemini Voice Service for Island
// Runs strictly in the Electron main process during development and local runtime.
// NEVER exposes GEMINI_API_KEY to the renderer, preload IPC, logs, or bundle.

const fs = require('fs');
const https = require('https');
const path = require('path');
const { app } = require('electron');

class GeminiVoiceService {
  constructor() {
    this.apiKey = this._loadApiKey();
  }

  _loadApiKey() {
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
      return process.env.GEMINI_API_KEY.trim();
    }

    try {
      const candidates = [
        path.join(__dirname, '..', '.env'),
        path.join(process.cwd(), '.env'),
        ...(app && app.getAppPath ? [path.join(app.getAppPath(), '.env')] : []),
      ];

      for (const envPath of candidates) {
        if (fs.existsSync(envPath)) {
          const content = fs.readFileSync(envPath, 'utf8');
          const match = content.match(/^\s*GEMINI_API_KEY\s*=\s*(?:['"](.*?)['"]|([^\r\n#]+))/m);
          if (match) {
            const key = (match[1] || match[2] || '').trim();
            if (key) return key;
          }
        }
      }
    } catch {
      // Ignore read errors
    }

    return null;
  }

  hasKey() {
    return Boolean(this.apiKey && this.apiKey.length > 10);
  }

  /**
   * Safely extract structured error details from Google API responses without leaking secrets.
   */
  _extractErrorDetails(data, res) {
    const errorObj = data && typeof data === 'object' ? data.error : null;
    const httpStatus = res && res.statusCode ? res.statusCode : null;
    const headers = res && res.headers ? res.headers : {};

    let retryDelay = headers['retry-after'] || null;
    let quotaMetric = null;
    let quotaId = null;

    if (errorObj && Array.isArray(errorObj.details)) {
      for (const d of errorObj.details) {
        if (!d || typeof d !== 'object') continue;
        const type = String(d['@type'] || '');

        // 1. RetryInfo (e.g., "4.215s")
        if (type.includes('RetryInfo') && d.retryDelay) {
          retryDelay = String(d.retryDelay);
        }

        // 2. ErrorInfo metadata
        if (d.metadata && typeof d.metadata === 'object') {
          if (d.metadata.quota_metric) {
            quotaMetric = String(d.metadata.quota_metric);
          }
          if (d.metadata.quota_limit || d.metadata.quota_limit_value) {
            quotaId = String(d.metadata.quota_limit || d.metadata.quota_limit_value);
          }
        }

        // 3. QuotaFailure violations
        if (Array.isArray(d.violations) && d.violations.length > 0) {
          const v = d.violations[0];
          if (v && typeof v === 'object') {
            if (!quotaMetric && v.description) {
              const match = String(v.description).match(/quota metric ['"]([^'"]+)['"]/i);
              if (match) quotaMetric = match[1];
            }
            if (!quotaId && v.subject) {
              quotaId = String(v.subject);
            }
          }
        }
      }
    }

    const message = (errorObj && errorObj.message)
      ? String(errorObj.message)
      : (httpStatus ? `HTTP ${httpStatus} from Gemini API` : 'Unknown error');

    const status = (errorObj && errorObj.status) ? String(errorObj.status) : null;
    const code = (errorObj && errorObj.code) ? Number(errorObj.code) : httpStatus;

    let retryDelaySeconds = null;
    let resetAfterSeconds = null;
    let isDailyQuota = false;

    if (retryDelay) {
      const matchS = String(retryDelay).match(/^([0-9.]+)\s*s?$/i);
      if (matchS) {
        retryDelaySeconds = Math.ceil(parseFloat(matchS[1]));
      }
    }
    if (!retryDelaySeconds && message) {
      const matchMsg = message.match(/Please retry in\s+(?:(\d+)h)?(?:(\d+)m)?([0-9.]+)s/i);
      if (matchMsg) {
        const hours = parseInt(matchMsg[1] || '0', 10);
        const mins = parseInt(matchMsg[2] || '0', 10);
        const secs = parseFloat(matchMsg[3] || '0');
        retryDelaySeconds = Math.ceil(hours * 3600 + mins * 60 + secs);
        if (!retryDelay) retryDelay = `${retryDelaySeconds}s`;
      }
    }

    if (retryDelaySeconds !== null) {
      resetAfterSeconds = retryDelaySeconds;
      if (retryDelaySeconds > 90) {
        // Multi-minute/multi-hour delay is a daily quota reset (e.g. 72,947s), NOT a short RPM burst limit
        isDailyQuota = true;
        retryDelaySeconds = null; // Do NOT feed multi-hour delays into an active second countdown timer
      }
    }

    if (code === 429 && (message.includes('Quota exceeded') || message.includes('exceeded your current quota') || isDailyQuota)) {
      isDailyQuota = true;
    }

    return {
      httpStatus,
      status,
      code,
      message,
      quotaMetric,
      quotaId,
      retryDelay,
      retryDelaySeconds,
      resetAfterSeconds,
      isDailyQuota,
    };
  }

  /**
   * Safely extract allowlisted token usage metrics from Google response.
   */
  _extractUsage(data) {
    const meta = data && typeof data === 'object' ? data.usageMetadata : null;
    if (!meta || typeof meta !== 'object') return null;

    return {
      promptTokens: typeof meta.promptTokenCount === 'number' ? meta.promptTokenCount : null,
      outputTokens: typeof meta.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : null,
      thinkingTokens: typeof meta.thinkingTokenCount === 'number' ? meta.thinkingTokenCount : null,
      totalTokens: typeof meta.totalTokenCount === 'number' ? meta.totalTokenCount : null,
    };
  }

  /**
   * Write compact, allowlisted diagnostic record to local JSON Lines file.
   * NEVER dumps prompts, conversation texts, audio data, raw headers, or API keys.
   */
  _logDiagnostic(record) {
    try {
      const logDir = (app && typeof app.getPath === 'function')
        ? app.getPath('userData')
        : path.join(__dirname, '..');
      const logPath = path.join(logDir, 'gemini-diagnostics.jsonl');
      fs.appendFileSync(logPath, JSON.stringify(record) + '\n', 'utf8');
    } catch {
      // Diagnostic logging must never crash the service
    }
  }

  _postJson(endpoint, payload, { model = 'gemini', callType = 'request', timeoutMs = 18000 } = {}) {
    return new Promise((resolve) => {
      if (!this.apiKey) {
        const errorDetails = {
          httpStatus: null,
          status: 'CONFIG_ERROR',
          code: null,
          message: 'GEMINI_API_KEY is not configured in .env. Please add your key to enable Gemini Voice.',
          quotaMetric: null,
          quotaId: null,
          retryDelay: null,
        };
        this._logDiagnostic({
          timestamp: new Date().toISOString(),
          model,
          callType,
          ok: false,
          httpStatus: null,
          durationMs: 0,
          tokens: null,
          error: errorDetails,
        });
        return resolve({
          ok: false,
          error: errorDetails.message,
          errorDetails,
        });
      }

      const postData = JSON.stringify(payload);
      const startTime = Date.now();

      const req = https.request({
        hostname: 'generativelanguage.googleapis.com',
        path: `${endpoint}?key=${this.apiKey}`,
        method: 'POST',
        family: 4,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
        timeout: timeoutMs,
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          const durationMs = Date.now() - startTime;
          try {
            const data = JSON.parse(body);
            if (res.statusCode >= 200 && res.statusCode < 300) {
              const usage = this._extractUsage(data);
              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                model,
                callType,
                ok: true,
                httpStatus: res.statusCode,
                durationMs,
                tokens: usage,
                error: null,
              });
              resolve({ ok: true, data, usage });
            } else {
              const errorDetails = this._extractErrorDetails(data, res);
              this._logDiagnostic({
                timestamp: new Date().toISOString(),
                model,
                callType,
                ok: false,
                httpStatus: res.statusCode,
                durationMs,
                tokens: null,
                error: errorDetails,
              });
              resolve({
                ok: false,
                error: errorDetails.message,
                code: errorDetails.code,
                errorDetails,
              });
            }
          } catch {
            const errorDetails = {
              httpStatus: res.statusCode,
              status: 'PARSE_ERROR',
              code: res.statusCode,
              message: `Invalid response from Gemini (HTTP ${res.statusCode})`,
              quotaMetric: null,
              quotaId: null,
              retryDelay: null,
            };
            this._logDiagnostic({
              timestamp: new Date().toISOString(),
              model,
              callType,
              ok: false,
              httpStatus: res.statusCode,
              durationMs,
              tokens: null,
              error: errorDetails,
            });
            resolve({
              ok: false,
              error: errorDetails.message,
              code: res.statusCode,
              errorDetails,
            });
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        const durationMs = Date.now() - startTime;
        const errorDetails = {
          httpStatus: null,
          status: 'TIMEOUT',
          code: null,
          message: 'Connection to Gemini API timed out',
          quotaMetric: null,
          quotaId: null,
          retryDelay: null,
        };
        this._logDiagnostic({
          timestamp: new Date().toISOString(),
          model,
          callType,
          ok: false,
          httpStatus: null,
          durationMs,
          tokens: null,
          error: errorDetails,
        });
        resolve({
          ok: false,
          error: errorDetails.message,
          errorDetails,
        });
      });

      req.on('error', (err) => {
        const durationMs = Date.now() - startTime;
        const errorDetails = {
          httpStatus: null,
          status: 'NETWORK_ERROR',
          code: null,
          message: err.message || 'Network error reaching Gemini',
          quotaMetric: null,
          quotaId: null,
          retryDelay: null,
        };
        this._logDiagnostic({
          timestamp: new Date().toISOString(),
          model,
          callType,
          ok: false,
          httpStatus: null,
          durationMs,
          tokens: null,
          error: errorDetails,
        });
        resolve({
          ok: false,
          error: errorDetails.message,
          errorDetails,
        });
      });

      req.write(postData);
      req.end();
    });
  }

  /**
   * Conversational Speech Engine:
   * 1. Takes user audio or text input + multi-turn history.
   * 2. Calls gemini-3.5-flash for natural conversational intelligence (English/Hindi/Hinglish).
   * 3. Calls gemini-3.8-flash-tts for native speech synthesis (audio/wav).
   */
  async processSpeech({
    audioData,
    text,
    history = [],
    assistantName,
    petName,
    userName = 'Friend',
    voice = 'Despina',
    skipTts = false,
    ttsEngine = 'gemini',
    language = 'en',
  }) {
    if (!this.hasKey()) {
      return {
        ok: false,
        error: 'GEMINI_API_KEY not found in .env. Please check your API key configuration.',
      };
    }

    try {
      // 1. Build conversation contents
      const resolvedName = (assistantName || petName || 'Assistant').trim();
      const preferredLang = (language || 'en').toLowerCase();
      const langInstruction = preferredLang === 'en'
        ? `Default to English for all responses. You naturally understand Hindi, Hinglish, and other languages, but only switch languages when the user clearly and intentionally speaks in that language or asks you to speak in it. Never switch languages due to a single foreign word, proper noun, song title (e.g. Pashmina), or noisy transcription.`
        : preferredLang === 'hi'
          ? `Respond naturally in Hindi or Hinglish. If the user addresses you in English, respond in English.`
          : `Default to English, but naturally accommodate the language intentionally used by the user. Do not switch languages on isolated proper nouns or song titles.`;

      const systemPrompt = `You are "${resolvedName}", an intelligent, witty, warm and concise desktop companion living inside Island for your human friend "${userName}".
Keep your answers very concise (1 to 2 sentences maximum, never lengthy paragraphs or lists) so it sounds like real spoken dialogue.
${langInstruction}
Never output markdown symbols like asterisks, bullet points, or emojis, since your text will be read aloud as speech.

You can also control Island's music playback and favorites. When the user requests a music command, append a single action tag at the end of your response:
[[ACTION:{"action":"<action_name>","query":"<track name or artist if applicable>"}]]

Supported actions:
- play_track (query: track name or artist)
- play_favorite (query: track name or artist specifically from user's favorites)
- play_random_favorite (no query)
- pause
- resume
- next_track
- previous_track
- get_current_track
- add_current_to_favorites
- remove_current_from_favorites
- show_favorites
- list_favorites
- count_favorites
- set_timer (durationMs: milliseconds, label?: string)
- set_alarm (time: "HH:MM", label?: string)
- cancel_timer (label?: string)
- cancel_alarm (time?: "HH:MM", label?: string)
- get_schedule_status (target: "timer" | "alarm" | "all")

For normal conversation, NEVER include an [[ACTION:...]] tag.`;

      const contents = [];

      // Include recent multi-turn history (up to last 6 turns for context)
      if (Array.isArray(history) && history.length > 0) {
        const recent = history.slice(-6);
        for (const item of recent) {
          if (item.text && item.role) {
            contents.push({
              role: item.role === 'user' ? 'user' : 'model',
              parts: [{ text: item.text }],
            });
          }
        }
      }

      // Current user turn (deduplicate if history already included this exact turn)
      const lastContent = contents[contents.length - 1];
      const isDuplicateText = text && lastContent?.role === 'user' && lastContent?.parts?.[0]?.text === text;

      if (!isDuplicateText) {
        const userParts = [];
        if (audioData) {
          userParts.push({
            inlineData: {
              mimeType: 'audio/wav',
              data: audioData,
            },
          });
        }
        if (text) {
          userParts.push({ text });
        } else if (audioData) {
          userParts.push({ text: `Listen carefully to my voice and respond to me, ${userName}, in under 2 sentences.` });
        }

        if (userParts.length > 0) {
          contents.push({
            role: 'user',
            parts: userParts,
          });
        }
      }

      // 2. Query gemini-3.5-flash
      const chatRes = await this._postJson(
        '/v1beta/models/gemini-3.5-flash:generateContent',
        {
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents,
        },
        { model: 'gemini-3.5-flash', callType: 'chat' }
      );

      if (!chatRes.ok) {
        // Translate error cleanly for user display while preserving diagnostic detail
        let userFacingError = chatRes.error;
        const isDaily = chatRes.errorDetails?.isDailyQuota || Boolean(chatRes.error?.includes('exceeded your current quota'));
        if (isDaily) {
          userFacingError = 'Gemini daily free-tier quota exhausted (20 requests/day limit reached). Quota resets at midnight UTC. You can switch to Groq or local commands in Settings.';
        } else if (chatRes.error?.includes('Resource has been exhausted') || chatRes.code === 429) {
          userFacingError = 'Gemini rate limit reached. Please wait a moment and retry.';
        } else if (chatRes.code === 503 || chatRes.error?.includes('high demand')) {
          userFacingError = 'Gemini is temporarily experiencing high traffic. Please retry in a few seconds.';
        }
        return {
          ok: false,
          error: userFacingError,
          failedModel: 'gemini-3.5-flash',
          stage: 'chat',
          isDailyQuota: isDaily,
          errorDetails: chatRes.errorDetails || null,
          retryDelaySeconds: isDaily ? 0 : Math.min(60, chatRes.errorDetails?.retryDelaySeconds || (chatRes.code === 429 ? 30 : null)),
          usage: chatRes.usage || null,
        };
      }

      const replyText = chatRes.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
        || `Meow! I'm here beside you, ${userName}!`;

      // Check if response contains an action tag.
      // If an action is requested, we do NOT synthesize assumed audio yet;
      // the client must execute the real action first, so spoken confirmation is 100% grounded in truth.
      const hasAction = /\[\[ACTION:\s*\{[\s\S]*?\}\s*\]\]/i.test(replyText);
      if (hasAction) {
        return {
          ok: true,
          text: replyText,
          hasAction: true,
          audioBase64: null,
          mimeType: 'audio/wav',
          provider: 'gemini',
          chatUsage: chatRes.usage || null,
          ttsUsage: null,
          ttsError: null,
        };
      }

      // 3. Synthesize speech using gemini-3.8-flash-tts ONLY if not using Kokoro/Windows and TTS is not skipped
      if (skipTts || ttsEngine === 'kokoro' || ttsEngine === 'windows' || ttsEngine === 'none') {
        return {
          ok: true,
          text: replyText,
          hasAction: false,
          audioBase64: null,
          mimeType: 'audio/wav',
          provider: 'gemini',
          chatUsage: chatRes.usage || null,
          ttsUsage: null,
          ttsError: null,
        };
      }

      const ttsRes = await this._postJson(
        '/v1beta/models/gemini-3.8-flash-tts:generateContent',
        {
          contents: [
            { parts: [{ text: replyText }] },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voice || 'Despina',
                },
              },
            },
          },
        },
        { model: 'gemini-3.8-flash-tts', callType: 'tts' }
      );

      let audioBase64 = null;
      let mimeType = 'audio/wav';
      let ttsDiagnostics = null;

      if (ttsRes.ok) {
        const audioPart = ttsRes.data?.candidates?.[0]?.content?.parts?.[0];
        if (audioPart?.inlineData?.data) {
          audioBase64 = audioPart.inlineData.data;
          mimeType = audioPart.inlineData.mimeType || 'audio/wav';
        }
      } else {
        // TTS failed: preserve existing text-only fallback, but provide diagnostic details
        ttsDiagnostics = {
          failedModel: 'gemini-3.8-flash-tts',
          stage: 'tts',
          error: ttsRes.error,
          errorDetails: ttsRes.errorDetails || null,
          retryDelaySeconds: ttsRes.errorDetails?.retryDelaySeconds || (ttsRes.code === 429 ? 40 : null),
        };
      }

      return {
        ok: true,
        text: replyText,
        audioBase64,
        mimeType,
        provider: 'gemini',
        chatUsage: chatRes.usage || null,
        ttsUsage: ttsRes.usage || null,
        ttsError: ttsDiagnostics,
      };
    } catch (err) {
      return {
        ok: false,
        error: err.message || 'Unexpected error in Gemini Voice Service',
        stage: 'general',
      };
    }
  }

  async synthesizeSpeech({ text, voice = 'Despina' }) {
    if (!this.hasKey()) {
      return { ok: false, error: 'GEMINI_API_KEY is not configured in .env.' };
    }

    const ttsRes = await this._postJson(
      '/v1beta/models/gemini-3.8-flash-tts:generateContent',
      {
        contents: [
          { parts: [{ text }] },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voice || 'Despina',
              },
            },
          },
        },
      },
      { model: 'gemini-3.8-flash-tts', callType: 'tts' }
    );

    if (ttsRes.ok) {
      const audioPart = ttsRes.data?.candidates?.[0]?.content?.parts?.[0];
      if (audioPart?.inlineData?.data) {
        return {
          ok: true,
          audioBase64: audioPart.inlineData.data,
          mimeType: audioPart.inlineData.mimeType || 'audio/wav',
          usage: ttsRes.usage || null,
        };
      }
    }

    return {
      ok: false,
      error: ttsRes.error || 'Failed to synthesize speech',
      failedModel: 'gemini-3.8-flash-tts',
      stage: 'tts',
      errorDetails: ttsRes.errorDetails || null,
      retryDelaySeconds: ttsRes.errorDetails?.retryDelaySeconds || (ttsRes.code === 429 ? 40 : null),
    };
  }

  /**
   * Translate full song lyrics into English (or targetLang) using whole-song context
   * while preserving exact 1:1 line indices for time-synced playback.
   */
  async translateLyrics({ title = '', artist = '', lines = [], targetLang = 'English' }) {
    if (!this.hasKey()) {
      return { ok: false, error: 'GEMINI_API_KEY is not configured in .env.' };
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

    const basePayload = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    };

    const models = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];
    let lastErr = null;
      for (const model of models) {
        const payload = basePayload;
        const res = await this._postJson(
          `/v1beta/models/${model}:generateContent`,
          payload,
          { model, callType: 'lyrics-translate', timeoutMs: 30000 }
        );
        if (res.ok) {
          const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
          try {
            const parsed = JSON.parse(cleaned);
            const translatedLines = lines.map((l) => ({
              timeMs: l.timeMs,
              text: l.text,
            }));
            for (const item of indexMap) {
              const tr = parsed && typeof parsed[item.key] === 'string' ? parsed[item.key].trim() : '';
              if (tr) {
                translatedLines[item.origIdx].text = tr;
              }
            }
            return {
              ok: true,
              lines: translatedLines,
              model,
              usage: res.usage || null,
            };
          } catch (parseErr) {
            lastErr = `Invalid translation JSON: ${parseErr.message}`;
          }
        } else {
          lastErr = res.error || `HTTP ${res.code}`;
          // Don't retry another model on quota/auth errors
          if (res.code === 401 || res.code === 403 || res.code === 429) break;
        }
      }

      return { ok: false, error: lastErr || 'Translation failed.' };
    }

  /**
   * Multimodal text + image chat via Gemini.
   */
  async chat({
    text = '',
    history = [],
    imageBase64 = null,
    imageMimeType = 'image/png',
    assistantName = 'Island',
    userName = 'Friend',
    islandContext = null,
    webSearch = false,
  }) {
    if (!this.hasKey()) {
      return { ok: false, error: 'GEMINI_API_KEY is not configured in .env.', code: 'NO_KEY' };
    }

    const contents = [];
    if (Array.isArray(history)) {
      for (const item of history.slice(-8)) {
        if (!item?.text) continue;
        contents.push({
          role: item.role === 'user' ? 'user' : 'model',
          parts: [{ text: item.text }],
        });
      }
    }

    const userParts = [];
    const promptText = (text && text.trim()) ? text.trim() : (imageBase64 ? 'Analyze this image and help the user.' : '');
    if (promptText) userParts.push({ text: promptText });
    if (imageBase64) {
      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      userParts.push({
        inlineData: {
          mimeType: imageMimeType || 'image/png',
          data: cleanBase64,
        },
      });
    }
    if (userParts.length === 0) {
      return { ok: false, error: 'Empty message.' };
    }
    contents.push({ role: 'user', parts: userParts });

    const contextBlock = islandContext ? `\nLive User Context:\n${islandContext}` : '';
    const payload = {
      systemInstruction: {
        parts: [{
          text: `You are "${assistantName}", living inside the Island desktop app (a Dynamic Island-inspired Windows companion with Music/Lyrics, Weather, Ask Island, Floating AI Companion, AI Workspace, Timers, Clipboard Shelf with Offline AI Background Remover & Image/Video Converter, Tasks To-Do, Quick Controls, and Desktop Pet) for "${userName}".${contextBlock}\nReal Actions You Can Perform: When the user explicitly asks to play a song, control playback, add/complete a task, or open Island's Converter/Tasks, confirm naturally and append ONE silent tag at the end: [[ISLAND_ACTION:{"type":"play_music","query":"song","provider":"youtube_music"}]] or {"type":"media_control","action":"pause"} or {"type":"add_task","title":"..."} or {"type":"open_utility","utility":"clipboard|tasks"}.\nTalk like a sharp, warm, natural human friend—direct and concise, never robotic. Never output fake ![...] image placeholders or obvious "Step 1: open browser" tutorials—give high-signal actionable help (if a URL couldn't be read, say so honestly and ask for the pasted text/resume). NEVER bring up weather, music playlists, timers, or Island features unless the user explicitly asks for them. When an image is attached, examine its actual details carefully before answering.`,
        }],
      },
      contents,
      ...(webSearch ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: { temperature: 0.6, maxOutputTokens: 1400 },
    };

    const models = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];
    let lastErr = null;
    for (const model of models) {
      const res = await this._postJson(
        `/v1beta/models/${model}:generateContent`,
        payload,
        { model, callType: webSearch ? 'chat-web' : 'chat', timeoutMs: 25000 }
      );
      if (res.ok) {
        const candidate = res.data?.candidates?.[0];
        const reply = candidate?.content?.parts
          ?.map((p) => p?.text || '')
          .join('')
          .trim() || '';

        // Extract real verified URLs from Google Search grounding metadata
        const rawChunks = candidate?.groundingMetadata?.groundingChunks || [];
        const seenUrls = new Set();
        const sources = [];
        for (const ch of rawChunks) {
          const url = ch?.web?.uri;
          if (!url || seenUrls.has(url)) continue;
          seenUrls.add(url);
          let domain = '';
          try {
            domain = new URL(url).hostname.replace(/^www\./, '');
          } catch {}
          sources.push({
            title: ch?.web?.title || domain || 'Source',
            url,
            domain,
          });
        }

        return { ok: true, reply, model, provider: 'gemini', sources };
      }
      lastErr = res.error || `HTTP ${res.code}`;
      if (res.code === 401 || res.code === 403 || res.code === 429) break;
    }

    return { ok: false, error: lastErr || 'Gemini chat failed.' };
  }
  }

    module.exports = { GeminiVoiceService };
