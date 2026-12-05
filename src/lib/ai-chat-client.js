import { getCurrentWeather, getUserLocation } from './weather/weather';

/**
 * Shared client helpers for Island Chat AI (Notch Chat + AI Workspace):
 * - Text & Image chat routing across Groq (with auto-Vision fallback) and Gemini
 * - Live Island context (saved city, live weather, playing track) + WeatherCard attachment
 * - Image-only file/clipboard reader (videos intentionally excluded)
 * - Short mic recording -> Groq Whisper transcription
 */

const WEATHER_INTENT_RE = /\b(weather|forecast|temperature|temp\b|raining|rain\s+(?:today|tomorrow|outside|in\b)|how'?s\s+the\s+weather|weather\s+update)\b/i;

async function buildLiveIslandContext(userText = '') {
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

  if (WEATHER_INTENT_RE.test(userText)) {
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

export async function sendChatMessage({ text, history = [], image = null, webSearch = false, _context = null }) {
  const preferredProvider = localStorage.getItem('island_chat_provider') || 'groq';
  const groqModel = localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-20b';
  const language = localStorage.getItem('island_speech_language') || 'en';
  const userName = localStorage.getItem('island_user_name') || 'Friend';
  const assistantName = localStorage.getItem('island_assistant_name') || 'Island';

  const { islandContext, weatherCard } = _context || await buildLiveIslandContext(text);

  const cleanHistory = history
    .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  const tryGroq = async () => {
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
      islandContext,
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
  const fallback = useGeminiFirst ? tryGroq : tryGemini;

  const res = await primary();
  if (res?.ok && res.reply) return { ...res, weather: weatherCard };

  const fb = await fallback();
  if (fb?.ok && fb.reply) return { ...fb, weather: weatherCard };

  return res?.error ? res : (fb || { ok: false, error: 'No AI provider responded. Check .env keys.' });
}

export async function sendChatMessageStream({ text, history = [], image = null, webSearch = false, onToken = null }) {
  const preferredProvider = localStorage.getItem('island_chat_provider') || 'groq';
  const groqModel = localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-20b';
  const language = localStorage.getItem('island_speech_language') || 'en';
  const userName = localStorage.getItem('island_user_name') || 'Friend';
  const assistantName = localStorage.getItem('island_assistant_name') || 'Island';

  const ctx = await buildLiveIslandContext(text);

  const cleanHistory = history
    .filter((m) => m && m.text && (m.role === 'user' || m.role === 'assistant'))
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  if (!image && !webSearch && preferredProvider !== 'gemini' && window.island?.groq?.chatStream && window.island?.on) {
    const streamId = `ask_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const unsub = window.island.on('groq:stream-token', (ev) => {
      if (ev?.streamId === streamId && typeof ev.fullText === 'string') {
        onToken?.(ev.fullText);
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
        islandContext: ctx.islandContext,
      });
      if (res?.ok && (res.reply || res.text)) {
        return { ...res, reply: res.reply || res.text, weather: ctx.weatherCard };
      }
    } finally {
      unsub?.();
    }
  }

  return sendChatMessage({ text, history, image, webSearch, _context: ctx });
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

export function stopSpeakingText() {
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

export function speakText(text, { onEnd } = {}) {
  if (!text || typeof window === 'undefined' || !window.speechSynthesis) {
    onEnd?.();
    return false;
  }
  try {
    window.speechSynthesis.cancel();
    const clean = text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.03;
    utter.onend = () => onEnd?.();
    utter.onerror = () => onEnd?.();
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    onEnd?.();
    return false;
  }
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
      base64Audio,
      mimeType: blob.type || 'audio/webm',
      model: whisperModel,
      language,
    });
  }
  return { ok: false, error: 'Whisper transcription unavailable.' };
}
