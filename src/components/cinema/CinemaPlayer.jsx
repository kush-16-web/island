import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import AmbientLiquidMetaballs from '../AmbientLiquidMetaballs';
import SongProgressBar from '../SongProgressBar';
import MusicVolumeControl from '../MusicVolumeControl';
import CompanionEyes from '../CompanionEyes';
import { useHighResArt } from '../../hooks/useHighResArt';
import { useLyrics } from '../../hooks/useLyrics';
import { useLyricsTranslation } from '../../hooks/useLyricsTranslation';
import { extractCoverColor } from '../../lib/colorExtract';
import { Icon } from '../icons';
import './cinema-player.css';

const ATMOSPHERE_OPTIONS = [
  { id: 'classic', name: 'Dynamic Cover' },
  { id: 'dynamic', name: 'Liquid Metaballs' },
  { id: 'crystal-ball', name: 'Crystal Ball' },
  { id: 'light-rays', name: 'Light Rays' },
];

const LIGHT_RAY_PRESETS = [
  { id: 'spotlight', name: 'Spotlight' },
  { id: 'sunbeam', name: 'Sunbeam' },
  { id: 'stage', name: 'Stage' },
  { id: 'searchlight', name: 'Searchlight' },
  { id: 'cathedral', name: 'Cathedral' },
  { id: 'underwater', name: 'Underwater' },
  { id: 'horizon', name: 'Horizon' },
];

