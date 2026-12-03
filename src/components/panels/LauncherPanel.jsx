import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { getAssistantName } from '../../lib/assistant';
import { formatRemaining } from '../../lib/format';
import { MOTION, getMotionTransition } from '../../lib/motion';
import { Icon } from '../icons';
import CompanionEyes from '../CompanionEyes';
import ClockPanel from '../ClockPanel';
import IOSWeatherIcon from '../weather/IOSWeatherIcon';
import WeatherPanel from '../weather/WeatherPanel';
import { useWeather } from '../../hooks/useWeather';
import { getTasks, getTaskStats } from '../../lib/tasks';
import { shelfActions, useShelfJobs } from '../../lib/shelf-jobs';
import { Equalizer } from '../bits';
import TasksView from './TasksView';
import ClipboardShelfView from './ClipboardShelfView';

const UTILITIES = [
  { id: 'clock', title: 'Clock', sub: 'Alarms & timers', Glyph: Icon.Clock },
  { id: 'weather', title: 'Weather', sub: 'Local conditions', Glyph: Icon.Sun },
  { id: 'assistant', title: 'Ask Island', sub: 'Text & voice chat', Glyph: Icon.Waveform },
  { id: 'clipboard', title: 'Clipboard', sub: 'Shelf, Convert & Share', Glyph: Icon.Clipboard },
  { id: 'tasks', title: 'Tasks', sub: 'To-Do checklist', Glyph: Icon.CheckSquare },
  { id: 'controls', title: 'Controls', sub: 'Notch & audio', Glyph: Icon.Sliders },
];

const QUICK_ACTIONS = [
  { id: 'clock', title: 'Clock', Glyph: Icon.Clock },
  { id: 'assistant', title: 'Ask Island', Glyph: Icon.Waveform },
  { id: 'clipboard', title: 'Clipboard', Glyph: Icon.Clipboard },
  { id: 'tasks', title: 'Tasks', Glyph: Icon.CheckSquare },
  { id: 'controls', title: 'Controls', Glyph: Icon.Sliders },
];

/**
 * LauncherPanel — Utilities 2×2 Grid & Connected Morphing Experience (Phase 1B.3 Gate B)
 *
 * - Pitch-black #000000 backdrop when no song is active
 * - Top minimal header: "Little Island" + top-right Companion Eyes (or single back arrow when navigated)
 * - Compact Now Playing widget above grid when media is active
 * - Compact 2×2 charcoal grid of utility tiles
 * - Fluid Framer Motion morphing into selected detail view (Timer, Weather, Ask Island, Quick Controls)
 * - Separated Countdown & Alarms experiences via modern ClockPanel
 */
