import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, LayoutGroup } from 'framer-motion';
import { formatTrackTime } from '../lib/format';
import { useLyrics } from '../hooks/useLyrics';
import { useLyricsTranslation } from '../hooks/useLyricsTranslation';
import { useHighResArt } from '../hooks/useHighResArt';
import { Art, Empty } from './bits';
import { Icon } from './icons';
import { island } from '../lib/bridge';
import MarqueeText from './MarqueeText';
import MiniLyrics from './MiniLyrics';
import MusicVolumeControl, { VolumeSpeakerIcon } from './MusicVolumeControl';
import SongProgressBar from './SongProgressBar';
import CompanionEyes from './CompanionEyes';
import FullLyrics, { sharedLyricsTransition } from './FullLyrics';
import VideoPiP from './VideoPiP';
import FavoritesMenu from './FavoritesMenu';
import LyricsSettingsPopover from './LyricsSettingsPopover';
import VolumePopover from './VolumePopover';
import { isTrackFavorite, addFavorite, removeFavorite, healFavoriteWithExactId } from '../lib/favorites';
import { playFavoriteTrack, getFriendlyProviderName } from '../lib/music-actions';
import {
  getLyricsStyle,
  setLyricsStyle,
  LYRICS_STYLES,
  getLyricsLayout,
  setLyricsLayout,
  LYRICS_LAYOUTS,
} from '../lib/lyrics-style-engine';

// Living Canvas fine-art mode is dormant during Pass 2.2.6 while building toward Cinema Mode
const ENABLE_CANVAS_ART = false;

