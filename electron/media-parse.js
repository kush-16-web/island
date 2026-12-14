'use strict';
// Pure helpers for turning the PowerShell watcher's JSON lines into UI-ready media state.

const KNOWN_APPS = [
  [/cinhimbnkkaohfgiekfkjhmbdcndachm|youtubemusic|youtube-music|music\.youtube/i, 'YouTube Music'],
  [/spotify/i, 'Spotify'],
  [/msedge|edge/i, 'Edge'],
  [/chrome/i, 'Chrome'],
  [/firefox/i, 'Firefox'],
  [/brave/i, 'Brave'],
  [/opera/i, 'Opera'],
  [/vlc/i, 'VLC'],
  [/zunemusic|zunevideo|mediaplayer|groove/i, 'Media Player'],
  [/applemusic|itunes/i, 'Apple Music'],
  [/amazonmusic/i, 'Amazon Music'],
  [/musicbee/i, 'MusicBee'],
];

const DEDICATED_MUSIC_APP_RE =
  /cinhimbnkkaohfgiekfkjhmbdcndachm|youtubemusic|youtube-music|music\.youtube|spotify|applemusic|itunes|amazonmusic|musicbee|zunemusic|foobar|aimp|tidal|deezer|winamp|qobuz|soundcloud|mediaplayer/i;

const BROWSER_APP_RE =
  /chrome|msedge|edge|firefox|brave|opera|vivaldi|arc|waterfox|zen/i;

const ISLAND_SELF_APP_RE =
  /com\.island\.app|electron\.app\.island|^island(\.exe)?$/i;

const NON_MUSIC_TITLES_RE =
  /^(instagram|reels?|tiktok|facebook|twitter|x|whatsapp|discord|netflix|prime video|hotstar|jiocinema|twitch|youtube shorts|shorts|google meet|zoom|microsoft teams)$/i;

const VALID_SOURCE_MODES = new Set(['smart', 'music_only', 'all']);

function normalizeSourceMode(mode) {
  const m = String(mode || 'smart').toLowerCase().trim();
  return VALID_SOURCE_MODES.has(m) ? m : 'smart';
}

function isDedicatedMusicApp(rawAppId) {
  return DEDICATED_MUSIC_APP_RE.test(String(rawAppId || ''));
}

function isBrowserApp(rawAppId) {
  const id = String(rawAppId || '');
  if (!id || isDedicatedMusicApp(id)) return false;
  return BROWSER_APP_RE.test(id);
}

function isKnownNonMusicClip(rawSession) {
  if (!rawSession || !isBrowserApp(rawSession.app)) return false;
  const title = cleanText(rawSession.title, 200);
  const artist = cleanText(rawSession.artist, 200);
  const dur = Number(rawSession.dur) || 0;

  // Short browser clips (Instagram Reels, YouTube Shorts, X clips, autoplay previews)
  if (dur > 0 && dur <= 50) return true;

  // Bare social/streaming/meeting titles with no artist metadata
  if (!artist && (!title || NON_MUSIC_TITLES_RE.test(title))) return true;
  if (title && NON_MUSIC_TITLES_RE.test(title)) return true;

  return false;
}

function isIslandSelfSession(rawSession) {
  if (!rawSession) return false;
  const appId = String(rawSession.app || '').trim();
  const baseApp = appId.split('!')[0].trim();
  if (ISLAND_SELF_APP_RE.test(appId) || ISLAND_SELF_APP_RE.test(baseApp)) return true;
  if (/electron/i.test(appId) && !isDedicatedMusicApp(appId) && !isBrowserApp(appId)) {
    const title = cleanText(rawSession.title, 200);
    const artist = cleanText(rawSession.artist, 200);
    if (!artist && (!title || /^island$/i.test(title))) return true;
  }
  return false;
}