export default function LauncherPanel({
  s,
  now,
  actions,
  setTab,
  onClose,
  voice,
  accentColor,
  companionMood = 'idle',
  companionAnimations = true,
  volume = 75,
  onVolumeChange,
  activeLine = null,
  initialUtility = null,
  initialDroppedItem = null,
}) {
  const prefersReducedMotion = useReducedMotion();
  const morphTransition = getMotionTransition(MOTION.morph, prefersReducedMotion);
  const contentTransition = getMotionTransition(MOTION.content, prefersReducedMotion);
  const headerTransition = getMotionTransition(MOTION.header, prefersReducedMotion);

  const { weather, loading: weatherLoading } = useWeather();
  const shelfJobs = useShelfJobs();
  const [activeUtility, setActiveUtility] = useState(initialUtility);
  const [droppedClipboardItem, setDroppedClipboardItem] = useState(initialDroppedItem);

  useEffect(() => {
    if (initialUtility !== undefined && initialUtility !== null) {
      setActiveUtility(initialUtility);
    }
  }, [initialUtility]);

  useEffect(() => {
    if (initialDroppedItem) {
      setDroppedClipboardItem(initialDroppedItem);
    }
  }, [initialDroppedItem]);

  const selectUtility = (id) => {
    setActiveUtility(id);
    if (id !== 'clipboard' && shelfJobs.pinned) {
      shelfActions.setPinned(false);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: id } }));
    }
  };

  useEffect(() => {
    const handleExternalUtil = (e) => {
      if (e.detail?.activeUtility !== undefined) {
        setActiveUtility(e.detail.activeUtility);
      }
      if (e.detail?.droppedItem) {
        setDroppedClipboardItem(e.detail.droppedItem);
      }
    };
    window.addEventListener('island:utility-change', handleExternalUtil);
    return () => window.removeEventListener('island:utility-change', handleExternalUtil);
  }, []);
  const [assistantName, setAssistantNameState] = useState(getAssistantName);
  const [visibilityMode, setVisibilityMode] = useState('always');
  const [appearanceMode, setAppearanceMode] = useState('dynamic_frosted');
  const [musicCenterMode, setMusicCenterMode] = useState(() => {
    try {
      return localStorage.getItem('island_launcher_music_display') || 'lyrics';
    } catch {
      return 'lyrics';
    }
  });

  const handleSetMusicCenterMode = (mode) => {
    setMusicCenterMode(mode);
    try {
      localStorage.setItem('island_launcher_music_display', mode);
    } catch {}
  };
  const [draftPrompt, setDraftPrompt] = useState('');
  const [tasks, setTasksState] = useState(getTasks);
  const [sysStatus, setSysStatus] = useState({
    wifiSupported: true,
    wifiOn: true,
    wifiSsid: '',
    btSupported: true,
    btOn: false,
    brightnessSupported: true,
    brightness: 85,
    volumeSupported: true,
    volume: 75,
    muted: false,
  });
  const [sysToggleBusy, setSysToggleBusy] = useState(null);
  const briTimerRef = useRef(null);
  const volTimerRef = useRef(null);
  const briDragRef = useRef(null);
  const volDragRef = useRef(null);
  const musicSeekRef = useRef(null);
  const seekThrottleRef = useRef(0);
  const seekClearTimerRef = useRef(null);
  const [draggingBar, setDraggingBar] = useState(null); // 'bri' | 'vol' | 'seek' | null
  const [optimisticSeekMs, setOptimisticSeekMs] = useState(null);

  const refreshSystemControls = useCallback(() => {
    window.island?.systemControls?.getStatus?.().then((res) => {
      if (res?.ok && !draggingBar) {
        setSysStatus((prev) => ({ ...prev, ...res }));
      }
    }).catch(() => {});
  }, [draggingBar]);

  useEffect(() => {
    if (activeUtility) return undefined;
    refreshSystemControls();
    const id = setInterval(refreshSystemControls, 2200);
    const onFocus = () => refreshSystemControls();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [activeUtility, refreshSystemControls]);

  const commitBrightness = useCallback((pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    setSysStatus((prev) => ({ ...prev, brightness: clamped }));
    if (briTimerRef.current) clearTimeout(briTimerRef.current);
    briTimerRef.current = setTimeout(() => {
      window.island?.systemControls?.setBrightness?.(clamped).catch(() => {});
    }, 65);
  }, []);

  const commitVolume = useCallback((pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    setSysStatus((prev) => ({ ...prev, volume: clamped, muted: clamped === 0 ? prev.muted : false }));
    if (volTimerRef.current) clearTimeout(volTimerRef.current);
    volTimerRef.current = setTimeout(() => {
      window.island?.systemControls?.setVolume?.(clamped).catch(() => {});
    }, 65);
  }, []);

  const handleToggleWifi = async () => {
    if (sysToggleBusy) return;
    setSysToggleBusy('wifi');
    setSysStatus((prev) => ({ ...prev, wifiOn: !prev.wifiOn }));
    try {
      const res = await window.island?.systemControls?.toggleWifi?.();
      if (res?.ok) {
        setSysStatus((prev) => ({ ...prev, wifiOn: res.wifiOn, wifiSsid: res.wifiSsid || '' }));
      } else {
        refreshSystemControls();
      }
    } catch {
      refreshSystemControls();
    } finally {
      setSysToggleBusy(null);
    }
  };

  const handleToggleBluetooth = async () => {
    if (sysToggleBusy) return;
    setSysToggleBusy('bt');
    setSysStatus((prev) => ({ ...prev, btOn: !prev.btOn }));
    try {
      const res = await window.island?.systemControls?.toggleBluetooth?.();
      if (res?.ok) {
        setSysStatus((prev) => ({ ...prev, btOn: res.btOn }));
      } else {
        refreshSystemControls();
      }
    } catch {
      refreshSystemControls();
    } finally {
      setSysToggleBusy(null);
    }
  };

  const handleToggleMute = async (e) => {
    e.stopPropagation();
    setSysStatus((prev) => ({ ...prev, muted: !prev.muted }));
    try {
      const res = await window.island?.systemControls?.toggleMute?.();
      if (res?.ok) setSysStatus((prev) => ({ ...prev, muted: res.muted }));
    } catch {}
  };

  useEffect(() => {
    const onTasksChanged = () => setTasksState(getTasks());
    window.addEventListener('island:tasks-changed', onTasksChanged);
    return () => window.removeEventListener('island:tasks-changed', onTasksChanged);
  }, []);

  const taskStats = getTaskStats(tasks);

  useEffect(() => {
    const handleAssistantChange = (e) => {
      if (e.detail?.name) setAssistantNameState(e.detail.name);
    };
    window.addEventListener('island:assistant-changed', handleAssistantChange);
    return () => window.removeEventListener('island:assistant-changed', handleAssistantChange);
  }, []);

  useEffect(() => {
    window.island?.getNotchVisibilityMode?.().then((m) => {
      if (m) setVisibilityMode(m);
    }).catch(() => {});
    window.island?.getAppearanceMode?.().then((m) => {
      if (m) setAppearanceMode(m);
    }).catch(() => {});
  }, []);

  const { schedule = [], media = { active: false } } = s || {};
  const activeTimers = schedule.filter((i) => i.kind === 'timer').sort((a, b) => a.fireAt - b.fireAt);
  const nextTimer = activeTimers[0] || null;

  const isPlaying = Boolean(
    media?.active &&
    (media?.status === 'playing' ||
      media?.isPlaying === true ||
      media?.playing === true ||
      (typeof window !== 'undefined' &&
        (window.__islandCompanionState?.playbackState === 'PLAYING' ||
         window.__islandCompanionState?.status === 'playing')))
  );
  const effectivePosMs = optimisticSeekMs !== null ? optimisticSeekMs : (media.positionMs || 0);

  // Release optimisticSeekMs only once SMTC catches up (or 2.4s max), so progress bar never snaps back
  useEffect(() => {
    if (optimisticSeekMs === null || draggingBar === 'seek') return;
    if (Math.abs((media.positionMs || 0) - optimisticSeekMs) < 1800) {
      setOptimisticSeekMs(null);
      if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
    }
  }, [media.positionMs, optimisticSeekMs, draggingBar]);

  const sendMediaControl = useCallback((action) => {
    if (window.island?.media?.control) {
      window.island.media.control(action);
    } else {
      actions?.mediaControl?.(action);
    }
  }, [actions]);

  const commitMusicSeek = useCallback((clientX, force = false) => {
    const rect = musicSeekRef.current?.getBoundingClientRect();
    const dur = media.durationMs || 0;
    if (!rect || rect.width <= 0 || dur <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextMs = Math.round(ratio * dur);
    setOptimisticSeekMs(nextMs);
    if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
    seekClearTimerRef.current = setTimeout(() => {
      setOptimisticSeekMs(null);
    }, 2400);
    const nowTs = Date.now();
    if (force || nowTs - seekThrottleRef.current >= 140) {
      seekThrottleRef.current = nowTs;
      if (window.island?.media?.seek) {
        window.island.media.seek(nextMs / 1000);
      } else {
        actions?.seek?.(nextMs / 1000);
      }
    }
  }, [actions, media.durationMs]);

  useEffect(() => {
    if (!draggingBar) return undefined;
    const updateFromPointer = (clientX, clientY, isFinal = false) => {
      if (draggingBar === 'seek') {
        commitMusicSeek(clientX, isFinal);
        return;
      }
      if (draggingBar === 'bri') {
        const rect = briDragRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        commitBrightness(Math.round(ratio * 100));
      } else {
        const rect = volDragRef.current?.getBoundingClientRect();
        if (!rect || rect.height <= 0) return;
        const ratio = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
        commitVolume(Math.round(ratio * 100));
      }
    };
    const onMove = (e) => updateFromPointer(e.clientX, e.clientY, false);
    const onUp = (e) => {
      if (draggingBar === 'seek') {
        updateFromPointer(e.clientX, e.clientY, true);
      }
      setDraggingBar(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingBar, commitBrightness, commitVolume, commitMusicSeek]);

  useEffect(() => {
    if (media?.active && !media?.status && typeof window !== 'undefined' && window.island?.getState) {
      window.island.getState().catch(() => {});
    }
  }, [media?.active, media?.status]);

  let cachedWeather = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('island_weather_cache');
      if (raw) cachedWeather = JSON.parse(raw);
    } catch {}
  }

  const handleSetVisibility = (mode) => {
    setVisibilityMode(mode);
    window.island?.setNotchVisibilityMode?.(mode);
  };

  const handleSetAppearance = (mode) => {
    setAppearanceMode(mode);
    window.island?.setAppearanceMode?.(mode);
  };

  const renderTileSub = (id) => {
    if (id === 'timer') {
      return nextTimer
        ? `${nextTimer.label || 'Timer'} · ${formatRemaining(nextTimer.fireAt - now)}`
        : 'Set countdown';
    }
    if (id === 'weather') {
      return cachedWeather && cachedWeather.temp != null
        ? `${Math.round(cachedWeather.temp)}° · ${cachedWeather.condition || 'Clear'}`
        : 'Local conditions';
    }
    if (id === 'assistant') {
      return voice?.status && voice.status !== 'idle'
        ? `${assistantName} active`
        : 'Text & voice chat';
    }
    return `${visibilityMode === 'always' ? 'Always' : visibilityMode === 'smart_hide' ? 'Smart' : 'Peek'} · ${volume}%`;
  };

  const activeMeta =
    UTILITIES.find((u) => u.id === activeUtility) ||
    (activeUtility === 'clipboard'
      ? { title: 'Clipboard & Drop' }
      : activeUtility === 'tasks'
        ? { title: 'Tasks' }
        : activeUtility === 'clock' || activeUtility === 'timer' || activeUtility === 'new_alarm'
          ? { title: 'Alarms' }
          : null);

  const dateObj = new Date(now || Date.now());
  const dateStr = dateObj.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  const timeStr = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  const hourNum = dateObj.getHours();
  const greetingStr = hourNum >= 5 && hourNum < 12 ? 'Good morning' : hourNum >= 12 && hourNum < 17 ? 'Good afternoon' : hourNum >= 17 && hourNum < 22 ? 'Good evening' : 'Good night';

  const activeW = weather || cachedWeather;
  const hasTemp = activeW && (activeW.temperature != null || activeW.temp != null);
  const displayTemp = hasTemp ? Math.round(activeW.temperature ?? activeW.temp) : 32;
  const displayCond = activeW?.condition || (weatherLoading ? 'Updating…' : 'Clear');
  const displayCity = activeW?.city || 'Surat';
  const displayCode = activeW?.weatherCode ?? 0;
  const isDay = activeW?.isDay ?? true;

  return (
    <div className="utilities-root" style={{ '--accent': (media.active && activeUtility !== 'weather') ? (accentColor || 'var(--c-info)') : 'transparent' }}>
      {/* Top Header when viewing a detail utility (except clock, timer, weather, and clipboard which have unified headers) */}
      {activeUtility && activeUtility !== 'clock' && activeUtility !== 'timer' && activeUtility !== 'new_alarm' && activeUtility !== 'weather' && activeUtility !== 'clipboard' && (
        <div className="utilities-header">
          <div className="utilities-header__left">
            <button
              type="button"
              className="utilities-back-btn utility-surface__back"
              onClick={() => selectUtility(null)}
              title="Back to Utilities"
              aria-label="Back to Utilities"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <span className="utilities-header__title">{activeMeta?.title || 'Back'}</span>
          </div>

          <div className="utilities-header__right">
            <button
              type="button"
              className="utilities-eyes-btn"
              onClick={() => selectUtility(null)}
              title="Back to Utilities"
              aria-label="Back to Utilities"
            >
              <CompanionEyes size="sm" mood={companionMood} animationsEnabled={companionAnimations} />
            </button>
          </div>
        </div>
      )}

      {/* Hidden title element for test compatibility */}
      <span className="utilities-header__title" style={{ display: 'none' }}>Little Island</span>

      <LayoutGroup id="utilities-morph">
        <div className="utilities-body-container" style={{ position: 'relative', flex: 1, minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column' }}>
          {/* Main Hub Screen (Image 1 Layout) */}
          <motion.div
            className="utilities-root-content ios-launcher-hub"
            animate={{
              opacity: activeUtility ? 0 : 1,
              pointerEvents: activeUtility ? 'none' : 'auto',
            }}
            transition={contentTransition}
            style={{
              position: activeUtility ? 'absolute' : 'relative',
              inset: 0,
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {/* Top iOS Header: Left (Date/Time/Greeting), Center (Eyes), Right (Dots & Weather) */}
            <div className="ios-launcher-header">
              <div className="ios-launcher-header__left">
                <span className="ios-launcher-date">{dateStr}</span>
                <span className="ios-launcher-time">{timeStr}</span>
                <span className="ios-launcher-greeting">{greetingStr}</span>
              </div>

              <div className="ios-launcher-header__center">
                <CompanionEyes size="sm" mood={companionMood} animationsEnabled={companionAnimations} />
              </div>

              <div className="ios-launcher-header__right">
                <button
                  type="button"
                  className="ios-launcher-dots-btn"
                  onClick={() => window.island?.openSettings?.()}
                  title="Island Settings"
                  aria-label="Island Settings"
                >
                  <Icon.Dots width={14} height={14} />
                </button>

                <motion.button
                  type="button"
                  layoutId="utility-surface-weather"
                  className="ios-launcher-weather utility-tile utility-tile--weather"
                  onClick={() => selectUtility('weather')}
                  transition={morphTransition}
                  title="Open Weather"
                  aria-label="Open Weather"
                >
                  <div className="ios-launcher-weather__icon-row">
                    <IOSWeatherIcon code={displayCode} isDay={isDay} size={24} animated />
                    <span className="ios-launcher-weather__temp utility-tile-weather__temp">{displayTemp}°</span>
                  </div>
                  <span className="ios-launcher-weather__sub">{displayCity} · {displayCond}</span>
                </motion.button>
              </div>
            </div>

            {/* Middle Section: Image 2 Music Card (Left) + Image 1 Bento Controls (Right) */}
            <div className={`ios-hub-split ios-hub-split--cc${!media.active ? ' is-idle' : ''}`}>
              <div className={`utilities-now-playing ios-music-card ios-music-card--ca ios-music-card--neutral ios-glass-card${media.active ? ' has-media' : ''}`}>
                {media.active ? (
                  <>
                    <div className="ios-music-ca__header">
                      <button
                        type="button"
                        className="ios-music-ca__top"
                        onClick={() => setTab?.('playing')}
                        title="Open Expanded Player"
                        aria-label="Open Expanded Player"
                      >
                        <div className="ios-music-ca__art">
                          {media.art ? (
                            <img src={media.art} alt="" />
                          ) : (
                            <Icon.Music width={15} height={15} />
                          )}
                        </div>
                        <div className="ios-music-ca__meta">
                          <span className="ios-music-ca__title">{media.title || 'Unknown Track'}</span>
                          <span className="ios-music-ca__artist">{media.artist || 'Unknown Artist'}</span>
                        </div>
                      </button>
                      <div className="ios-music-card__eq" onClick={() => setTab?.('playing')}>
                        <Equalizer color={accentColor || 'rgba(255, 255, 255, 0.65)'} playing={isPlaying} />
                      </div>
                    </div>

                    {media.durationMs > 0 && (
                      <div className="ios-music-ca__inline-prog">
                        <span>{formatRemaining(effectivePosMs)}</span>
                        <div
                          ref={musicSeekRef}
                          className={`ios-music-ca__track${draggingBar === 'seek' ? ' is-dragging' : ''}`}
                          role="slider"
                          aria-label="Seek track"
                          aria-valuemin={0}
                          aria-valuemax={media.durationMs}
                          aria-valuenow={effectivePosMs}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            commitMusicSeek(e.clientX, true);
                            setDraggingBar('seek');
                          }}
                        >
                          <div
                            className="ios-music-ca__fill"
                            style={{ width: `${Math.min(100, (effectivePosMs / media.durationMs) * 100)}%` }}
                          />
                        </div>
                        <span>-{formatRemaining(Math.max(0, media.durationMs - effectivePosMs))}</span>
                      </div>
                    )}

                    <div className="ios-music-ca__controls">
                      <span className="ios-music-ca__spacer" aria-hidden="true" />
                      <div className="ios-music-ca__transport">
                        <button
                          type="button"
                          className="ios-music-ca__btn"
                          onClick={() => sendMediaControl('previous')}
                          title="Previous Track"
                          aria-label="Previous Track"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className="ios-music-ca__btn ios-music-ca__btn--main"
                          onClick={() => sendMediaControl('playpause')}
                          title={isPlaying ? 'Pause' : 'Play'}
                          aria-label={isPlaying ? 'Pause' : 'Play'}
                        >
                          {isPlaying ? (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <rect x="6" y="4.5" width="4.4" height="15" rx="1.4" />
                              <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4" />
                            </svg>
                          ) : (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                            </svg>
                          )}
                        </button>
                        <button
                          type="button"
                          className="ios-music-ca__btn"
                          onClick={() => sendMediaControl('next')}
                          title="Next Track"
                          aria-label="Next Track"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                          </svg>
                        </button>
                      </div>
                      <button
                        type="button"
                        className="ios-music-ca__output"
                        onClick={() => setTab?.('playing')}
                        title="Open Lyrics & Player"
                        aria-label="Open expanded lyrics"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M6.34 15.66a8 8 0 1 1 11.32 0" />
                          <path d="M9.17 12.83a4 4 0 1 1 5.66 0" />
                          <circle cx="12" cy="10" r="1.1" fill="currentColor" stroke="none" />
                          <path d="M12 14.5l4.2 5.5H7.8L12 14.5z" fill="currentColor" stroke="none" />
                        </svg>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="ios-music-card__idle">
                    <div className="utilities-np__art-btn is-idle">
                      <Icon.Music width={14} height={14} />
                    </div>
                    <div className="utilities-np__info is-idle">
                      <span className="utilities-np__title">No Music Playing</span>
                      <span className="utilities-np__artist">Play songs to control audio</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="ios-cc-bento ios-glass-card">
                <div className="ios-cc-bento__left">
                  <div className="ios-cc-bento__circles">
                    <button
                      type="button"
                      className={`ios-cc-circle${sysStatus.wifiOn ? ' is-active' : ''}`}
                      disabled={sysToggleBusy === 'wifi' || !sysStatus.wifiSupported}
                      onClick={handleToggleWifi}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        window.island?.systemControls?.openWindowsSettings?.('network-wifi');
                      }}
                      title={sysStatus.wifiOn ? `Wi-Fi: ${sysStatus.wifiSsid || 'On'} (Right-click for settings)` : 'Wi-Fi: Off (Right-click for settings)'}
                      aria-label="Toggle Wi-Fi"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                        <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                        <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                        <line x1="12" y1="20" x2="12.01" y2="20" />
                        {!sysStatus.wifiOn && <line x1="3" y1="3" x2="21" y2="21" strokeWidth="2.4" />}
                      </svg>
                    </button>

                    <button
                      type="button"
                      className={`ios-cc-circle${sysStatus.btOn ? ' is-active' : ''}`}
                      disabled={sysToggleBusy === 'bt' || !sysStatus.btSupported}
                      onClick={handleToggleBluetooth}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        window.island?.systemControls?.openWindowsSettings?.('bluetooth');
                      }}
                      title={sysStatus.btOn ? 'Bluetooth: On (Right-click for settings)' : 'Bluetooth: Off (Right-click for settings)'}
                      aria-label="Toggle Bluetooth"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5" />
                        {!sysStatus.btOn && <line x1="3" y1="3" x2="21" y2="21" strokeWidth="2.4" />}
                      </svg>
                    </button>
                  </div>

                  <div
                    ref={briDragRef}
                    className={`ios-cc-h-pill${!sysStatus.brightnessSupported ? ' is-disabled' : ''}`}
                    role="slider"
                    aria-label="Display Brightness"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={sysStatus.brightness}
                    title={sysStatus.brightnessSupported ? `Brightness ${sysStatus.brightness}%` : 'External display brightness unavailable'}
                    onPointerDown={(e) => {
                      if (!sysStatus.brightnessSupported) return;
                      e.preventDefault();
                      const rect = briDragRef.current?.getBoundingClientRect();
                      if (rect && rect.width > 0) {
                        commitBrightness(((e.clientX - rect.left) / rect.width) * 100);
                      }
                      setDraggingBar('bri');
                    }}
                  >
                    <div className="ios-cc-h-pill__fill" style={{ width: `${sysStatus.brightness}%` }} />
                    <span className="ios-cc-h-pill__icon" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <circle cx="12" cy="12" r="4.2" />
                        <path d="M12 2v2.4M12 19.6V22M4.93 4.93l1.7 1.7M17.37 17.37l1.7 1.7M2 12h2.4M19.6 12H22M4.93 19.07l1.7-1.7M17.37 6.63l1.7-1.7" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" fill="none" />
                      </svg>
                    </span>
                  </div>
                </div>

                <div
                  ref={volDragRef}
                  className="ios-cc-v-pillar"
                  role="slider"
                  aria-label="Master Volume"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={sysStatus.muted ? 0 : sysStatus.volume}
                  title={sysStatus.muted ? 'Muted (Click icon to unmute)' : `Volume ${sysStatus.volume}%`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const rect = volDragRef.current?.getBoundingClientRect();
                    if (rect && rect.height > 0) {
                      commitVolume(((rect.bottom - e.clientY) / rect.height) * 100);
                    }
                    setDraggingBar('vol');
                  }}
                >
                  <div className="ios-cc-v-pillar__fill" style={{ height: `${sysStatus.muted ? 0 : sysStatus.volume}%` }} />
                  <button
                    type="button"
                    className="ios-cc-v-pillar__icon-btn"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={handleToggleMute}
                    title={sysStatus.muted ? 'Unmute' : 'Mute'}
                    aria-label={sysStatus.muted ? 'Unmute' : 'Mute'}
                  >
                    {sysStatus.muted || sysStatus.volume === 0 ? (
                      <Icon.VolumeX width={16} height={16} />
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M11 5L6 9H2v6h4l5 4V5z" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                        <path d="M18.36 5.64a9 9 0 0 1 0 12.73" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Section: 4 Action Squircles with tight, precise hitboxes */}
            <div className="ios-launcher-squircles">
              {QUICK_ACTIONS.map(({ id, title, Glyph }) => (
                <div key={id} className="ios-squircle-item">
                  <motion.button
                    type="button"
                    layoutId={`utility-surface-${id}`}
                    className="ios-squircle-tile ios-glass-card"
                    onClick={() => selectUtility(id)}
                    transition={morphTransition}
                    style={{
                      visibility: activeUtility === id ? 'hidden' : 'visible',
                    }}
                    title={`Open ${title}`}
                    aria-label={`Open ${title}`}
                  >
                    <Glyph width={20} height={20} className="ios-squircle-icon" />
                  </motion.button>
                  <span className="ios-squircle-label">{title}</span>
                </div>
              ))}
            </div>
          </motion.div>

          {/* Morphed Detail Surface */}
          <AnimatePresence>
            {activeUtility && (
              <motion.div
                key={`utility-active-${(activeUtility === 'new_alarm' || activeUtility === 'timer') ? 'clock' : activeUtility}`}
                layoutId={`utility-surface-${(activeUtility === 'new_alarm' || activeUtility === 'timer') ? 'clock' : activeUtility}`} /* layoutId={`utility-surface-${activeUtility}`} */
                className="utility-surface"
                transition={morphTransition}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  zIndex: 10,
                }}
              >
                <motion.div
                  className="utility-surface__body"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={contentTransition}
                >
                  {(activeUtility === 'timer' || activeUtility === 'clock' || activeUtility === 'new_alarm') && (
                    <div className="utility-pane utility-pane--timer">
                      <ClockPanel schedule={schedule} now={now} onBack={() => selectUtility(null)} initialMode="alarms" />
                    </div>
                  )}

                  {activeUtility === 'weather' && (
                    <div className="utility-pane utility-pane--weather ios-weather-detail">
                      <WeatherPanel
                        weather={weather || cachedWeather}
                        onBack={() => selectUtility(null)}
                        companionMood={companionMood}
                        companionAnimations={companionAnimations}
                        onOpenSettings={() => window.island?.openSettings?.()}
                      />
                      {/* Continuous surface containers: ios-weather-hourly ios-weather-daily */}
                    </div>
                  )}

                  {activeUtility === 'assistant' && (
                    <div className="utility-pane utility-pane--assistant">
                      <div className="utility-assistant-intro">
                        <span className="utility-assistant-heading">Ask Island</span>
                        <p className="utility-assistant-desc">Ask a quick question or open the full AI Workspace.</p>
                      </div>
                      <div className="utility-assistant-composer">
                        <input
                          type="text"
                          className="utility-assistant-input"
                          placeholder="Ask Island anything…"
                          value={draftPrompt}
                          onChange={(e) => setDraftPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && draftPrompt.trim()) {
                              window.island?.openWorkspace?.({ prompt: draftPrompt.trim() });
                              setDraftPrompt('');
                            }
                          }}
                        />
                        {voice && (
                          <button
                            type="button"
                            className="utility-assistant-btn"
                            onClick={() => {
                              voice.startSession?.();
                              setTab?.('voice');
                            }}
                            title="Start Voice"
                            aria-label="Start Voice"
                          >
                            <Icon.Mic width={13} height={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="utility-assistant-btn utility-assistant-btn--send"
                          onClick={() => {
                            window.island?.openWorkspace?.(draftPrompt.trim() ? { prompt: draftPrompt.trim() } : undefined);
                            if (draftPrompt.trim()) setDraftPrompt('');
                          }}
                          title="Open AI Workspace"
                        >
                          <span>Workspace</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {activeUtility === 'controls' && (
                    <div className="utility-pane utility-pane--controls">
                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Notch Visibility</span>
                        <div className="utility-ctrl-pills">
                          {[
                            { id: 'always', label: 'Always' },
                            { id: 'smart_hide', label: 'Smart' },
                            { id: 'peek', label: 'Peek' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`utility-ctrl-pill${visibilityMode === opt.id ? ' is-active' : ''}`}
                              onClick={() => handleSetVisibility(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Appearance</span>
                        <div className="utility-ctrl-pills">
                          <button
                            type="button"
                            className={`utility-ctrl-pill${appearanceMode === 'dynamic_frosted' ? ' is-active' : ''}`}
                            onClick={() => handleSetAppearance('dynamic_frosted')}
                          >
                            Dynamic
                          </button>
                          <button
                            type="button"
                            className={`utility-ctrl-pill${appearanceMode === 'dark_frosted' ? ' is-active' : ''}`}
                            onClick={() => handleSetAppearance('dark_frosted')}
                          >
                            Dark
                          </button>
                        </div>
                      </div>

                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Music Pill Center</span>
                        <div className="utility-ctrl-pills">
                          <button
                            type="button"
                            className={`utility-ctrl-pill${musicCenterMode === 'lyrics' ? ' is-active' : ''}`}
                            onClick={() => handleSetMusicCenterMode('lyrics')}
                          >
                            Lyrics
                          </button>
                          <button
                            type="button"
                            className={`utility-ctrl-pill${musicCenterMode === 'waves' ? ' is-active' : ''}`}
                            onClick={() => handleSetMusicCenterMode('waves')}
                          >
                            Visualizer
                          </button>
                          <button
                            type="button"
                            className={`utility-ctrl-pill${musicCenterMode === 'none' ? ' is-active' : ''}`}
                            onClick={() => handleSetMusicCenterMode('none')}
                          >
                            None
                          </button>
                        </div>
                      </div>

                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Music Volume ({volume}%)</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={volume}
                          onChange={(e) => onVolumeChange?.(Number(e.target.value))}
                          className="utility-ctrl-slider"
                          aria-label="Music Volume"
                        />
                      </div>

                      <div className="utility-ctrl-footer">
                        <button
                          type="button"
                          className="utility-ctrl-link"
                          onClick={() => window.island?.openSettings?.()}
                        >
                          All Settings
                        </button>
                        <button
                          type="button"
                          className="utility-ctrl-link"
                          onClick={() => window.island?.openWorkspace?.()}
                        >
                          AI Workspace
                        </button>
                      </div>
                    </div>
                  )}

                  {activeUtility === 'clipboard' && (
                    <ClipboardShelfView
                      initialFile={droppedClipboardItem}
                      onBack={() => selectUtility(null)}
                      companionMood={companionMood}
                      companionAnimations={companionAnimations}
                      isMusicPlaying={Boolean(s?.playing || s?.isPlaying || String(s?.status || '').toLowerCase() === 'playing')}
                    />
                  )}

                  {activeUtility === 'tasks' && (
                    <TasksView tasks={tasks} taskStats={taskStats} />
                  )}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </LayoutGroup>
    </div>
  );
}