export default function NowPlaying({
  media,
  platform,
  onControl,
  accentColor,
  onLyricsViewChange,
  videoStream,
  videoStreamActive,
  youtubeId,
  volume = 75,
  muted = false,
  volumeSupported = true,
  volumeUnavailableReason = '',
  onVolumeChange,
  onToggleMute,
  isDynamicMode = true,
  onOpenUtilities,
  companionMood = 'idle',
  companionAnimations = true,
}) {
  const { displayArt } = useHighResArt(media);
  // Music sources: dedicated music apps, YouTube Music, or any track with artist/provider metadata
  const isMusicApp = Boolean(
    (media.app && /spotify|apple music|itunes|tidal|deezer|foobar|amazon music|pandora|qobuz|winamp|youtube music|yt music|music\.youtube/i.test(media.app)) ||
    (media.provider && /spotify|apple|youtube_music|ytmusic/i.test(media.provider)) ||
    Boolean(media.artist && media.artist.trim().length > 0)
  );

  // Video sessions: dedicated local/streaming video players (Netflix, VLC, MPV) or explicit trailers without music metadata
  const isDedicatedVideoApp = Boolean(media.app && /netflix|prime video|disney|hulu|crunchyroll|vlc|mpv|potplayer|mpc-hc|movies & tv/i.test(media.app));
  const isTrailer = Boolean(media.title && /^(official\s+)?(trailer|teaser)\b/i.test((media.title || '').trim()));

  const isVideoSource = !isMusicApp && (isDedicatedVideoApp || isTrailer);

  const [viewMode, setViewMode] = useState(() => (isVideoSource ? 'cinema' : 'player'));
  const [showSongArt, setShowSongArt] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const hudTimerRef = useRef(null);

  const handleUserActivity = () => {
    setHudVisible(true);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      setHudVisible(false);
    }, 2800);
  };

  const handleMouseLeave = () => {
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    setHudVisible(false);
  };

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    };
  }, []);

  // Video source transition: only switch to cinema if a dedicated video source begins
  // and user is not currently in Full Lyrics
  const prevIsVideoSourceRef = useRef(isVideoSource);
  useEffect(() => {
    if (isVideoSource && !prevIsVideoSourceRef.current) {
      if (viewMode !== 'lyrics') {
        handleSetViewMode('cinema');
      }
    }
    prevIsVideoSourceRef.current = isVideoSource;
  }, [isVideoSource, viewMode]);
  const playing = media.status === 'playing';
  const [localNow, setLocalNow] = useState(Date.now);

  // Scrubbing & optimistic seek state
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPositionMs, setScrubPositionMs] = useState(null);
  const [optimisticSeek, setOptimisticSeek] = useState(null); // { posMs, timestamp }
  const barRef = useRef(null);

  useEffect(() => {
    if (!playing) return undefined;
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
  }, [playing, media.reportedAt, media.positionMs]);

  // Clear optimistic seek once SMTC catches up or after 3s timeout
  useEffect(() => {
    if (optimisticSeek) {
      const diff = Math.abs(media.positionMs - optimisticSeek.posMs);
      if (diff < 2000 || Date.now() - optimisticSeek.timestamp > 3000) {
        setOptimisticSeek(null);
      }
    }
  }, [media.positionMs, optimisticSeek]);

  const basePosMs = Number.isFinite(media.positionMs) ? media.positionMs : (Number(media.positionSec) || 0) * 1000;
  const reportedAtMs = Number.isFinite(media.reportedAt) ? media.reportedAt : (Number(media.updatedAt) || localNow);
  const effectiveDurationMs = Number.isFinite(media.durationMs) ? media.durationMs : (Number(media.durationSec) || 0) * 1000;
  const elapsed = playing ? Math.max(0, localNow - reportedAtMs) : 0;
  const hasDuration = effectiveDurationMs > 0;
  const rawPosition = Math.min(hasDuration ? effectiveDurationMs : Infinity, Math.max(0, basePosMs + elapsed));
  
  // Use scrubbing or optimistic seek position so the UI tracks user gesture with 0ms lag
  let displayPosition = rawPosition;
  if (isScrubbing && scrubPositionMs !== null) {
    displayPosition = scrubPositionMs;
  } else if (optimisticSeek && Date.now() - optimisticSeek.timestamp < 3000) {
    const optElapsed = playing ? Date.now() - optimisticSeek.timestamp : 0;
    displayPosition = Math.min(hasDuration ? effectiveDurationMs : Infinity, Math.max(0, optimisticSeek.posMs + optElapsed));
  }

  const pct = hasDuration ? Math.min(100, Math.max(0, (displayPosition / effectiveDurationMs) * 100)) : 0;
  const seed = `${media.title}${media.artist}`;

  // Fetch and synchronize lyrics using current playback position
  const { lyricsData, loading, activeLineIndex, syncType, offsetMs } = useLyrics(media, displayPosition);
  const {
    displayLyricsData,
    isTranslated,
    isTranslating,
    translateError,
    canTranslate,
    toggleTranslate,
  } = useLyricsTranslation(media, lyricsData);
  const activeLine = displayLyricsData?.lines && activeLineIndex >= 0 ? displayLyricsData.lines[activeLineIndex] : null;
  const activeWordIndex = activeLine?.words && activeLine.words.length > 0
    ? activeLine.words.findIndex((w) => displayPosition >= w.startMs && displayPosition < w.endMs)
    : -1;

  const npContainerRef = useRef(null);
  const playerCoverRef = useRef(null);
  const popoverRef = useRef(null);
  const [isSourceCoverHidden, setIsSourceCoverHidden] = useState(false);
  const [travelDelta, setTravelDelta] = useState({ x: -153, y: 2, scale: 64 / 126 });

  // Safety: whenever viewMode is not 'lyrics', ensure source cover is NEVER hidden
  useEffect(() => {
    if (viewMode !== 'lyrics' && isSourceCoverHidden) {
      setIsSourceCoverHidden(false);
    }
  }, [viewMode, isSourceCoverHidden]);

  // Synchronize viewMode on mount and clean up on unmount so parent layout bounds always match
  useEffect(() => {
    onLyricsViewChange?.(viewMode === 'player' ? false : viewMode);
    return () => {
      onLyricsViewChange?.(false);
    };
  }, [onLyricsViewChange]);

  // Notify parent of view mode change for dynamic height adjustment
  const handleSetViewMode = (mode) => {
    if (mode !== 'lyrics') {
      setIsSourceCoverHidden(false);
    }
    setViewMode(mode);
    onLyricsViewChange?.(mode === 'player' ? false : mode);
  };

  // Lyrics Appearance & Layout State (floating/normal, classic/kinetic)
  const [lyricsStyle, setLyricsStyleState] = useState(getLyricsStyle);
  const [lyricsLayout, setLyricsLayoutState] = useState(getLyricsLayout);
  const [showLyricsStylePopover, setShowLyricsStylePopover] = useState(false);
  const [metaballsMode, setMetaballsModeState] = useState(() => {
    try {
      const saved = localStorage.getItem('island_metaballs_mode');
      if (saved === 'aurora') return 'classic';
      return saved || 'dynamic';
    } catch {
      return 'dynamic';
    }
  });

  const handleSelectMetaballsMode = (newMode) => {
    setMetaballsModeState(newMode);
    try {
      localStorage.setItem('island_metaballs_mode', newMode);
      window.dispatchEvent(new CustomEvent('island:metaballs-mode-changed', { detail: newMode }));
      if (window.island?.setAuraSettings) {
        window.island.setAuraSettings({ mode: newMode });
      }
    } catch {}
  };

  useEffect(() => {
    const handleMetaballsChange = (e) => {
      if (e.detail) setMetaballsModeState(e.detail);
    };
    window.addEventListener('island:metaballs-mode-changed', handleMetaballsChange);

    let unsub;
    if (window.island?.on) {
      unsub = window.island.on('aura:settings-changed', (s) => {
        if (s?.mode) setMetaballsModeState(s.mode);
      });
    }
    return () => {
      window.removeEventListener('island:metaballs-mode-changed', handleMetaballsChange);
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (!showLyricsStylePopover) return;
    const handleOutsideClick = (e) => {
      const el = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (el && (el.closest('.lyrics-settings-popover') || el.closest('.np__lyrics-popover') || el.closest('.np__lyrics-popover-anchor'))) {
        return;
      }
      setShowLyricsStylePopover(false);
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowLyricsStylePopover(false);
      }
    };
    window.addEventListener('pointerdown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLyricsStylePopover]);

  const handleSelectLyricsStyle = (newStyle) => {
    setLyricsStyleState(newStyle);
    setLyricsStyle(newStyle);
  };

  const handleSelectLyricsLayout = (newLayout) => {
    setLyricsLayoutState(newLayout);
    setLyricsLayout(newLayout);
  };

  const openFullLyricsWithGlide = () => {
    let delta = { x: -153, y: 2, scale: 64 / 126 };
    if (playerCoverRef.current && npContainerRef.current) {
      const p = playerCoverRef.current.getBoundingClientRect();
      const c = npContainerRef.current.getBoundingClientRect();
      if (p.width > 0 && c.width > 0) {
        // Measure source position relative to common container
        const srcLeft = p.left - c.left;
        const srcTop = p.top - c.top;
        // In FullLyrics, top navbar is hidden so FullLyrics starts at container top
        // Destination artwork is 126px wide, centered in container
        const destLeft = (c.width - 126) / 2;
        // Destination top in FullLyrics: 8px padding + 26px top-bar + 4px margin = 38px
        const destTop = 38;
        delta = {
          x: Math.round(srcLeft - destLeft),
          y: Math.round(srcTop - destTop),
          scale: Math.max(0.2, Math.min(1, p.width / 126)),
        };
      }
    }
    setTravelDelta(delta);
    setIsSourceCoverHidden(true);
    handleSetViewMode('lyrics');
  };

  // Unified favorite track state
  const [isFavorite, setIsFavorite] = useState(() => isTrackFavorite(media));

  useEffect(() => {
    setIsFavorite(isTrackFavorite(media));
    const handleFavChange = () => {
      setIsFavorite(isTrackFavorite(media));
    };
    window.addEventListener('island:favorites-changed', handleFavChange);
    return () => window.removeEventListener('island:favorites-changed', handleFavChange);
  }, [media.title, media.artist]);

  // Listen for navigation events (e.g. from Jadu "show_favorites")
  useEffect(() => {
    const handleNav = (e) => {
      if (e.detail?.viewMode === 'favorites') {
        handleSetViewMode('favorites');
      }
    };
    window.addEventListener('island:navigate', handleNav);
    return () => window.removeEventListener('island:navigate', handleNav);
  }, []);

  const toggleFavorite = (e) => {
    e.stopPropagation();
    if (isFavorite) {
      removeFavorite(media);
      setIsFavorite(false);
    } else {
      const isSpotify =
        (media.app || '').toLowerCase().includes('spotify') ||
        (media.rawAppId || '').toLowerCase().includes('spotify');
      addFavorite(media, null, isSpotify ? null : companionState);
      setIsFavorite(true);
    }
  };

  const [companionState, setCompanionState] = useState(() => (typeof window !== 'undefined' && window.__islandCompanionState) || null);
  const [playbackFeedback, setPlaybackFeedback] = useState(null);

  useEffect(() => {
    if (window.island?.companion?.getStatus) {
      window.island.companion
        .getStatus()
        .then((status) => {
          setCompanionState(status);
          if (typeof window !== 'undefined') window.__islandCompanionState = status;
        })
        .catch(() => {});
    }

    const unsubStatus = window.island?.on?.('companion:status-changed', (data) => {
      const nextStatus = data?.info || data;
      setCompanionState(nextStatus);
      if (typeof window !== 'undefined') window.__islandCompanionState = nextStatus;
    });

    const unsubPlayback = window.island?.on?.('companion:playback-state', (data) => {
      if (data?.event === 'playing') {
        setPlaybackFeedback({ state: 'confirmed_playing', text: 'Confirmed playing' });
        if (data.videoId && (data.title || data.raw?.title)) {
          const trackTitle = data.title || data.raw?.title;
          healFavoriteWithExactId(trackTitle, data.videoId);
        }
      } else if (data?.event === 'autoplay_blocked') {
        setPlaybackFeedback({ state: 'autoplay_blocked', text: 'Autoplay blocked by browser. Click Play in YouTube Music.' });
      } else if (data?.event === 'failed') {
        setPlaybackFeedback({ state: 'failed', text: data.error || 'Playback failed' });
      }
    });

    return () => {
      unsubStatus?.();
      unsubPlayback?.();
    };
  }, []);

  const handlePlayFavoriteTrack = (item) => {
    const res = playFavoriteTrack(item, {
      media,
      companion: companionState,
      onControl,
      onOpenUrl: (url) => window.island?.media?.openUrl?.(url),
      onDispatchCompanion: (cmd) => {
        try {
          const p = window.island?.companion?.dispatchCommand?.(cmd);
          if (p && typeof p.catch === 'function') {
            p.catch((err) => console.warn('[NowPlaying] dispatchCommand error:', err.message));
          }
          return p;
        } catch (e) {
          return null;
        }
      },
      storage: typeof window !== 'undefined' ? window.localStorage : null,
    });

    if (res && res.playbackState) {
      const providerName = getFriendlyProviderName(item.provider);
      if (res.playbackState === 'playback_requested') {
        setPlaybackFeedback({ state: 'playback_requested', text: `Requesting ${item.title} on ${providerName}...` });
      } else if (res.playbackState === 'opening_provider') {
        setPlaybackFeedback({ state: 'opening_provider', text: `Opening ${item.title} in ${providerName}...` });
      }
    }
    return res;
  };

  // Reset scrubbing and optimistic seek on track change without altering player view navigation
  useEffect(() => {
    setIsScrubbing(false);
    setScrubPositionMs(null);
  }, [media.title, media.artist]);

  // Scrubbing handlers
  const calculatePositionFromPointer = (e) => {
    if (!hasDuration || !barRef.current) return null;
    const rect = barRef.current.getBoundingClientRect();
    const clickX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = rect.width > 0 ? clickX / rect.width : 0;
    return Math.round(ratio * media.durationMs);
  };

  const handlePointerDown = (e) => {
    if (!hasDuration || e.button !== 0) return;
    const targetMs = calculatePositionFromPointer(e);
    if (targetMs === null) return;
    setIsScrubbing(true);
    setScrubPositionMs(targetMs);

    const onPointerMove = (ev) => {
      const ms = calculatePositionFromPointer(ev);
      if (ms !== null) setScrubPositionMs(ms);
    };

    const onPointerUp = (ev) => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      const finalMs = calculatePositionFromPointer(ev);
      setIsScrubbing(false);
      setScrubPositionMs(null);
      if (finalMs !== null) {
        setOptimisticSeek({ posMs: finalMs, timestamp: Date.now() });
        island?.media?.seek?.(finalMs / 1000);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  if (viewMode === 'favorites') {
    return (
      <FavoritesMenu
        onPlayTrack={handlePlayFavoriteTrack}
        onClose={() => handleSetViewMode(isVideoSource ? 'cinema' : 'player')}
        accentColor={accentColor}
      />
    );
  }

  // If not in full lyrics mode and media is inactive, show empty state.
  // Full Lyrics stays mounted during track changes and transient metadata gaps.
  if (!media.active && viewMode !== 'lyrics') {
    let emptyTitle = 'Nothing playing';
    let emptyHint = 'Start audio or video in Spotify, your browser, or any media player and it will show up here.';

    if (playbackFeedback?.state === 'autoplay_blocked') {
      emptyTitle = 'Autoplay Paused';
      emptyHint = 'YouTube Music loaded the song, but your browser requires a single click to start audio. Please click Play in YouTube Music.';
    } else if (playbackFeedback?.state === 'playback_requested') {
      emptyTitle = 'Connecting to Player...';
      emptyHint = playbackFeedback.text;
    } else if (playbackFeedback?.state === 'opening_provider') {
      emptyTitle = 'Opening Provider...';
      emptyHint = playbackFeedback.text;
    }

    return (
      <Empty
        icon={Icon.Music}
        title={emptyTitle}
        hint={emptyHint}
        action={
          <button
            type="button"
            className="fav-browse-btn"
            onClick={() => handleSetViewMode('favorites')}
            title="Browse and play your saved favorites"
          >
            <Icon.Heart width={12} height={12} filled style={{ color: accentColor || 'var(--music-accent, #ff3b69)' }} />
            <span>Browse Favorites</span>
          </button>
        }
      />
    );
  }

  const handleSkip = (seconds) => {
    const targetMs = Math.max(0, Math.min(hasDuration ? media.durationMs : Infinity, displayPosition + seconds * 1000));
    setOptimisticSeek({ posMs: targetMs, timestamp: Date.now() });
    island?.media?.seek?.(targetMs / 1000);
  };

  // Widescreen Cinema PiP Player (YouTube Fullscreen HUD: Full video with overlay title & controls)
  if (viewMode === 'cinema') {
    return (
      <div
        className={`cinema-pip cinema-pip--yt-hud${hudVisible ? ' is-hud-visible' : ''}`}
        onMouseMove={handleUserActivity}
        onMouseEnter={handleUserActivity}
        onMouseLeave={handleMouseLeave}
      >
        <div className="cinema-pip__stage">
          <VideoPiP
            media={media}
            accentColor={accentColor}
            displayPosition={displayPosition}
            youtubeId={youtubeId || media?.youtubeId}
            stream={videoStream}
            streamActive={videoStreamActive}
            showSongArt={showSongArt}
            posterUrl={displayArt}
          />

          {/* YouTube Fullscreen Style Top Overlay */}
          <div className="cinema-hud__top">
            <div className="cinema-hud__meta">
              <MarqueeText text={media.title} className="cinema-hud__title" />
              <div className="cinema-hud__subrow">
                <span className="cinema-hud__app">{media.app || 'YouTube'}</span>
                {media.artist && <span className="cinema-hud__dot">•</span>}
                {media.artist && <span className="cinema-hud__artist">{media.artist}</span>}
              </div>
            </div>

            <div className="cinema-hud__actions">
              <button
                type="button"
                className={`heart-btn heart-btn--hud${isFavorite ? ' is-favorite' : ''}`}
                onClick={toggleFavorite}
                aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                style={{ '--heart-color': accentColor || 'var(--music-accent, #ff3b69)' }}
                title={isFavorite ? 'Favorited' : 'Favorite'}
              >
                {isFavorite ? <Icon.HeartSolid width={13} height={13} /> : <Icon.Heart width={13} height={13} />}
              </button>

              {ENABLE_CANVAS_ART && (
                <button
                  type="button"
                  className={`cinema-hud__switch-btn${showSongArt ? ' is-active' : ''}`}
                  onClick={() => setShowSongArt((prev) => !prev)}
                  title={showSongArt ? 'Switch to Studio Poster' : 'View Living Canvas Song Art'}
                >
                  <Icon.Sparkles width={11} height={11} />
                  <span>{showSongArt ? 'Poster' : 'Song Art'}</span>
                </button>
              )}

              <button
                type="button"
                className="cinema-hud__switch-btn"
                onClick={() => handleSetViewMode('player')}
                title="Switch to Music View"
              >
                <Icon.Music width={11} height={11} />
                <span>Music View</span>
              </button>
            </div>
          </div>

          {/* YouTube Fullscreen Style Bottom Overlay */}
          <div className="cinema-hud__bottom">
            <div className="np__progress np__progress--hud">
              <span className="np__time-text">{formatTrackTime(displayPosition)}</span>
              <div
                ref={barRef}
                className={`np__bar${isScrubbing ? ' is-scrubbing' : ''}`}
                onPointerDown={handlePointerDown}
                role="slider"
                aria-label="Seek track position"
                aria-valuemin={0}
                aria-valuemax={media.durationMs || 100}
                aria-valuenow={displayPosition}
                tabIndex={0}
              >
                {hasDuration && (
                  <div
                    className="np__fill"
                    style={{
                      width: `${pct}%`,
                      background: accentColor || 'var(--accent)',
                    }}
                  >
                    <div className="np__thumb" />
                  </div>
                )}
              </div>
              <span className="np__time-text">
                {hasDuration ? formatTrackTime(media.durationMs) : 'Live'}
              </span>
            </div>

            <div className="np__controls np__controls--hud">
              <button type="button" className="icon-btn icon-btn--hud" aria-label="Previous track" onClick={() => onControl('previous')} title="Previous">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                </svg>
              </button>
              <button type="button" className="play-btn play-btn--hud" aria-label={playing ? 'Pause' : 'Play'} onClick={() => onControl('playpause')}>
                {playing ? (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="4.5" width="4.4" height="15" rx="1.4" />
                    <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4" />
                  </svg>
                ) : (
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                  </svg>
                )}
              </button>
              <button type="button" className="icon-btn icon-btn--hud" aria-label="Next track" onClick={() => onControl('next')} title="Next">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Shared Music Player & Full Lyrics Views with FLIP Layout Transitions & Position Glider
  return (
    <div
      ref={npContainerRef}
      className="np-outer-wrapper"
      style={{ position: 'relative', width: '100%', height: '100%' }}
    >
      <LayoutGroup id="nowplaying-lyrics-group">
        <AnimatePresence mode="popLayout" initial={false}>
          {viewMode === 'lyrics' ? (
            <motion.div
              key="lyrics-view"
              className="np-view-wrapper np-view-wrapper--lyrics"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.28 }}
            >
              <FullLyrics
                media={media}
                displayArt={displayArt}
                lyricsData={displayLyricsData}
                loading={loading}
                activeLineIndex={activeLineIndex}
                currentPositionMs={displayPosition}
                onControl={onControl}
                onClose={() => {
                  setIsSourceCoverHidden(false);
                  handleSetViewMode(isVideoSource ? 'cinema' : 'player');
                }}
                accentColor={accentColor}
                isFavorite={isFavorite}
                toggleFavorite={toggleFavorite}
                travelDelta={travelDelta}
                lyricsStyle={lyricsStyle}
                onLyricsStyleChange={setLyricsStyleState}
                lyricsLayout={lyricsLayout}
                onLyricsLayoutChange={setLyricsLayoutState}
                onSeek={(posSec) => {
                  setOptimisticSeek({ posMs: posSec * 1000, timestamp: Date.now() });
                  island?.media?.seek?.(posSec);
                }}
              />
            </motion.div>
          ) : (
            <motion.div
              key="player-view"
              className="np-view-wrapper np-view-wrapper--player"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.28 }}
            >
              <div className="np np--two-col">
                {Boolean(typeof window !== 'undefined' && (window.__ISLAND_DEBUG_LYRICS__ || localStorage.getItem('island_debug_lyrics') === 'true')) && lyricsData && (
                  <div className="lyric-sync-diagnostic" title="Lyric Sync Dev Diagnostic">
                    <span className="lsd__item">{lyricsData.provider || 'LRCLIB'}</span>
                    <span className="lsd__dot">•</span>
                    <span className={`lsd__item lsd__badge lsd__badge--${syncType || 'line'}`}>{syncType || 'line'}</span>
                    <span className="lsd__dot">•</span>
                    <span className="lsd__item">
                      {(lyricsData.lines || []).filter((l) => l.words && l.words.length > 0).length}/{(lyricsData.lines || []).length} words
                    </span>
                    <span className="lsd__dot">•</span>
                    <span className="lsd__item">
                      L#{activeLineIndex >= 0 ? activeLineIndex : '-'}{activeWordIndex >= 0 ? ` W#${activeWordIndex}` : ''}
                    </span>
                    <span className="lsd__dot">•</span>
                    <span className="lsd__item">
                      {(displayPosition / 1000).toFixed(1)}s ({offsetMs >= 0 ? `+${offsetMs}` : offsetMs}ms)
                    </span>
                  </div>
                )}
                <div className="np__main">
                  {/* LEFT COLUMN: Large Square Cover -> Title -> Artist (Clean, compact, no bottom sprawl) */}
                  <div className="np__left">
                    <motion.div
                      ref={playerCoverRef}
                      layoutId="island-album-art-wrap"
                      className="np__cover-wrap np__cover-wrap--clickable"
                      transition={sharedLyricsTransition}
                      onClick={() => handleSetViewMode('cinema')}
                      role="button"
                      tabIndex={0}
                      aria-label="Open Cinema Mode"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSetViewMode('cinema');
                        }
                      }}
                      style={{
                        opacity: isSourceCoverHidden ? 0 : 1,
                      }}
                    >
                      {displayArt ? (
                        <motion.img
                          layoutId="island-album-art-img"
                          src={displayArt}
                          alt=""
                          className="np__cover-img"
                          transition={sharedLyricsTransition}
                        />
                      ) : (
                        <Art src={null} seed={seed} size={164} radius={14} />
                      )}
                    </motion.div>

                    <motion.div
                      layoutId="island-track-meta"
                      className="np__meta np__meta--two-col"
                      transition={sharedLyricsTransition}
                    >
                      <MarqueeText
                        text={media.title || 'Now Playing'}
                        className="np__title np__title--expanded"
                        centerWhenFits
                      />
                      <MarqueeText
                        text={media.artist || 'Unknown artist'}
                        className="np__artist np__artist--expanded"
                        centerWhenFits
                      />
                    </motion.div>
                  </div>

                  {/* RIGHT COLUMN: Top Companion Eyes -> 3-Line Synchronized Lyrics -> Unified Bottom Control Deck */}
                  <div className="np__right np__right--two-col">
                    <div className="np__right-top">
                      <button
                        type="button"
                        className="expanded-music__eyes-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenUtilities?.();
                        }}
                        title="Open Utilities"
                        aria-label="Open Utilities"
                      >
                        <CompanionEyes size="sm" mood={playing ? 'music' : companionMood} animationsEnabled={companionAnimations} />
                      </button>
                    </div>

                    {isVideoSource || (!isMusicApp && !loading && !(displayLyricsData?.lines?.length > 0)) ? (
                      <div className="np__watching-badge" style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        alignSelf: 'flex-start',
                        padding: '5px 11px',
                        borderRadius: 999,
                        background: 'rgba(255, 255, 255, 0.07)',
                        border: '1px solid rgba(255, 255, 255, 0.1)',
                        fontSize: 11.5,
                        fontWeight: 500,
                        color: 'rgba(255, 255, 255, 0.72)',
                        marginTop: 6,
                      }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: accentColor || '#38bdf8' }} />
                        <span>Now Watching{media.app ? ` · ${media.app}` : ''}</span>
                      </div>
                    ) : (
                      <MiniLyrics
                        lyricsData={displayLyricsData}
                        loading={loading}
                        activeLineIndex={activeLineIndex}
                        currentPositionMs={displayPosition}
                        playing={playing}
                        accentColor={accentColor}
                        onClick={openFullLyricsWithGlide}
                        lyricsStyle={lyricsStyle}
                        trackSeed={seed}
                        activeLineOffset={44}
                      />
                    )}

                    {/* Compact Control Deck: Full-width scrubber + Playback controls + Dynamic volume & lyrics pills */}
                    <div className="np__control-deck np__right-footer">
                      <motion.div
                        layoutId="island-progress-wrap"
                        className="np__progress np__progress--deck"
                        transition={sharedLyricsTransition}
                      >
                        <SongProgressBar
                          positionMs={displayPosition}
                          durationMs={effectiveDurationMs}
                          playing={playing}
                          reportedAt={reportedAtMs}
                          accentColor={accentColor}
                          onSeek={(posSec) => {
                            setOptimisticSeek({ posMs: posSec * 1000, timestamp: Date.now() });
                            island?.media?.seek?.(posSec);
                          }}
                          canSeek={media.canSeek !== false}
                        />
                      </motion.div>

                      <div className="np__controls-row np__controls-row--centered">
                        {/* UNIFIED CENTERED CLUSTER: Cinema/Translate on left, Transport in center, Settings on right */}
                        <div className="np__controls-cluster">
                          <div className="np__left-actions">
                            {/* Fullscreen Cinema View Button (Music / Lyrics only — hidden for Netflix/VLC video-only sessions) */}
                            {!isVideoSource && (isMusicApp || loading || (displayLyricsData?.lines?.length > 0)) && (
                              <button
                                type="button"
                                className="np__tab-pill np__tab-pill--cinema"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (window.island?.openCinema) {
                                    window.island.openCinema();
                                  }
                                }}
                                title="Fullscreen Cinema View (F11)"
                                aria-label="Fullscreen Cinema View"
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                                </svg>
                              </button>
                            )}

                            {/* On-Demand Lyrics Translate Toggle */}
                            {!isVideoSource && canTranslate && (
                              <button
                                type="button"
                                className={`np__tab-pill np__tab-pill--translate${isTranslated ? ' is-active' : ''}${isTranslating ? ' is-loading' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleTranslate();
                                }}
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
                                aria-label="Translate lyrics to English"
                                aria-pressed={isTranslated}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="m5 8 6 6" />
                                  <path d="m4 14 6-6 2-3" />
                                  <path d="M2 5h12" />
                                  <path d="M7 2h1" />
                                  <path d="m22 22-5-10-5 10" />
                                  <path d="M14 18h6" />
                                </svg>
                              </button>
                            )}
                          </div>

                          <div className="np__controls np__controls--left-aligned">
                            <button type="button" className="icon-btn" aria-label="Previous track" onClick={() => onControl('previous')} title="Previous">
                              <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                              </svg>
                            </button>
                            <button type="button" className="play-btn play-btn--compact" aria-label={playing ? 'Pause' : 'Play'} onClick={() => onControl('playpause')}>
                              {playing ? (
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <rect x="6" y="4.5" width="4.4" height="15" rx="1.4" />
                                  <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4" />
                                </svg>
                              ) : (
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                                </svg>
                              )}
                            </button>
                            <button type="button" className="icon-btn" aria-label="Next track" onClick={() => onControl('next')} title="Next">
                              <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                              </svg>
                            </button>
                          </div>

                          {/* Player Settings balanced on right side */}
                          <div className="np__volume-inline-wrap" style={{ justifyContent: 'flex-end' }}>
                            <div className="np__lyrics-popover-anchor" ref={popoverRef}>
                              <button
                                type="button"
                                className={`np__tab-pill np__tab-pill--gear${showLyricsStylePopover ? ' is-active is-expanded' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowLyricsStylePopover((prev) => !prev);
                                }}
                                title="Player Settings"
                                aria-label="Player settings"
                              >
                                <Icon.Sliders width={12} height={12} />
                              </button>
                              <AnimatePresence>
                                {showLyricsStylePopover && (
                                  <LyricsSettingsPopover
                                    anchorRef={popoverRef}
                                    isOpen={showLyricsStylePopover}
                                    onClose={() => setShowLyricsStylePopover(false)}
                                    layout={lyricsLayout}
                                    onLayoutChange={handleSelectLyricsLayout}
                                    style={lyricsStyle}
                                    onStyleChange={handleSelectLyricsStyle}
                                    metaballsMode={metaballsMode}
                                    onMetaballsModeChange={handleSelectMetaballsMode}
                                    accentColor={accentColor}
                                    preferredPlacement="top"
                                  />
                                )}
                              </AnimatePresence>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </LayoutGroup>

    </div>
  );
}
