import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// In-memory session cache so toggling or revisiting a track is instant
const memoryTranslationCache = new Map();

function makeTrackKey(media, lyricsData) {
  const title = String(media?.title || '').trim().toLowerCase();
  const artist = String(media?.artist || '').trim().toLowerCase();
  const len = Array.isArray(lyricsData?.lines) ? lyricsData.lines.length : 0;
  const first = lyricsData?.lines?.[0]?.text || '';
  return `${title}|${artist}|${len}|${first}`;
}

export function hasNonEnglishScript(lines) {
  if (!Array.isArray(lines)) return false;
  return lines.some((l) => /[^\u0000-\u024F\s.,!?'"()\-:;0-9]/.test(String(l?.text || '')));
}

/**
 * On-demand whole-song lyrics translator hook (zero automatic calls).
 * Translates all synced lines once via Gemini + local disk cache when toggled.
 */
export function useLyricsTranslation(media, lyricsData) {
  const [isTranslated, setIsTranslated] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(null);
  const [translatedLines, setTranslatedLines] = useState(null);

  const trackKey = useMemo(() => makeTrackKey(media, lyricsData), [media?.title, media?.artist, lyricsData]);
  const activeKeyRef = useRef(trackKey);

  useEffect(() => {
    activeKeyRef.current = trackKey;
    setIsTranslating(false);
    setTranslateError(null);
    const cached = memoryTranslationCache.get(trackKey);
    if (cached) {
      setTranslatedLines(cached);
    } else {
      setTranslatedLines(null);
      setIsTranslated(false);
    }
  }, [trackKey]);

  const toggleTranslate = useCallback(async () => {
    const rawLines = lyricsData?.lines;
    if (!Array.isArray(rawLines) || rawLines.length === 0) return;

    if (isTranslated) {
      setIsTranslated(false);
      return;
    }

    const cached = translatedLines || memoryTranslationCache.get(trackKey);
    if (cached) {
      setTranslatedLines(cached);
      setIsTranslated(true);
      setTranslateError(null);
      return;
    }

    const translateFn = typeof window !== 'undefined' ? window.island?.gemini?.translateLyrics : null;
    if (!translateFn) {
      setTranslateError('Lyrics translation is only available in the desktop app.');
      return;
    }

    const reqKey = trackKey;
    setIsTranslating(true);
    setTranslateError(null);

    try {
      const res = await translateFn({
        title: media?.title || '',
        artist: media?.artist || '',
        lines: rawLines.map((l) => ({
          timeMs: l.timeMs ?? l.startTimeMs ?? 0,
          text: l.text || '',
        })),
        targetLang: 'English',
      });

      if (activeKeyRef.current !== reqKey) return;

      if (res?.ok && Array.isArray(res.lines)) {
        // Preserve original timing metadata (id, timeMs, startTimeMs, time) 1:1
        const merged = rawLines.map((orig, idx) => ({
          ...orig,
          words: undefined,
          text: res.lines[idx]?.text || orig.text,
        }));
        memoryTranslationCache.set(reqKey, merged);
        setTranslatedLines(merged);
        setIsTranslated(true);
      } else {
        setTranslateError(res?.error || 'Could not translate lyrics.');
      }
    } catch (err) {
      if (activeKeyRef.current === reqKey) {
        setTranslateError(err?.message || 'Could not translate lyrics.');
      }
    } finally {
      if (activeKeyRef.current === reqKey) {
        setIsTranslating(false);
      }
    }
  }, [isTranslated, translatedLines, trackKey, media?.title, media?.artist, lyricsData]);

  const displayLyricsData = useMemo(() => {
    if (!isTranslated || !translatedLines || !lyricsData) return lyricsData;
    return {
      ...lyricsData,
      hasWordSync: false,
      lines: translatedLines,
    };
  }, [isTranslated, translatedLines, lyricsData]);

  const canTranslate = Boolean(lyricsData?.lines?.length > 0);
  const suggestTranslate = useMemo(() => hasNonEnglishScript(lyricsData?.lines), [lyricsData?.lines]);

  return {
    displayLyricsData,
    isTranslated,
    isTranslating,
    translateError,
    canTranslate,
    suggestTranslate,
    toggleTranslate,
  };
}