function selectPreferredMediaSession(sessions, options = {}) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const sourceMode = normalizeSourceMode(options.sourceMode);
  const companionActive = Boolean(options.companionActive);
  const companionTitle = String(options.companionTrackTitle || '').toLowerCase().trim();

  const active = sessions.filter((s) => {
    if (!s || s.ok !== true) return false;
    if (isIslandSelfSession(s)) return false;
    const status = String(s.status || '').toLowerCase();
    if (status !== 'playing' && status !== 'paused') return false;
    return Boolean(cleanText(s.title, 200) || cleanText(s.artist, 200));
  });

  if (active.length === 0) return null;

  if (sourceMode === 'all') {
    return (
      active.find((s) => s.isCurrent && String(s.status || '').toLowerCase() === 'playing') ||
      active.find((s) => String(s.status || '').toLowerCase() === 'playing') ||
      active.find((s) => s.isCurrent) ||
      active[0]
    );
  }

  const isCompanionMatch = (s) => {
    if (!companionActive || !companionTitle) return false;
    const normTitle = cleanText(s.title, 200).toLowerCase();
    return Boolean(normTitle && (normTitle.includes(companionTitle) || companionTitle.includes(normTitle)));
  };

  let candidates = active;

  if (sourceMode === 'music_only') {
    candidates = active.filter((s) => isDedicatedMusicApp(s.app) || !isBrowserApp(s.app) || isCompanionMatch(s));
  } else {
    // 'smart' mode: suppress browser short clips / Reels / bare social titles unless YTM companion confirms
    candidates = active.filter((s) => isCompanionMatch(s) || !isKnownNonMusicClip(s));
  }

  if (candidates.length === 0) return null;

  let best = null;
  let bestScore = -1;
  for (const s of candidates) {
    const isPlaying = String(s.status || '').toLowerCase() === 'playing';
    const isMusic = isDedicatedMusicApp(s.app) || isCompanionMatch(s);
    let score = 0;
    if (isPlaying) score += 100;
    if (isMusic) score += 50;
    if (!isBrowserApp(s.app)) score += 15;
    if (s.isCurrent) score += 10;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }

  return best;
}

function friendlyAppName(id) {
  const raw = String(id || '').trim();
  if (!raw) return '';
  for (const [pattern, name] of KNOWN_APPS) if (pattern.test(raw)) return name;
  const base = raw.split('!')[0].split('_')[0].replace(/\.exe$/i, '');
  const last = base.split('.').filter(Boolean).pop() || base;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

function secondsToMs(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 0;
}

function parseMediaLine(line) {
  const text = String(line || '').replace(/^﻿/, '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function validArt(art) {
  return typeof art === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|bmp);base64,/i.test(art) && art.length < 5000000
    ? art
    : null;
}

function toMediaState(raw, reportedAt, art) {
  if (!raw || raw.ok !== true) return { active: false };
  const status = String(raw.status || '').toLowerCase();
  if (status !== 'playing' && status !== 'paused') return { active: false };
  const title = cleanText(raw.title, 200);
  const artist = cleanText(raw.artist, 200);
  if (!title && !artist) return { active: false };
  const rawAppId = cleanText(raw.app, 200);
  return {
    active: true,
    title: title || 'Unknown title',
    artist,
    album: cleanText(raw.album, 200),
    app: friendlyAppName(raw.app),
    rawAppId,
    mediaKind: isBrowserApp(rawAppId) ? 'video' : 'music',
    status,
    positionMs: secondsToMs(raw.pos),
    durationMs: secondsToMs(raw.dur),
    art: art || null,
    reportedAt,
  };
}

// Splits a stream of text chunks into complete lines.
function createLineSplitter() {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      if (buffer.length > 2_000_000) buffer = '';
      return lines;
    },
  };
}

module.exports = {
  friendlyAppName,
  parseMediaLine,
  toMediaState,
  createLineSplitter,
  validArt,
  isDedicatedMusicApp,
  isBrowserApp,
  isKnownNonMusicClip,
  selectPreferredMediaSession,
  normalizeSourceMode,
};