export default function CinemaPlayer() {
  const [media, setMedia] = useState(() => {
    try {
      const saved = localStorage.getItem('island_media_cache');
      return saved ? JSON.parse(saved) : { active: false };
    } catch {
      return { active: false };
    }
  });

  const isPlaying = media?.status === 'playing';
  const [localNow, setLocalNow] = useState(Date.now);
  const [optimisticSeek, setOptimisticSeek] = useState(null); // { posMs, timestamp }

  // Volume state matching Island.jsx
  const [volume, setVolume] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = Number(localStorage.getItem('island_music_volume'));
      return Number.isFinite(saved) && saved > 0 && saved <= 100 ? saved : 75;
    }
    return 75;
  });
  const [isMuted, setIsMuted] = useState(false);
  const [volumeSupported, setVolumeSupported] = useState(true);
  const lastKnownVolumeRef = useRef(volume > 0 ? volume : 75);

  const [selectedEffect, setSelectedEffect] = useState(() => {
    try {
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const params = new URLSearchParams(hash.includes('?') ? hash.split('?')[1] : '');
      const queryMode = params.get('mode');
      const normalizeMode = (m) => {
        if (m === 'shards' || m === 'aeroshards') return 'crystal-ball';
        if (m === 'gradient-waves') return 'dynamic';
        return m;
      };
      const validModes = ['classic', 'dynamic', 'crystal-ball', 'light-rays'];
      const normalizedQuery = normalizeMode(queryMode);
      if (normalizedQuery && validModes.includes(normalizedQuery)) return normalizedQuery;
      const saved = normalizeMode(localStorage.getItem('island_metaballs_mode'));
      if (saved && validModes.includes(saved)) return saved;
      return 'dynamic';
    } catch {
      return 'dynamic';
    }
  });
  const [showAtmosphereMenu, setShowAtmosphereMenu] = useState(false);
  const [lightPreset, setLightPreset] = useState(() => {
    try {
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const params = new URLSearchParams(hash.includes('?') ? hash.split('?')[1] : '');
      const queryPreset = params.get('preset');
      if (queryPreset) return queryPreset;
      return localStorage.getItem('island_cinema_light_preset') || 'spotlight';
    } catch {
      return 'spotlight';
    }
  });
  const [showPresetMenu, setShowPresetMenu] = useState(false);
  const [isIdle, setIsIdle] = useState(false);

  const atmosphereWrapperRef = useRef(null);
  const presetWrapperRef = useRef(null);

  // Close atmosphere and preset dropdown menus when clicking outside
  useEffect(() => {
    if (!showAtmosphereMenu && !showPresetMenu) return;

    const handlePointerDown = (e) => {
      if (
        showAtmosphereMenu &&
        atmosphereWrapperRef.current &&
        !atmosphereWrapperRef.current.contains(e.target)
      ) {
        setShowAtmosphereMenu(false);
      }
      if (
        showPresetMenu &&
        presetWrapperRef.current &&
        !presetWrapperRef.current.contains(e.target)
      ) {
        setShowPresetMenu(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('mousedown', handlePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('mousedown', handlePointerDown, true);
    };
  }, [showAtmosphereMenu, showPresetMenu]);

  const idleTimerRef = useRef(null);

  // High-Res Artwork resolution
  const { displayArt } = useHighResArt(media);

  // Dynamic Accent Color Extraction from Artwork
  const [extractedAccent, setExtractedAccent] = useState(null);

  useEffect(() => {
    // Prefer local data: URI media?.art (CORS-free) for pixel sampling; fall back to displayArt
    const primarySource = media?.art || displayArt;
    if (!primarySource) {
      setExtractedAccent(null);
      return undefined;
    }
    let cancelled = false;
    extractCoverColor(primarySource, (col) => {
      if (cancelled) return;
      if (col) {
        setExtractedAccent(col);
      } else if (displayArt && primarySource !== displayArt) {
        extractCoverColor(displayArt, (fbCol) => {
          if (!cancelled && fbCol) setExtractedAccent(fbCol);
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [displayArt, media?.art]);

  const accentColor = extractedAccent || media?.accentColor || media?.color || '#ffffff';

  // Microsecond smooth requestAnimationFrame ticker matching NowPlaying.jsx
  useEffect(() => {
    if (!isPlaying) return undefined;
    let animId;
    let lastTick = 0;
    const tick = () => {
      const now = Date.now();
      if (now - lastTick >= 20) {
        lastTick = now;
        setLocalNow(now);
      }
      animId = requestAnimationFrame(tick);
    };
    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, media?.reportedAt, media?.positionMs]);

  // Clear optimistic seek once SMTC catches up or after 3s timeout
  useEffect(() => {
    if (optimisticSeek) {
      const elapsedSinceSeek = Date.now() - optimisticSeek.timestamp;
      const diff = Math.abs((media?.positionMs || 0) - optimisticSeek.posMs);
      if (elapsedSinceSeek > 500 && (diff < 2000 || elapsedSinceSeek > 3000)) {
        setOptimisticSeek(null);
      }
    }
  }, [media?.positionMs, optimisticSeek]);

  const lastValidPosRef = useRef(0);

  const basePosMs = Number.isFinite(media?.positionMs)
    ? media.positionMs
    : (Number(media?.positionSec) || Number(media?.position) || 0) * 1000;
  const reportedAtMs = Number.isFinite(media?.reportedAt)
    ? media.reportedAt
    : (Number(media?.updatedAt) || localNow);
  const effectiveDurationMs = Number.isFinite(media?.durationMs)
    ? media.durationMs
    : (Number(media?.durationSec) || Number(media?.duration) || 0) * 1000;
  const elapsed = isPlaying ? Math.max(0, localNow - reportedAtMs) : 0;
  const hasDuration = effectiveDurationMs > 0;
  const rawPosition = Math.min(hasDuration ? effectiveDurationMs : Infinity, Math.max(0, basePosMs + elapsed));

  if (isPlaying && rawPosition >= 0) {
    lastValidPosRef.current = rawPosition;
  }

  let displayPositionMs = rawPosition;
  if (optimisticSeek && Date.now() - optimisticSeek.timestamp < 3000) {
    const optElapsed = isPlaying ? Date.now() - optimisticSeek.timestamp : 0;
    displayPositionMs = Math.min(hasDuration ? effectiveDurationMs : Infinity, Math.max(0, optimisticSeek.posMs + optElapsed));
  }
  if (displayPositionMs >= 0) {
    lastValidPosRef.current = displayPositionMs;
  }

  // Real-time Synced Lyrics
  const [injectedLyrics, setInjectedLyrics] = useState(() => (typeof window !== 'undefined' && window.__mockLyricsData ? window.__mockLyricsData : null));
  const { lyricsData: realLyricsData, activeLineIndex: realActiveLineIndex } = useLyrics(media, displayPositionMs);
  const lastLyricsDataRef = useRef(null);

  // Reset lyrics cache & scroll position immediately whenever track changes
  const trackId = `${media?.title || ''}__${media?.artist || ''}`;
  const prevTrackIdRef = useRef(trackId);
  if (prevTrackIdRef.current !== trackId) {
    prevTrackIdRef.current = trackId;
    lastLyricsDataRef.current = null;
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }

  if (realLyricsData && realLyricsData.found && realLyricsData.lines?.length > 0) {
    lastLyricsDataRef.current = realLyricsData;
  }
  const effectiveLyrics = (realLyricsData && realLyricsData.found && realLyricsData.lines?.length > 0)
    ? realLyricsData
    : (injectedLyrics || (realLyricsData?.notFound ? null : lastLyricsDataRef.current) || realLyricsData);

  const {
    displayLyricsData: translatedCinemaLyrics,
    isTranslated,
    isTranslating,
    translateError,
    canTranslate,
    toggleTranslate,
  } = useLyricsTranslation(media, effectiveLyrics);
  const shownLyrics = (isTranslated && translatedCinemaLyrics) ? translatedCinemaLyrics : effectiveLyrics;

  const activeLineIndex = useMemo(() => {
    if (realActiveLineIndex >= 0 && (!injectedLyrics || (realLyricsData && realLyricsData.found))) {
      return realActiveLineIndex;
    }
    const l = effectiveLyrics?.lines;
    if (!l || l.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < l.length; i++) {
      const lineTime = typeof l[i].timeMs === 'number'
        ? l[i].timeMs
        : (Number(l[i].time) || 0) * 1000;
      if (lineTime <= displayPositionMs) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [realActiveLineIndex, effectiveLyrics, injectedLyrics, realLyricsData, displayPositionMs]);

  useEffect(() => {
    const handleMockLyrics = () => {
      if (window.__mockLyricsData) setInjectedLyrics(window.__mockLyricsData);
    };
    window.addEventListener('cinema:mock-lyrics', handleMockLyrics);
    return () => window.removeEventListener('cinema:mock-lyrics', handleMockLyrics);
  }, []);

  // Sync with main process media state
  useEffect(() => {
    if (window.island?.getState) {
      window.island.getState().then((s) => {
        if (s?.media) {
          setMedia(s.media);
        }
      }).catch(() => {});
    }

    if (window.island?.on) {
      const unsubMedia = window.island.on('media', (m) => {
        if (m) {
          setMedia(m);
        }
      });
      const unsubAura = window.island.on('aura:settings-changed', (s) => {
        if (s?.mode) setSelectedEffect(s.mode);
      });
      return () => {
        unsubMedia?.();
        unsubAura?.();
      };
    }
    return undefined;
  }, []);

  // Sync volume with Windows Master Volume (same source as Utility Controls)
  useEffect(() => {
    const syncMasterVolume = () => {
      if (window.island?.systemControls?.getStatus) {
        window.island.systemControls.getStatus().then((res) => {
          if (res?.ok && Number.isFinite(res.volume)) {
            setVolume(res.volume);
            if (res.volume > 0) lastKnownVolumeRef.current = res.volume;
            setIsMuted(Boolean(res.muted));
            setVolumeSupported(res.volumeSupported !== false);
          }
        }).catch(() => {});
      } else if (window.island?.media?.getVolume) {
        window.island.media.getVolume().then((res) => {
          if (res && Number.isFinite(res.volume)) {
            setVolume(res.volume);
            if (res.volume > 0) lastKnownVolumeRef.current = res.volume;
            setIsMuted(Boolean(res.muted));
          }
        }).catch(() => {});
      }
    };

    syncMasterVolume();
    const pollId = setInterval(syncMasterVolume, 2500);
    let unsub = null;
    if (window.island?.on) {
      unsub = window.island.on('media:volume-changed', (data) => {
        if (Number.isFinite(data?.volume)) {
          setVolume(data.volume);
          if (data.volume > 0) lastKnownVolumeRef.current = data.volume;
        }
        if (typeof data?.muted === 'boolean') {
          setIsMuted(data.muted);
        }
      });
    }
    return () => {
      clearInterval(pollId);
      unsub?.();
    };
  }, []);

  const handleVolumeChange = useCallback((nextVal, meta = {}) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(nextVal))));
    if (!Number.isFinite(clamped)) return;
    setVolume(clamped);
    if (clamped > 0) {
      setIsMuted(false);
      lastKnownVolumeRef.current = clamped;
      if (typeof window !== 'undefined' && meta?.phase !== 'move') {
        localStorage.setItem('island_music_volume', String(clamped));
      }
    }
    if (window.island?.systemControls?.setVolume) {
      window.island.systemControls.setVolume(clamped).catch(() => {});
    } else if (window.island?.media?.setVolume) {
      window.island.media.setVolume(clamped).catch(() => {});
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      const restoreVol = lastKnownVolumeRef.current > 0 ? lastKnownVolumeRef.current : 75;
      if (!next) {
        setVolume(restoreVol);
      }
      if (window.island?.systemControls?.toggleMute) {
        window.island.systemControls.toggleMute().catch(() => {});
      } else {
        window.island?.media?.setMute?.(next)?.catch?.(() => {});
      }
      return next;
    });
  }, []);


  // Idle hide timer for mouse controls
  const resetIdleTimer = useCallback(() => {
    setIsIdle(false);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      setIsIdle(true);
      setShowAtmosphereMenu(false);
      setShowPresetMenu(false);
    }, 3500);
  }, []);

  useEffect(() => {
    window.addEventListener('mousemove', resetIdleTimer);
    window.addEventListener('keydown', resetIdleTimer);
    resetIdleTimer();
    return () => {
      window.removeEventListener('mousemove', resetIdleTimer);
      window.removeEventListener('keydown', resetIdleTimer);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [resetIdleTimer]);

  // Keyboard shortcuts (Escape / F11 to exit, Space to toggle, arrows to skip)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' || e.key === 'F11') {
        e.preventDefault();
        window.island?.closeCinema?.();
      } else if (e.key === ' ') {
        e.preventDefault();
        handleControl('playpause');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkip(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkip(5);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [displayPositionMs, isPlaying, effectiveDurationMs]);

  const handleControl = (action) => {
    if (window.island?.media?.control) {
      window.island.media.control(action);
    }
  };

  const handleSeek = (posSec) => {
    const targetMs = Math.max(0, Math.min(hasDuration ? effectiveDurationMs : Infinity, posSec * 1000));
    userScrollingRef.current = false;
    lastValidPosRef.current = targetMs;
    setOptimisticSeek({ posMs: targetMs, timestamp: Date.now() });
    if (window.island?.media?.seek) {
      window.island.media.seek(posSec);
    }
  };

  const handleSkip = (deltaSec) => {
    const targetMs = Math.max(0, Math.min(hasDuration ? effectiveDurationMs : Infinity, displayPositionMs + deltaSec * 1000));
    userScrollingRef.current = false;
    setOptimisticSeek({ posMs: targetMs, timestamp: Date.now() });
    if (window.island?.media?.seek) {
      window.island.media.seek(targetMs / 1000);
    }
  };

  const handleSelectAtmosphere = (id) => {
    setSelectedEffect(id);
    setShowAtmosphereMenu(false);
    try {
      localStorage.setItem('island_metaballs_mode', id);
      window.dispatchEvent(new CustomEvent('island:metaballs-mode-changed', { detail: id }));
      if (window.island?.setAuraSettings) {
        window.island.setAuraSettings({ mode: id });
      }
    } catch {}
  };

  const lines = shownLyrics?.lines || [];
  const hasLyrics = lines.length > 0;
  const isSynced = Boolean(shownLyrics?.isSynced ?? (lines.some((l) => l.timeMs != null || l.startTimeMs != null)));
  const hasWordSync = Boolean(shownLyrics?.hasWordSync ?? (lines.some((l) => (l.syncType === 'word' || (!l.syncType && l.words)) && l.words && l.words.length > 0)));

  const containerRef = useRef(null);
  const activeLineRef = useRef(null);
  const userScrollingRef = useRef(false);
  const scrollTimeoutRef = useRef(null);
  const scrollAnimRef = useRef(null);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticTimerRef = useRef(null);

  const isReducedMotion = typeof window !== 'undefined'
    && window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Fluid cubic-bezier auto-scroll exactly matching FullLyrics.jsx
  useEffect(() => {
    if (!containerRef.current || !activeLineRef.current || userScrollingRef.current) return;

    const container = containerRef.current;
    const activeEl = activeLineRef.current;

    const containerHeight = container.clientHeight;
    const activeOffset = activeEl.offsetTop;

    // Top-anchored reading stream: active line sits at ~18% from the top
    // so upcoming lines cascade downward below it like an open book
    const targetScroll = Math.max(0, activeOffset - containerHeight * 0.18);

    if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);

    const start = container.scrollTop;
    const change = targetScroll - start;
    if (Math.abs(change) < 1) return;

    if (isReducedMotion) {
      container.scrollTop = targetScroll;
      return;
    }

    const startTime = performance.now();
    const duration = Math.min(300, Math.max(140, Math.abs(change) * 0.7));
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

    const step = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      container.scrollTop = start + change * easeOutCubic(progress);

      if (progress < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      } else {
        scrollAnimRef.current = null;
        if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
        programmaticTimerRef.current = setTimeout(() => {
          isProgrammaticScrollRef.current = false;
        }, 120);
      }
    };

    if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
    isProgrammaticScrollRef.current = true;
    scrollAnimRef.current = requestAnimationFrame(step);

    return () => {
      if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
    };
  }, [activeLineIndex, isReducedMotion]);

  // Real mouse wheel/touch gesture explicitly engages manual scroll
  const handleLyricsWheel = useCallback(() => {
    userScrollingRef.current = true;
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      userScrollingRef.current = false;
    }, 2800);
  }, []);

  // Detect user manual scroll to pause auto-scroll for 2.8s
  const handleLyricsScroll = useCallback(() => {
    if (isProgrammaticScrollRef.current) return;
    userScrollingRef.current = true;
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      userScrollingRef.current = false;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      if (programmaticTimerRef.current) clearTimeout(programmaticTimerRef.current);
      if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
    };
  }, []);

  return (
    <div
      className={`cinema-container${isIdle ? ' is-idle' : ''}`}
      data-effect={selectedEffect}
      style={{ '--music-accent': accentColor }}
    >
      {/* 0. Fullscreen Ambient Album Art Blurred Background Layer (Omitted for 3D stage visualizers) */}
      {displayArt && !['light-rays', 'crystal-ball', 'shards', 'aeroshards'].includes(selectedEffect) && (
        <div className="cinema-ambient-art" aria-hidden="true">
          <img src={displayArt} alt="" className="cinema-ambient-art__img" />
          <div className="cinema-ambient-art__overlay" />
        </div>
      )}

      {/* 1. Fullscreen Ambient Visualizer Canvas (Metaballs) */}
      <div className="cinema-canvas-layer" aria-hidden="true">
        <AmbientLiquidMetaballs
          mode={selectedEffect}
          accentColor={accentColor}
          isPlaying={isPlaying}
          blurPx={1.5}
          reactive={true}
          isLoopbackDisabled={false}
          originX={0.69}
          originY={0.50}
          preset={lightPreset}
        />
      </div>
      {!['light-rays', 'crystal-ball', 'shards', 'aeroshards'].includes(selectedEffect) && (
        <div className="cinema-canvas-scrim" aria-hidden="true" />
      )}

      {/* 2. Top Header Navigation */}
      <header className="cinema-header">
        <div className="cinema-brand">
          <div className="cinema-brand__eyes" title="Island Pet">
            <CompanionEyes size="sm" mood={isPlaying ? 'music' : 'idle'} animationsEnabled={true} />
          </div>
          <span className="cinema-brand__title">Cinema Mode</span>
        </div>

        <div className="cinema-header__right">
          {canTranslate && (
            <button
              type="button"
              className={`cinema-translate-btn${isTranslated ? ' is-active' : ''}${isTranslating ? ' is-loading' : ''}`}
              onClick={toggleTranslate}
              disabled={isTranslating}
              title={
                translateError
                  ? `Translate error: ${translateError}`
                  : isTranslating
                    ? 'Translating lyrics…'
                    : isTranslated
                      ? 'Show Original Lyrics'
                      : 'Translate Lyrics to English'
              }
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m5 8 6 6" />
                <path d="m4 14 6-6 2-3" />
                <path d="M2 5h12" />
                <path d="M7 2h1" />
                <path d="m22 22-5-10-5 10" />
                <path d="M14 18h6" />
              </svg>
              <span>{isTranslating ? 'Translating…' : isTranslated ? 'Original' : 'English'}</span>
            </button>
          )}
          <button
            type="button"
            className="cinema-exit-btn"
            onClick={() => window.island?.closeCinema?.()}
            title="Exit Fullscreen (Esc)"
          >
            <span className="cinema-exit-kbd">Esc</span>
          </button>
        </div>
      </header>

      {/* 3. Main Split Stage */}
      <main className="cinema-stage">
        {/* Left Column: Artwork, Info, Atmosphere Dropdown, Big Controls */}
        <section className="cinema-left">
          <div className="cinema-cover-wrap">
            {displayArt ? (
              <img src={displayArt} alt={media?.title || 'Album artwork'} className="cinema-cover-img" />
            ) : (
              <div className="cinema-cover-img" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#131622' }}>
                <Icon.Music width={64} height={64} style={{ opacity: 0.3 }} />
              </div>
            )}
          </div>

          <div className="cinema-meta">
            <h1 className="cinema-title" title={media?.title || 'No Title'}>
              {media?.title || 'Waiting for music...'}
            </h1>
            <p className="cinema-artist" title={media?.artist || 'Unknown Artist'}>
              {media?.artist || 'Playback inactive'}
            </p>
          </div>

          {/* Large Player Controls */}
          <div className="cinema-controls">
            {/* Smooth Seekable Progress Bar with Direct Seeking */}
            <div className="cinema-progress-row">
              <SongProgressBar
                positionMs={displayPositionMs}
                durationMs={effectiveDurationMs}
                playing={isPlaying}
                reportedAt={reportedAtMs}
                accentColor={accentColor}
                onSeek={(posSec) => handleSeek(posSec)}
                canSeek={media?.canSeek !== false}
                className="cinema-progress-bar"
              />
            </div>

            {/* Buttons Row */}
            <div className="cinema-buttons-row">
              <button
                type="button"
                className="cinema-btn"
                onClick={() => handleControl('previous')}
                title="Previous track"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                </svg>
              </button>

              <button
                type="button"
                className="cinema-play-btn"
                onClick={() => handleControl('playpause')}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="4.5" width="4.4" height="15" rx="1.4" />
                    <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4" />
                  </svg>
                ) : (
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                className="cinema-btn"
                onClick={() => handleControl('next')}
                title="Next track"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                </svg>
              </button>
            </div>

            {/* Authentic Shared Pill Volume Control */}
            <div className="cinema-volume-row">
              <MusicVolumeControl
                volume={volume}
                muted={isMuted}
                supported={volumeSupported}
                onVolumeChange={handleVolumeChange}
                onToggleMute={handleToggleMute}
                className="cinema-volume-control"
              />
            </div>

            {/* Atmosphere Visualizer Dropdown & Preset Selector (auto-hides on mouse idle) */}
            <div className="cinema-atmosphere-row">
              <div className="cinema-dropdown-wrapper" ref={atmosphereWrapperRef}>
                <button
                  type="button"
                  className="cinema-atmosphere-btn"
                  onClick={() => {
                    setShowAtmosphereMenu((prev) => !prev);
                    setShowPresetMenu(false);
                  }}
                >
                  <Icon.Layers width={14} height={14} />
                  <span>
                    Atmosphere: {ATMOSPHERE_OPTIONS.find((a) => a.id === selectedEffect)?.name || 'Custom'}
                  </span>
                  <span style={{ fontSize: '10px', opacity: 0.7 }}>▾</span>
                </button>

                <AnimatePresence>
                  {showAtmosphereMenu && (
                    <motion.div
                      className="cinema-atmosphere-menu"
                      initial={{ opacity: 0, scale: 0.92, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.94, y: 6 }}
                      transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                    >
                      {ATMOSPHERE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`cinema-atmosphere-item${selectedEffect === opt.id ? ' is-selected' : ''}`}
                          onClick={() => handleSelectAtmosphere(opt.id)}
                        >
                          <span>{opt.name}</span>
                          {selectedEffect === opt.id && <span className="cinema-atmosphere-check">✓</span>}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {selectedEffect === 'light-rays' && (
                <div className="cinema-dropdown-wrapper" ref={presetWrapperRef}>
                  <button
                    type="button"
                    className="cinema-atmosphere-btn cinema-preset-btn"
                    onClick={() => {
                      setShowPresetMenu((prev) => !prev);
                      setShowAtmosphereMenu(false);
                    }}
                  >
                    <span>
                      Preset: {LIGHT_RAY_PRESETS.find((p) => p.id === lightPreset)?.name || 'Spotlight'}
                    </span>
                    <span style={{ fontSize: '10px', opacity: 0.7 }}>▾</span>
                  </button>

                  <AnimatePresence>
                    {showPresetMenu && (
                      <motion.div
                        className="cinema-atmosphere-menu cinema-preset-menu"
                        initial={{ opacity: 0, scale: 0.92, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94, y: 6 }}
                        transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                      >
                        {LIGHT_RAY_PRESETS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className={`cinema-atmosphere-item${lightPreset === p.id ? ' is-selected' : ''}`}
                            onClick={() => {
                              setLightPreset(p.id);
                              try {
                                localStorage.setItem('island_cinema_light_preset', p.id);
                              } catch {}
                              setShowPresetMenu(false);
                            }}
                          >
                            <span>{p.name}</span>
                            {lightPreset === p.id && <span className="cinema-atmosphere-check">✓</span>}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Centered Focused Lyrics Reel with Natural Line Wrapping */}
        <section className="cinema-right">
          {hasLyrics ? (
            <div
              className="cinema-lyrics-reel"
              ref={containerRef}
              onScroll={handleLyricsScroll}
              onWheel={handleLyricsWheel}
            >
              <div className="cinema-lyrics-reel__inner">
                {lines.map((line, idx) => {
                  const isActive = isSynced && idx === activeLineIndex;
                  const isPast = isSynced && idx < activeLineIndex;
                  const isFuture = isSynced && idx > activeLineIndex;

                  let lineClass = 'cinema-lyric-line';
                  if (!isSynced) lineClass += ' is-plain';
                  else if (isActive) lineClass += ' is-active';
                  else if (isPast) lineClass += ' is-past';
                  else if (isFuture) lineClass += ' is-future';

                  const showWordKaraoke =
                    isSynced &&
                    hasWordSync &&
                    (line?.syncType === 'word' || (!line?.syncType && line?.words)) &&
                    isActive &&
                    line.words &&
                    line.words.length > 0;

                  const lineKey = line.id ?? line.timeMs ?? idx;
                  const lineTimeMs = typeof line.timeMs === 'number'
                    ? line.timeMs
                    : (typeof line.startTimeMs === 'number'
                        ? line.startTimeMs
                        : (Number(line.time) || 0) * 1000);

                  const handleClick = () => {
                    if (isSynced && Number.isFinite(lineTimeMs)) {
                      handleSeek(lineTimeMs / 1000);
                    }
                  };

                  return (
                    <div
                      key={lineKey}
                      ref={isActive ? activeLineRef : null}
                      className={lineClass}
                      onClick={handleClick}
                      style={{ cursor: isSynced ? 'pointer' : 'default' }}
                    >
                      {showWordKaraoke ? (
                        <span className="karaoke-words">
                          {line.words.map((w, wIdx) => {
                            const isWordPast = displayPositionMs >= w.endMs;
                            const isWordCurrent =
                              displayPositionMs >= w.startMs && displayPositionMs < w.endMs;
                            const fillProgress = isWordCurrent && w.durationMs > 0
                              ? Math.min(1, Math.max(0, (displayPositionMs - w.startMs) / w.durationMs))
                              : isWordPast ? 1 : 0;

                            let wordClass = 'k-word';
                            if (isWordPast) wordClass += ' is-sung';
                            else if (isWordCurrent) wordClass += ' is-active-word';

                            const wordStyle = isWordCurrent
                              ? {
                                  '--word-fill': `${Math.round(fillProgress * 100)}%`,
                                  '--word-idx': wIdx,
                                }
                              : { '--word-idx': wIdx };

                            return (
                              <span key={wIdx}>
                                <span className={wordClass} style={wordStyle}>
                                  <span className="k-word__base">{w.text}</span>
                                  <span className="k-word__fill" aria-hidden="true">{w.text}</span>
                                </span>
                                {' '}
                              </span>
                            );
                          })}
                        </span>
                      ) : (
                        line.text || '...'
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="cinema-lyrics-empty">
              <div className="cinema-lyrics-empty__icon">
                <Icon.Music width={24} height={24} />
              </div>
              <p className="cinema-lyrics-empty__title">
                {media?.active ? 'Enjoy the Atmosphere' : 'No Active Song'}
              </p>
              <p className="cinema-lyrics-empty__sub">
                {media?.active ? 'Synchronized lyrics unavailable for this track' : 'Play a track in YouTube Music or Spotify'}
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
