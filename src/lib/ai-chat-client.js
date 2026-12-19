import { getCurrentWeather, getUserLocation } from './weather/weather';
import { addTask, getTasks, toggleTask, toggleFocusTask } from './tasks';

/**
 * Shared client helpers for Island Chat AI (Notch Chat + AI Workspace):
 * - Text & Image chat routing across Groq (with auto-Vision fallback) and Gemini
 * - Live Island context (saved city, live weather, playing track) + WeatherCard attachment
 * - Image-only file/clipboard reader (videos intentionally excluded)
 * - Short mic recording -> Groq Whisper transcription
 */

const WEATHER_INTENT_RE = /\b(weather|forecast|temperature|temp\b|raining|rain\s+(?:today|tomorrow|outside|in\b)|how'?s\s+the\s+weather|weather\s+update)\b/i;

async function executeMusicIntent(userText = '') {
  const t = String(userText || '').trim();
  if (!t) return null;

  // 1. Direct media transport controls (pause, resume, next, previous)
  if (/^(?:pause|stop)\s*(?:the\s*)?(?:music|song|track|audio)?$/i.test(t)) {
    window.island?.media?.control?.('pause');
    return 'Action Executed: Paused the currently playing media.';
  }
  if (/^(?:resume|unpause)\s*(?:the\s*)?(?:music|song|track|audio)?$/i.test(t)) {
    window.island?.media?.control?.('play');
    return 'Action Executed: Resumed media playback.';
  }
  if (/^(?:next|skip)\s*(?:the\s*)?(?:music|song|track)?$/i.test(t)) {
    window.island?.media?.control?.('next');
    return 'Action Executed: Skipped to the next track.';
  }
  if (/^(?:prev|previous|back)\s*(?:the\s*)?(?:music|song|track)?$/i.test(t)) {
    window.island?.media?.control?.('prev');
    return 'Action Executed: Went back to the previous track.';
  }

  // 2. Play / open a song on YouTube Music or Spotify
  const playMatch = t.match(/^(?:can\s+u\s+|can\s+you\s+|please\s+)?(?:play|open|put\s+on|queue)\s+(.+?)(?:\s+on\s+(spotify|youtube\s*music|yt\s*music|youtube))?[.!?]*$/i);
  if (!playMatch) return null;

  let query = (playMatch[1] || '').trim();
  const providerHint = (playMatch[2] || '').toLowerCase();
  query = query.replace(/\s+on\s+(spotify|youtube\s*music|yt\s*music|youtube)$/i, '').trim();
  if (!query || /^(?:music|a\s+song|something|it|them|those)$/i.test(query)) {
    if (/^(?:music|it)$/i.test(query)) {
      window.island?.media?.control?.('play');
      return 'Action Executed: Resumed media playback.';
    }
    return null;
  }

  if (providerHint.includes('spotify')) {
    window.island?.media?.openUrl?.(`spotify:search:${encodeURIComponent(query)}`);
    return `Action Executed: Opened "${query}" in Spotify.`;
  }

  try {
    const resolved = await window.island?.media?.resolveYouTubeId?.(query);
    const ytId = typeof resolved === 'string' ? resolved : resolved?.videoId || resolved?.id;
    if (ytId) {
      window.island?.media?.openUrl?.(`https://music.youtube.com/watch?v=${encodeURIComponent(ytId)}`);
      return `Action Executed: Opened "${query}" on YouTube Music.`;
    }
  } catch {}

  window.island?.media?.openUrl?.(`https://music.youtube.com/search?q=${encodeURIComponent(query)}`);
  return `Action Executed: Opened YouTube Music search for "${query}".`;
}

async function buildLiveIslandContext(userText = '', onStep = null) {
  const lines = [];
  let weatherCard = null;

  try {
    const loc = getUserLocation();
    if (loc?.city) {
      lines.push(`User's Saved Location: ${loc.city}${loc.country ? `, ${loc.country}` : ''}`);
    }
  } catch {}

  try {
    const state = await window.island?.getState?.();
    if (state?.media?.active && state.media?.title) {
      lines.push(`Currently Playing: "${state.media.title}"${state.media.artist ? ` by ${state.media.artist}` : ''} (${state.media.playing ? 'Playing' : 'Paused'})`);
    } else {
      lines.push('Currently Playing: Nothing playing right now.');
    }
  } catch {}

  try {
    const actionNote = await executeMusicIntent(userText);
    if (actionNote) lines.push(actionNote);
  } catch {}

  if (/\b(task|tasks|todo|to-do|reminder)\b/i.test(userText)) {
    onStep?.('Checking your tasks…');
    try {
      const list = getTasks();
      const pending = list.filter((t) => !t.completed).map((t) => t.title);
      const completed = list.filter((t) => t.completed).map((t) => t.title);
      lines.push(`Tasks Summary: ${list.length} total (${completed.length} completed, ${pending.length} pending).`);
      lines.push(pending.length > 0 ? `User's Pending Tasks: ${pending.slice(0, 10).join(', ')}` : 'User has no pending tasks.');
      if (completed.length > 0) lines.push(`User's Completed Tasks: ${completed.slice(0, 6).join(', ')}`);
    } catch {}
  }

  lines.push('Island Actions: You can emit [[ACTION:{"type":"play_music","query":"song name artist"}]], [[ACTION:{"type":"media_control","action":"play|pause|next|prev"}]], [[ACTION:{"type":"add_task","title":"..."}]], [[ACTION:{"type":"complete_task","title":"..."}]], [[ACTION:{"type":"focus_task","title":"..."}]], [[ACTION:{"type":"set_timer","durationMs":600000,"label":"..."}]], [[ACTION:{"type":"set_alarm","time":"HH:MM","label":"..."}]], [[ACTION:{"type":"youtube_search","query":"..."}]], or [[ACTION:{"type":"open_app","app":"spotify|chrome|vscode|notepad|calculator|explorer|settings"}]] when the user asks to perform those actions.');

  try {
    const urlMatch = userText.match(/https?:\/\/[^\s)]+/i);
    if (urlMatch && window.island?.shelf?.fetchUrlText) {
      onStep?.(`Reading link (${urlMatch[0].slice(0, 32)}…)`);
      const fetched = await window.island.shelf.fetchUrlText(urlMatch[0]);
      if (fetched?.ok && fetched.text) {
        lines.push(`Extracted Page Content from ${urlMatch[0]}:\n${fetched.text}`);
      } else {
        lines.push(`URL Note: User pasted ${urlMatch[0]}, but its content could not be read directly (likely JS-rendered or blocked). Be honest about this in 1 line and offer practical next steps instead of generic browser instructions.`);
      }
    }
  } catch {}

  if (WEATHER_INTENT_RE.test(userText)) {
    onStep?.('Checking live weather…');
    try {
      const cityMatch = userText.match(/\b(?:in|at|for)\s+([a-zA-Z][a-zA-Z\s]{1,26})(?:\?|$|\.|!|,)/i);
      const explicitCity = cityMatch?.[1]?.trim();
      const queryCity = explicitCity && !/^(my|here|current|local|this)\b/i.test(explicitCity) ? explicitCity : null;
      const w = await getCurrentWeather(queryCity);
      if (w && w.ok !== false && w.temperature !== undefined) {
        weatherCard = w;
        lines.push(
          `Live Weather for ${w.city || 'user location'}: ${w.temperature}°C, ${w.condition || 'Clear'}` +
          `${w.high !== undefined && w.low !== undefined ? `, High ${w.high}°C / Low ${w.low}°C` : ''}` +
          `${w.humidity !== undefined ? `, Humidity ${w.humidity}%` : ''}` +
          `${w.windSpeed !== undefined ? `, Wind ${w.windSpeed} km/h` : ''}.`
        );
      }
    } catch {}
  }

  return {
    islandContext: lines.join('\n'),
    weatherCard,
  };
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export function isAllowedImageFile(file) {
  if (!file) return false;
  if (ALLOWED_IMAGE_TYPES.has(file.type)) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(file.name || '');
}

export function isAllowedDocumentFile(file) {
  if (!file) return false;
  return /\.(pdf|txt|md|csv|json)$/i.test(file.name || '') ||
    ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json'].includes(file.type);
}

export async function readDocumentFileAsAttachment(file) {
  if (!isAllowedDocumentFile(file)) {
    throw new Error('Supported documents: PDF, TXT, MD, CSV, JSON.');
  }
  const name = file.name || 'document';
  const isPdf = /\.pdf$/i.test(name) || file.type === 'application/pdf';
  if (isPdf) {
    const filePath = (typeof window.island?.getPathForFile === 'function' ? window.island.getPathForFile(file) : '') || file.path || '';
    if (filePath && window.island?.extractDocumentText) {
      const res = await window.island.extractDocumentText(filePath);
      if (res?.ok && res.text) {
        return { name, kind: 'pdf', text: res.text.slice(0, 8000) };
      }
      throw new Error(res?.error || 'Could not extract text from this PDF.');
    }
    throw new Error('PDF path unavailable — please drop or browse a local PDF file.');
  }
  const rawText = await file.text();
  return { name, kind: 'text', text: String(rawText || '').slice(0, 8000) };
}

export function readImageFileAsAttachment(file) {
  return new Promise((resolve, reject) => {
    if (!isAllowedImageFile(file)) {
      reject(new Error('Only image files (PNG, JPG, WebP, GIF) are supported right now.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      resolve({
        name: file.name || 'image.png',
        mimeType: file.type || 'image/png',
        dataUrl,
        base64,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function runIslandAction(action) {
  if (!action || typeof action !== 'object') return;
  const type = String(action.type || '').toLowerCase();
  try {
    if (type === 'play_music' && action.query) {
      const query = String(action.query).trim();
      const provider = String(action.provider || '').toLowerCase();
      if (provider.includes('spotify')) {
        window.island?.media?.openUrl?.(`spotify:search:${encodeURIComponent(query)}`);
        return;
      }
      try {
        const resolved = await window.island?.media?.resolveYouTubeId?.(query);
        const ytId = typeof resolved === 'string' ? resolved : resolved?.videoId || resolved?.id;
        if (ytId) {
          window.island?.media?.openUrl?.(`https://music.youtube.com/watch?v=${encodeURIComponent(ytId)}`);
          return;
        }
      } catch {}
      window.island?.media?.openUrl?.(`https://music.youtube.com/search?q=${encodeURIComponent(query)}`);
    } else if (type === 'media_control' && action.action) {
      window.island?.media?.control?.(String(action.action));
    } else if (type === 'add_task' && action.title) {
      addTask(String(action.title).trim());
      window.dispatchEvent(new CustomEvent('island:tasks-updated'));
    } else if (type === 'complete_task' && action.title) {
      const needle = String(action.title).trim().toLowerCase();
      const match = getTasks().find((t) => !t.completed && t.title.toLowerCase().includes(needle));
      if (match) {
        toggleTask(match.id);
        window.dispatchEvent(new CustomEvent('island:tasks-updated'));
      }
    } else if (type === 'focus_task' && action.title) {
      const needle = String(action.title).trim().toLowerCase();
      const match = getTasks().find((t) => !t.completed && t.title.toLowerCase().includes(needle));
      if (match && !match.focused) {
        toggleFocusTask(match.id);
        window.dispatchEvent(new CustomEvent('island:tasks-updated'));
      }
    } else if (type === 'youtube_search' && action.query) {
      await window.island?.ultron?.runAction?.({ type: 'youtube_search', query: String(action.query).trim() });
    } else if (type === 'open_app' && action.app) {
      await window.island?.ultron?.runAction?.({ type: 'open_app', app: String(action.app).trim() });
    } else if (type === 'set_timer' && (action.durationMs || action.seconds || action.minutes)) {
      const ms = Number(action.durationMs) || (Number(action.minutes) * 60000) || (Number(action.seconds) * 1000);
      if (Number.isFinite(ms) && ms >= 1000) {
        await window.island?.scheduler?.addTimer?.({
          durationMs: ms,
          label: String(action.label || 'Timer').slice(0, 48),
        });
      }
    } else if (type === 'set_alarm' && action.time) {
      const rawTime = String(action.time).trim();
      const hhmm = rawTime.match(/^(\d{1,2}):(\d{2})$/);
      if (hhmm) {
        const formatted = `${String(hhmm[1]).padStart(2, '0')}:${hhmm[2]}`;
        await window.island?.scheduler?.addAlarm?.({
          time: formatted,
          label: String(action.label || 'Alarm').slice(0, 48),
          days: Array.isArray(action.days) ? action.days : [],
        });
      }
    } else if (type === 'open_utility' && action.utility) {
      window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: String(action.utility) } }));
    }
  } catch {}
}

function stripAndExtractActions(rawText = '') {
  let clean = String(rawText || '');
  const actions = [];
  clean = clean.replace(/\[\[(?:ISLAND_)?ACTION:([\s\S]*?)\]\]/g, (_, jsonStr) => {
    try {
      actions.push(JSON.parse(jsonStr.trim()));
    } catch {}
    return '';
  });
  clean = clean.replace(/\[\[(?:ISLAND_)?ACTION:[\s\S]*$/g, '');
  return { cleanText: clean.trim(), actions };
}

function resolveChatModel() {
  try {
    const saved = localStorage.getItem('island_groq_chat_model');
    if (!saved || saved === 'openai/gpt-oss-20b') {
      localStorage.setItem('island_groq_chat_model', 'openai/gpt-oss-120b');
      return 'openai/gpt-oss-120b';
    }
    return saved;
  } catch {
    return 'openai/gpt-oss-120b';
  }
}

function shouldAutoWebSearch(text) {
  const q = String(text || '').trim().toLowerCase();
  if (!q || q.length < 5) return false;
  return /\b(search|google|browse|look up|check online|check web|check youtube|check if|openings|vacancies|hiring|job listings|jobs in|find .+ jobs|current|right now|today|try now|try again|tell me about|who is|who was|who sang|which movie|which film|which song|is .+ live|still live|streaming|latest|news|price of|score|release date|cast of|director of|lyrics of|known as|aka)\b/i.test(q);
}

function buildWebSearchQuery(text, history = []) {
  const clean = String(text || '').trim();
  const isVagueFollowUp = clean.length < 48 && /\b(try|again|now|check|search|it|that|this|role|able)\b/i.test(clean);
  if (isVagueFollowUp && Array.isArray(history) && history.length > 0) {
    const prevUser = [...history].reverse().find((m) => m && m.role === 'user' && m.text && m.text.trim().length > 12);
    if (prevUser) {
      return `${prevUser.text.trim().slice(0, 120)} ${clean}`.slice(0, 180);
    }
  }
  return clean.slice(0, 180);
}

export async function sendChatMessage({ text, history = [], image = null, webSearch = false, _context = null }) {
  const preferredProvider = localStorage.getItem('island_chat_provider') || 'groq';
  const groqModel = resolveChatModel();
  const language = localStorage.getItem('island_speech_language') || 'en';
  const userName = localStorage.getItem('island_user_name') || 'Friend';
  const assistantName = localStorage.getItem('island_assistant_name') || 'Island';

  const { islandContext, weatherCard } = _context || await buildLiveIslandContext(text);

  const cleanHistory = history
    .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  const tryGroq = async (extraCtx = null) => {
    if (!window.island?.groq?.chat) return { ok: false, error: 'Groq chat unavailable' };
    return window.island.groq.chat({
      text,
      history: cleanHistory,
      assistantName,
      userName,
      model: groqModel,
      language,
      imageBase64: image?.base64 || null,
      imageMimeType: image?.mimeType || 'image/png',
      tools: [],
      chatMode: true,
      islandContext: extraCtx || islandContext,
    });
  };

  const tryGemini = async () => {
    if (!window.island?.gemini?.chat) return { ok: false, error: 'Gemini chat unavailable' };
    return window.island.gemini.chat({
      text,
      history: cleanHistory,
      assistantName,
      userName,
      imageBase64: image?.base64 || null,
      imageMimeType: image?.mimeType || 'image/png',
      islandContext,
      webSearch,
    });
  };

  // Only route to Gemini when Web Search is explicitly toggled ON (or user chose Gemini)
  const useGeminiFirst = webSearch || preferredProvider === 'gemini';
  const primary = useGeminiFirst ? tryGemini : tryGroq;

  const res = await primary();
  if (res?.ok && res.reply) {
    const { cleanText, actions } = stripAndExtractActions(res.reply);
    for (const act of actions) await runIslandAction(act);
    return { ...res, reply: cleanText || res.reply, weather: weatherCard };
  }

  // If Web Search was requested and Gemini failed (e.g. 429 quota), run free DuckDuckGo search + Groq
  let fallbackSources = null;
  let fallbackContext = islandContext;
  if (webSearch && window.island?.webSearch) {
    try {
      const ws = await window.island.webSearch(text);
      if (ws?.ok && Array.isArray(ws.results) && ws.results.length > 0) {
        fallbackSources = ws.results.map((r) => ({ title: r.title, url: r.url, domain: r.domain }));
        const formattedResults = ws.results
          .map((r, i) => `${i + 1}. ${r.title} (${r.domain || r.url})\nURL: ${r.url}\nSnippet: ${r.snippet || ''}`)
          .join('\n\n');
        fallbackContext = `${islandContext || ''}\n\nLive Web Search Results (use these to answer accurately with current info):\n${formattedResults}`;
      }
    } catch {}
  }

  const fb = useGeminiFirst ? await tryGroq(fallbackContext) : await tryGemini();
  if (fb?.ok && fb.reply) {
    const { cleanText, actions } = stripAndExtractActions(fb.reply);
    for (const act of actions) await runIslandAction(act);
    return {
      ...fb,
      reply: cleanText || fb.reply,
      weather: weatherCard,
      ...(fallbackSources ? { sources: fallbackSources } : {}),
    };
  }

  return res?.error ? res : (fb || { ok: false, error: 'No AI provider responded. Check .env keys.' });
}

async function rewriteSearchQueryWithLlm(text, history = []) {
  const fallback = buildWebSearchQuery(text, history);
  if (!window.island?.groq?.chat) return fallback;
  try {
    const recent = (Array.isArray(history) ? history : [])
      .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
      .slice(-4)
      .map((m) => ({ role: m.role, text: m.text.slice(0, 240) }));
    const res = await window.island.groq.chat({
      text: `Rewrite the user's latest message into a concise 4-10 word Google search query using the conversation context if needed (e.g. "my role", "that song", "it", "try now"). Output ONLY the raw search query, no quotes, no explanation.\n\nLatest message: ${text}`,
      history: recent,
      model: 'openai/gpt-oss-20b',
      chatMode: false,
      tools: [],
      islandContext: 'You are a search query rewriter. Return only the clean search keywords.',
    });
    const out = String(res?.reply || '').trim().replace(/^["'`]|["'`]$/g, '').split('\n')[0].trim();
    if (out && out.length >= 3 && out.length <= 120) return out;
  } catch {}
  return fallback;
}

function redactClientSecrets(text) {
  let out = String(text || '');
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|tvly-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g, '[REDACTED_KEY]');
  out = out.replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]');
  out = out.replace(/\b(otp|verification code|pin)\s*(?:is|:)?\s*\d{4,8}\b/gi, '$1 [REDACTED]');
  return out;
}

export async function sendChatMessageStream({ text, history = [], image = null, document = null, webSearch = false, voiceMode = false, onToken = null, onStep = null }) {
  const safeText = redactClientSecrets(text);
  const preferredProvider = localStorage.getItem('island_chat_provider') || 'groq';
  const groqModel = voiceMode ? 'llama-3.1-8b-instant' : resolveChatModel();
  const language = localStorage.getItem('island_speech_language') || 'en';
  const userName = localStorage.getItem('island_user_name') || 'Friend';
  const assistantName = localStorage.getItem('island_assistant_name') || 'Island';

  // 1. 0ms Local Command Router (runs before any LLM, 0 tokens)
  if (!image && !document && window.island?.ultron?.runLocal) {
    try {
      const localRes = await window.island.ultron.runLocal(text);
      if (localRes?.handled) {
        onStep?.('Executed locally (0 tokens)');
        onToken?.(localRes.reply);
        return {
          ok: true,
          reply: localRes.reply,
          model: 'local-ultron',
          confirmAction: localRes.needsConfirm ? localRes.action : null,
          confirmLabel: localRes.confirmLabel || null,
        };
      }
    } catch {}
  }

  // 1b. Direct music playback/transport short-circuit (0 LLM wait!)
  if (!image && !document) {
    try {
      const musicReply = await executeMusicIntent(text);
      if (musicReply) {
        const cleanMusic = musicReply.replace(/^Action Executed:\s*/i, '');
        onStep?.('Executed locally (0 tokens)');
        onToken?.(cleanMusic);
        return { ok: true, reply: cleanMusic, model: 'local-ultron' };
      }
    } catch {}
  }

  // 2. Local Ollama provider when selected
  if (preferredProvider === 'ollama' && !image && window.island?.ollama?.chat) {
    onStep?.('Thinking locally with Ollama…');
    const ollamaMessages = history
      .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.text }));
    ollamaMessages.push({ role: 'user', content: safeText });
    const oRes = await window.island.ollama.chat({
      messages: ollamaMessages,
      model: localStorage.getItem('island_ollama_model') || '',
      systemPrompt: `You are ${assistantName}, a concise, helpful desktop AI assistant for ${userName}.`,
    });
    if (oRes?.ok && oRes.reply) {
      onToken?.(oRes.reply);
      return { ok: true, reply: oRes.reply, model: `ollama/${oRes.model}` };
    }
    return oRes;
  }

  if (document?.name) onStep?.(`Reading ${document.name}…`);
  if (image) onStep?.('Analyzing attached image…');

  const ctx = await buildLiveIslandContext(safeText, onStep);

  // Auto-ground factual / pop-culture / live queries using web:search even if Globe isn't toggled
  let liveSources = null;
  let enrichedContext = ctx.islandContext;
  if (document?.text) {
    enrichedContext = `${enrichedContext || ''}\n\nAttached Document (${document.name}):\n${document.text}`;
  }
  if (!image && (webSearch || (!voiceMode && shouldAutoWebSearch(text))) && window.island?.webSearch) {
    onStep?.('Crafting search query…');
    const searchQuery = await rewriteSearchQueryWithLlm(text, history);
    onStep?.(`Searching the web for “${searchQuery.slice(0, 42)}${searchQuery.length > 42 ? '…' : ''}”`);
    try {
      const ws = await window.island.webSearch(searchQuery);
      if (ws?.ok && Array.isArray(ws.results) && ws.results.length > 0) {
        liveSources = ws.results.map((r) => ({ title: r.title, url: r.url, domain: r.domain, snippet: r.snippet || '' }));
        const formattedResults = ws.results
          .map((r, i) => `${i + 1}. ${r.title} (${r.domain || r.url})\nURL: ${r.url}\nSnippet: ${r.snippet || ''}`)
          .join('\n\n');
        enrichedContext = `${enrichedContext || ''}\n\nCRITICAL: You DO have live web search results below. Answer directly using these facts and include relevant markdown links—never say "I cannot browse the web" or "I cannot pull live data".\nLive Web Search Results (${ws.provider || 'web'}):\n${formattedResults}`;
      }
    } catch {}
  }

  if (voiceMode) {
    enrichedContext = `${enrichedContext || ''}\n\nVoice Mode: Reply naturally like a helpful friend in 1–2 short spoken sentences. No markdown links, no bullet lists, no tables. If the user asks to open YouTube, search YouTube, or open an app, emit the [[ACTION:...]] tag and confirm briefly.`;
  }

  onStep?.('Writing response…');

  const cleanHistory = history
    .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  if (!image && preferredProvider !== 'gemini' && window.island?.groq?.chatStream && window.island?.on && (!webSearch || liveSources)) {
    const streamId = `ask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const unsub = window.island.on('groq:stream-token', (ev) => {
      if (ev?.streamId === streamId && typeof ev.fullText === 'string') {
        const { cleanText } = stripAndExtractActions(ev.fullText);
        onToken?.(cleanText);
      }
    });
    try {
      const res = await window.island.groq.chatStream({
        streamId,
        text,
        history: cleanHistory,
        assistantName,
        userName,
        model: groqModel,
        language,
        tools: [],
        chatMode: true,
        islandContext: enrichedContext,
      });
      if (res?.ok && (res.reply || res.text)) {
        const { cleanText, actions } = stripAndExtractActions(res.reply || res.text);
        if (actions.length > 0) onStep?.('Updating Island…');
        for (const act of actions) await runIslandAction(act);
        return {
          ...res,
          reply: cleanText || res.reply || res.text,
          weather: ctx.weatherCard,
          ...(liveSources ? { sources: liveSources } : {}),
        };
      }
    } finally {
      unsub?.();
    }
  }

  return sendChatMessage({ text, history, image, webSearch, _context: { ...ctx, islandContext: enrichedContext } });
}

export function openExternalUrl(url) {
  if (!url) return;
  try {
    if (window.island?.openExternal) {
      window.island.openExternal(url);
      return;
    }
  } catch {}
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {}
}

export async function generateChatTitle(userText = '', assistantText = '') {
  const cleanUser = String(userText || '').trim().slice(0, 200);
  const cleanReply = String(assistantText || '').trim().slice(0, 220);
  if (!cleanUser) return null;

  try {
    if (window.island?.groq?.chat) {
      const res = await window.island.groq.chat({
        text: `Summarize this conversation in a short, natural 2 to 5 word title (like ChatGPT sidebar titles). Output ONLY the title, no quotes, no punctuation.\nUser: ${cleanUser}\nAssistant: ${cleanReply}`,
        history: [],
        model: 'llama-3.1-8b-instant',
        temperature: 0.3,
        tools: [],
        chatMode: true,
      });
      const title = (res?.reply || '').replace(/^["']|["']$/g, '').replace(/[.!?]+$/, '').trim();
      if (title && title.length >= 2 && title.length <= 50) return title;
    }
  } catch {}
  return null;
}

let activeAudioEl = null;
let activeAudioUrl = null;
let speakRequestId = 0;

function revokeActiveAudioUrl() {
  if (activeAudioUrl) {
    try { URL.revokeObjectURL(activeAudioUrl); } catch {}
    activeAudioUrl = null;
  }
}

function base64ToWavObjectUrl(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function splitSpeechChunks(text, maxChunkLen = 210) {
  const rawSentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  const chunks = [];
  let current = '';

  for (const s of rawSentences) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    if (!current) {
      if (trimmed.length <= maxChunkLen) {
        current = trimmed;
      } else {
        // Hard-split oversized sentence on commas/spaces
        const words = trimmed.split(/\s+/);
        let piece = '';
        for (const w of words) {
          if (piece && piece.length + w.length + 1 > maxChunkLen) {
            chunks.push(piece);
            piece = w;
          } else {
            piece = piece ? `${piece} ${w}` : w;
          }
        }
        if (piece) current = piece;
      }
    } else if (current.length + trimmed.length + 1 <= maxChunkLen) {
      current = `${current} ${trimmed}`;
    } else {
      chunks.push(current);
      current = trimmed;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function stopSpeakingText() {
  speakRequestId += 1;
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.removeAttribute('src');
    } catch {}
    activeAudioEl = null;
  }
  revokeActiveAudioUrl();
  try {
    window.island?.kokoro?.cancel?.();
  } catch {}
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

function speakWithBrowserFallback(cleanText, myReqId, onEnd) {
  if (myReqId !== speakRequestId || typeof window === 'undefined' || !window.speechSynthesis) {
    if (myReqId === speakRequestId) onEnd?.();
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.rate = 1.02;
    const savedVoiceName = (() => {
      try { return localStorage.getItem('island_speech_voice') || ''; } catch { return ''; }
    })();
    const voices = window.speechSynthesis.getVoices?.() || [];
    if (voices.length > 0) {
      const chosen =
        (savedVoiceName && voices.find((v) => v.name === savedVoiceName)) ||
        voices.find((v) => /natural|neural|aria|jenny|guy|samantha|google/i.test(v.name) && /^en/i.test(v.lang)) ||
        voices.find((v) => /^en/i.test(v.lang));
      if (chosen) utter.voice = chosen;
    }
    utter.onend = () => { if (myReqId === speakRequestId) onEnd?.(); };
    utter.onerror = () => { if (myReqId === speakRequestId) onEnd?.(); };
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    if (myReqId === speakRequestId) onEnd?.();
    return false;
  }
}

function playWavObjectUrl(url, myReqId) {
  return new Promise((resolve) => {
    if (myReqId !== speakRequestId) {
      try { URL.revokeObjectURL(url); } catch {}
      resolve(false);
      return;
    }
    const audio = new Audio();
    activeAudioEl = audio;
    activeAudioUrl = url;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (activeAudioEl === audio) activeAudioEl = null;
      if (activeAudioUrl === url) revokeActiveAudioUrl();
      else {
        try { URL.revokeObjectURL(url); } catch {}
      }
      resolve(ok);
    };
    audio.onended = () => done(true);
    audio.onerror = () => done(false);
    audio.src = url;
    audio.play().catch(() => done(false));
  });
}

export function speakText(text, { onEnd, voice } = {}) {
  if (!text || typeof window === 'undefined') {
    onEnd?.();
    return false;
  }
  stopSpeakingText();
  const myReqId = speakRequestId;
  const clean = String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[—–]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) {
    onEnd?.();
    return false;
  }

  const selectedVoice = voice || (() => {
    try { return localStorage.getItem('island_kokoro_voice') || 'af_heart'; } catch { return 'af_heart'; }
  })();

  const voiceEngine = (() => {
    try { return localStorage.getItem('island_voice_engine') || 'kokoro'; } catch { return 'kokoro'; }
  })();

  if (voiceEngine !== 'browser' && window.island?.kokoro?.getStatus && window.island?.kokoro?.synthesize) {
    window.island.kokoro.getStatus()
      .then(async (status) => {
        if (myReqId !== speakRequestId) return;
        if (!status?.installed) {
          speakWithBrowserFallback(clean, myReqId, onEnd);
          return;
        }

        const chunks = splitSpeechChunks(clean.slice(0, 1200), 210);
        if (chunks.length === 0) {
          onEnd?.();
          return;
        }

        let nextPromise = window.island.kokoro.synthesize({
          text: chunks[0],
          voice: selectedVoice,
        });

        for (let i = 0; i < chunks.length; i += 1) {
          if (myReqId !== speakRequestId) return;
          const res = await nextPromise;
          if (myReqId !== speakRequestId) return;

          if (!res?.ok || !res.audioBase64) {
            speakWithBrowserFallback(chunks.slice(i).join(' '), myReqId, onEnd);
            return;
          }

          // Prefetch next chunk while current chunk plays
          if (i + 1 < chunks.length) {
            nextPromise = window.island.kokoro.synthesize({
              text: chunks[i + 1],
              voice: selectedVoice,
            });
          } else {
            nextPromise = null;
          }

          const url = base64ToWavObjectUrl(res.audioBase64);
          const ok = await playWavObjectUrl(url, myReqId);
          if (myReqId !== speakRequestId) return;
          if (!ok) {
            speakWithBrowserFallback(chunks.slice(i).join(' '), myReqId, onEnd);
            return;
          }
        }

        if (myReqId === speakRequestId) onEnd?.();
      })
      .catch(() => {
        speakWithBrowserFallback(clean, myReqId, onEnd);
      });
    return true;
  }

  return speakWithBrowserFallback(clean, myReqId, onEnd);
}

export async function copyTextReliable(text) {
  const str = String(text || '');
  if (!str) return false;
  try {
    if (window.island?.shelf?.writeClipboardText) {
      const ok = await window.island.shelf.writeClipboardText(str);
      if (ok) return true;
    }
  } catch {}
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch {}
  return false;
}

/**
 * Parse lightweight Markdown (**bold**, *italic*, `code`, and leading "* " bullets) into tokens.
 */
export function parseFormattedChatLines(text) {
  if (!text) return [];
  return String(text).split('\n').map((rawLine) => {
    const line = rawLine.replace(/^\s*\*\s+/, '• ');
    const parts = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
    return parts.map((part) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return { type: 'bold', value: part.slice(2, -2) };
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return { type: 'italic', value: part.slice(1, -1) };
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return { type: 'code', value: part.slice(1, -1) };
      }
      return { type: 'text', value: part };
    });
  });
}

export async function transcribeAudioBlob(blob) {
  if (!blob || blob.size === 0) return { ok: false, error: 'No audio recorded.' };
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const base64Audio = btoa(binary);
  const whisperModel = localStorage.getItem('island_groq_whisper_model') || 'whisper-large-v3-turbo';
  const language = localStorage.getItem('island_speech_language') || 'en';

  if (window.island?.groq?.transcribe) {
    return window.island.groq.transcribe({
      audioBase64: base64Audio,
      mimeType: blob.type || 'audio/webm',
      model: whisperModel,
      language,
    });
  }
  return { ok: false, error: 'Whisper transcription unavailable.' };
}
