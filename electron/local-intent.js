'use strict';
// electron/local-intent.js: 0ms deterministic local command router + secret redactor for Island Ultron v1.

const { execFile } = require('child_process');
const { shell } = require('electron');

const APP_MAP = {
  spotify: 'spotify:',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  'microsoft edge': 'msedge',
  vscode: 'code',
  'vs code': 'code',
  code: 'code',
  notepad: 'notepad',
  calculator: 'calc',
  calc: 'calc',
  explorer: 'explorer',
  'file explorer': 'explorer',
  terminal: 'wt',
  powershell: 'powershell',
  cmd: 'cmd',
  paint: 'mspaint',
  settings: 'ms-settings:',
};

/**
 * Redact API keys, OTPs, and card-like numbers before any text leaves the PC for a cloud LLM.
 */
function redactSecrets(text) {
  let out = String(text || '');
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|tvly-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/g, '[REDACTED_KEY]');
  out = out.replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED_CARD]');
  out = out.replace(/\b(otp|verification code|pin)\s*(?:is|:)?\s*\d{4,8}\b/gi, '$1 [REDACTED]');
  return out;
}

function openWindowsApp(appKey) {
  const target = APP_MAP[appKey];
  if (!target) return Promise.resolve({ ok: false, error: `Unknown app: ${appKey}` });
  if (target.endsWith(':')) {
    return shell.openExternal(target)
      .then(() => ({ ok: true }))
      .catch((err) => ({ ok: false, error: err?.message || 'Failed to open app' }));
  }
  return new Promise((resolve) => {
    execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, (err) => {
      if (err) resolve({ ok: false, error: err.message });
      else resolve({ ok: true });
    });
  });
}

async function executeConfirmedAction(action) {
  if (!action || !action.type) return { ok: false, error: 'Missing action' };
  if (action.type === 'youtube_search' && action.query) {
    const q = String(action.query).trim();
    await shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`);
    return { ok: true, reply: `Opened YouTube search for "${q}".` };
  }
  if (action.type === 'open_app' && action.app) {
    const key = String(action.app).trim().toLowerCase();
    if (APP_MAP[key]) {
      const res = await openWindowsApp(key);
      if (res.ok) return { ok: true, reply: `Opened ${action.app}.` };
      return res;
    }
    return { ok: false, error: `Unknown app: ${action.app}` };
  }
  if (action.type === 'lock_pc') {
    return new Promise((resolve) => {
      execFile('rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true }, (err) => {
        if (err) resolve({ ok: false, error: err.message });
        else resolve({ ok: true, reply: 'Screen locked.' });
      });
    });
  }
  if (action.type === 'sleep_pc') {
    return new Promise((resolve) => {
      execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { windowsHide: true }, (err) => {
        if (err) resolve({ ok: false, error: err.message });
        else resolve({ ok: true, reply: 'Putting PC to sleep.' });
      });
    });
  }
  return { ok: false, error: `Unsupported confirmed action: ${action.type}` };
}

/**
 * Match and execute safe local commands in <10ms with 0 LLM tokens.
 * Returns null when the prompt is conversational and should go to Ollama / Cloud LLM.
 */
async function matchAndRunLocalIntent(rawText, deps = {}) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // 1. Sensitive system actions -> ask confirmation first
  if (/^(?:please\s+)?lock(?:\s+my)?\s+(?:pc|screen|computer|laptop)$/i.test(text)) {
    return {
      handled: true,
      needsConfirm: true,
      action: { type: 'lock_pc' },
      confirmLabel: 'Lock PC screen?',
      reply: 'Confirm to lock your PC screen.',
    };
  }
  if (/^(?:please\s+)?sleep(?:\s+my)?\s+(?:pc|computer|laptop)$/i.test(text)) {
    return {
      handled: true,
      needsConfirm: true,
      action: { type: 'sleep_pc' },
      confirmLabel: 'Put PC to sleep?',
      reply: 'Confirm to put your PC to sleep.',
    };
  }

  // 2. Volume control
  const volMatch = text.match(/^(?:set\s+|turn\s+)?(?:the\s+)?vol(?:ume)?(?:\s+to)?\s+(\d{1,3})\s*%?$/i);
  if (volMatch && deps.setVolume) {
    const level = Math.max(0, Math.min(100, parseInt(volMatch[1], 10)));
    await deps.setVolume(level);
    return { handled: true, reply: `Volume set to ${level}%.` };
  }
  if (/^(?:mute|mute\s+(?:audio|sound|volume|music))$/i.test(text) && deps.setMute) {
    await deps.setMute(true);
    return { handled: true, reply: 'Audio muted.' };
  }
  if (/^(?:unmute|unmute\s+(?:audio|sound|volume|music))$/i.test(text) && deps.setMute) {
    await deps.setMute(false);
    return { handled: true, reply: 'Audio unmuted.' };
  }

  // 3. Brightness control
  const brightMatch = text.match(/^(?:set\s+)?brightness(?:\s+to)?\s+(\d{1,3})\s*%?$/i);
  if (brightMatch && deps.setBrightness) {
    const level = Math.max(5, Math.min(100, parseInt(brightMatch[1], 10)));
    await deps.setBrightness(level);
    return { handled: true, reply: `Brightness set to ${level}%.` };
  }

  // 4. Open YouTube or search YouTube directly
  if (/^(?:open|launch)\s+youtube$/i.test(text)) {
    await shell.openExternal('https://www.youtube.com');
    return { handled: true, reply: 'Opened YouTube.' };
  }
  const ytSearchMatch = text.match(/^(?:search|find|look\s+up)\s+(.+?)\s+on\s+youtube$/i);
  if (ytSearchMatch) {
    const q = ytSearchMatch[1].trim();
    await shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`);
    return { handled: true, reply: `Searching YouTube for "${q}".` };
  }

  // 5. Open common Windows apps
  const openAppMatch = text.match(/^(?:open|launch|start)\s+([a-z0-9 ]+)$/i);
  if (openAppMatch) {
    const key = openAppMatch[1].trim().toLowerCase();
    if (APP_MAP[key]) {
      const res = await openWindowsApp(key);
      if (res.ok) return { handled: true, reply: `Opened ${openAppMatch[1].trim()}.` };
    }
  }

  return null;
}

module.exports = {
  redactSecrets,
  matchAndRunLocalIntent,
  executeConfirmedAction,
};
