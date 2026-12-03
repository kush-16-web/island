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

function getLineStartMs(line) {
  if (!line) return null;
  if (typeof line.timeMs === 'number') return line.timeMs;
  if (typeof line.startTimeMs === 'number') return line.startTimeMs;
  if (typeof line.time === 'number') return line.time * 1000;
  return null;
}

/**
 * Distribute original vocal timing window proportionally across translated words
 * ONLY when the original line itself has word-by-word timing (`origLine.words`).
 */
  function buildProportionalWords(translatedText, origLine) {
    const origWords = Array.isArray(origLine?.words) ? origLine.words : [];
    if (origWords.length === 0) return undefined;

    const tokens = String(translatedText || '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return undefined;

    const lineStart = getLineStartMs(origLine);
      const firstStart = origWords[0]?.startMs ?? origWords[0]?.startTimeMs;
      const lastEnd = origWords[origWords.length - 1]?.endMs ?? origWords[origWords.length - 1]?.endTimeMs;
      const winStart = Number.isFinite(firstStart) ? firstStart : lineStart;
      if (!Number.isFinite(winStart) || !Number.isFinite(lastEnd) || lastEnd <= winStart + 80) {
        return undefined;
      }
      const winEnd = lastEnd;

      const totalDur = Math.max(250, winEnd - winStart);
      const weights = tokens.map((tok) => {
        const letters = tok.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, '').length;
        const pauseBonus = /[,;:.!?…—-]$/.test(tok) ? 2.0 : 0;
        return Math.max(1.6, letters + pauseBonus);
      });
      const sumW = weights.reduce((acc, w) => acc + w, 0) || tokens.length;

      let cursor = winStart;
      return tokens.map((tok, i) => {
        const slice = i === tokens.length - 1
          ? Math.max(40, Math.round(winEnd - cursor))
          : Math.max(40, Math.round((weights[i] / sumW) * totalDur));
        const startMs = Math.round(cursor);
        const endMs = i === tokens.length - 1 ? Math.round(Math.max(startMs + 40, winEnd)) : startMs + slice;
        cursor = endMs;
        return {
          text: tok,
          startMs,
          endMs,
          durationMs: Math.max(40, endMs - startMs),
        };
      });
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
            // Preserve original timing metadata & only synthesize word sync if original has word sync
            const merged = rawLines.map((orig, idx) => {
              const text = res.lines[idx]?.text || orig.text;
              const words = buildProportionalWords(text, orig);
              return {
                ...orig,
                text,
                syncType: words ? 'word' : (orig.syncType === 'word' ? 'line' : orig.syncType),
                words,
              };
            });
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
        const hasWords = translatedLines.some((l) => Array.isArray(l?.words) && l.words.length > 0);
        return {
          ...lyricsData,
          hasWordSync: hasWords,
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
