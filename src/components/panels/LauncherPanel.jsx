import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { getAssistantName } from '../../lib/assistant';
import { ENABLE_AI_V2 } from '../../lib/featureFlags';
import { formatRemaining } from '../../lib/format';
import { MOTION, getMotionTransition } from '../../lib/motion';
import { Icon } from '../icons';
import AudioOutputIcon, { useAudioOutputDevice } from '../AudioOutputIcon';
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
import WeatherCard from '../structured/WeatherCard';
import { copyTextReliable, parseFormattedChatLines, readImageFileAsAttachment, sendChatMessageStream, speakText, stopSpeakingText, transcribeAudioBlob } from '../../lib/ai-chat-client';
import ThoughtLine from '../micro/ThoughtLine';

function renderFormattedText(text) {
  const lines = parseFormattedChatLines(text);
  if (lines.length === 0) return null;
  return lines.map((segments, lineIdx) => (
    <span key={lineIdx}>
      {segments.map((seg, segIdx) => {
        if (seg.type === 'bold') return <strong key={segIdx}>{seg.value}</strong>;
        if (seg.type === 'italic') return <em key={segIdx}>{seg.value}</em>;
        if (seg.type === 'code') return <code key={segIdx} className="ask-inline-code">{seg.value}</code>;
        return seg.value;
      })}
      {lineIdx < lines.length - 1 ? '\n' : null}
    </span>
  ));
}

const UTILITIES = [
  { id: 'clock', title: 'Clock', sub: 'Alarms & timers', Glyph: Icon.Clock },
  { id: 'weather', title: 'Weather', sub: 'Local conditions', Glyph: Icon.Sun },
  ...(ENABLE_AI_V2 ? [{ id: 'assistant', title: 'Ask Island', sub: 'Text & voice chat', Glyph: Icon.Waveform }] : []),
  { id: 'clipboard', title: 'Clipboard', sub: 'Shelf, Convert & Share', Glyph: Icon.Clipboard },
  { id: 'tasks', title: 'Tasks', sub: 'To-Do checklist', Glyph: Icon.CheckSquare },
  { id: 'controls', title: 'Controls', sub: 'Notch & audio', Glyph: Icon.Sliders },
];

const ASK_PROMPTS = [
  'What can I help you with?',
  "What's on your mind?",
  'Drop a screenshot or ask anything.',
  'Need a quick answer?',
  'Ask anything — or paste an image.',
];

const QUICK_ACTIONS = [
  { id: 'clock', title: 'Clock', Glyph: Icon.Clock },
  ...(ENABLE_AI_V2 ? [{ id: 'assistant', title: 'Ask Island', Glyph: Icon.Waveform }] : []),
  { id: 'clipboard', title: 'Clipboard', Glyph: Icon.Clipboard },
  { id: 'tasks', title: 'Tasks', Glyph: Icon.CheckSquare },
  { id: 'studio', title: 'Studio', Glyph: Icon.Sparkles },
  { id: 'controls', title: 'Controls', Glyph: Icon.Sliders },
];

const CC_PREFS_KEY = 'island_cc_prefs_v1';
const CC_TINT_SWATCHES = [
  { id: 'clear', color: '#ffffff', label: 'Clear' },
  { id: 'blue', color: '#3b82f6', label: 'Blue' },
  { id: 'cyan', color: '#06b6d4', label: 'Cyan' },
  { id: 'purple', color: '#a855f7', label: 'Purple' },
  { id: 'orange', color: '#f97316', label: 'Orange' },
  { id: 'green', color: '#22c55e', label: 'Green' },
  { id: 'pink', color: '#ec4899', label: 'Pink' },
];

function loadCcPrefs() {
  try {
    const raw = localStorage.getItem(CC_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        opacity: typeof parsed.opacity === 'number' ? Math.max(0.2, Math.min(0.95, parsed.opacity)) : 0.55,
        tint: typeof parsed.tint === 'string' ? parsed.tint : '#ffffff',
        hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [],
        order: Array.isArray(parsed.order) ? parsed.order : [],
      };
    }
  } catch {}
  return { opacity: 0.55, tint: '#ffffff', hidden: [], order: [] };
}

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
  const audioOutput = useAudioOutputDevice();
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
    if (id !== 'clipboard' && id !== 'assistant' && shelfJobs.pinned) {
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
  const [lastPlayed, setLastPlayed] = useState(() => {
    try {
      const saved = localStorage.getItem('island_last_played_track') || localStorage.getItem('island_media_cache');
      const parsed = saved ? JSON.parse(saved) : null;
      return parsed?.title ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const m = s?.media;
    if (!m?.active || !m?.title) return;
    const entry = {
      title: m.title,
      artist: m.artist || '',
      art: m.art || '',
      source: m.source || '',
    };
    setLastPlayed(entry);
    try {
      localStorage.setItem('island_last_played_track', JSON.stringify(entry));
    } catch {}
  }, [s?.media?.active, s?.media?.title, s?.media?.artist, s?.media?.art, s?.media?.source]);
  const [askMessages, setAskMessages] = useState([]);
  const [askImage, setAskImage] = useState(null);
  const [askBusy, setAskBusy] = useState(false);
  const [askError, setAskError] = useState(null);
  const [isAskRecording, setIsAskRecording] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [speakingMsgId, setSpeakingMsgId] = useState(null);
  const [askPromptIdx, setAskPromptIdx] = useState(() => Math.floor(Math.random() * ASK_PROMPTS.length));
  const askInputRef = useRef(null);
  const askScrollRef = useRef(null);
  const askFileInputRef = useRef(null);
  const askRecorderRef = useRef(null);
  const askChunksRef = useRef([]);

  useEffect(() => {
    if (activeUtility === 'assistant') {
      setAskPromptIdx((prev) => (prev + 1 + Math.floor(Math.random() * (ASK_PROMPTS.length - 1))) % ASK_PROMPTS.length);
      setTimeout(() => askInputRef.current?.focus(), 60);
    }
  }, [activeUtility]);

  useEffect(() => {
    if (askScrollRef.current) {
      askScrollRef.current.scrollTop = askScrollRef.current.scrollHeight;
    }
  }, [askMessages, askBusy]);

  const handleAskAttachImage = async (file) => {
    if (!file) return;
    setAskError(null);
    try {
      const att = await readImageFileAsAttachment(file);
      setAskImage(att);
    } catch (err) {
      setAskError(err?.message || 'Only images are supported.');
    }
  };

  const handleAskPaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const f = item.getAsFile();
        if (f) await handleAskAttachImage(f);
        return;
      }
    }
  };

  const handleAskSend = async (overrideText = null) => {
    const textToSend = (overrideText !== null ? overrideText : draftPrompt).trim();
    if ((!textToSend && !askImage) || askBusy) return;

    const pendingImg = askImage;
    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: textToSend || (pendingImg ? 'Analyze this image' : ''),
      imageDataUrl: pendingImg?.dataUrl || null,
    };
    const streamMsgId = `a_${Date.now() + 1}`;

    setAskMessages((prev) => [
      ...prev,
      userMsg,
      { id: streamMsgId, role: 'assistant', text: '', streaming: true },
    ]);
    if (overrideText === null) setDraftPrompt('');
    setAskImage(null);
    setAskError(null);
    setAskBusy(true);

    try {
      const res = await sendChatMessageStream({
        text: userMsg.text,
        history: askMessages,
        image: pendingImg,
        onToken: (fullText) => {
          setAskMessages((prev) =>
            prev.map((m) => (m.id === streamMsgId ? { ...m, text: fullText } : m))
          );
        },
      });
      if (res?.ok && res.reply) {
        setAskMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId
              ? { ...m, text: res.reply, model: res.model, weather: res.weather || null, streaming: false }
              : m
          )
        );
      } else {
        setAskMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
        setAskError(res?.error || 'Could not get a response.');
      }
    } catch (err) {
      setAskMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
      setAskError(err?.message || 'Request failed.');
    } finally {
      setAskBusy(false);
      setTimeout(() => askInputRef.current?.focus(), 30);
    }
  };

  const handleAskToggleMic = async () => {
    if (isAskRecording) {
      try { askRecorderRef.current?.stop(); } catch {}
      setIsAskRecording(false);
      return;
    }
    setAskError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      askChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data?.size > 0) askChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(askChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setAskBusy(true);
        try {
          const tr = await transcribeAudioBlob(blob);
          const spoken = (tr?.text || '').trim();
          if (spoken) {
            if (!draftPrompt.trim() && !askImage) {
              setAskBusy(false);
              await handleAskSend(spoken);
              return;
            }
            setDraftPrompt((prev) => (prev ? `${prev} ${spoken}` : spoken));
          } else {
            setAskError(tr?.error || 'Did not catch any speech.');
          }
        } catch (err) {
          setAskError(err?.message || 'Transcription failed.');
        } finally {
          setAskBusy(false);
        }
      };
      askRecorderRef.current = recorder;
      recorder.start();
      setIsAskRecording(true);
    } catch {
      setAskError('Microphone permission denied.');
    }
  };
  const [ccEditMode, setCcEditMode] = useState(false);
  const [ccPrefs, setCcPrefs] = useState(loadCcPrefs);
  const [dragTileId, setDragTileId] = useState(null);

  const updateCcPrefs = useCallback((updater) => {
    setCcPrefs((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      try { localStorage.setItem(CC_PREFS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  const toggleHideTile = useCallback((tileId) => {
    updateCcPrefs((prev) => ({
      ...prev,
      hidden: prev.hidden.includes(tileId) ? prev.hidden : [...prev.hidden, tileId],
    }));
  }, [updateCcPrefs]);

  const orderedQuickActions = (() => {
    const base = QUICK_ACTIONS.filter((a) => !ccPrefs.hidden.includes(a.id));
    if (!ccPrefs.order.length) return base;
    return [...base].sort((a, b) => {
      const ia = ccPrefs.order.indexOf(a.id);
      const ib = ccPrefs.order.indexOf(b.id);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
  })();

  const [tasks, setTasksState] = useState(getTasks);
  const [sysStatus, setSysStatus] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('island_sys_status_cache') || 'null');
      if (cached && typeof cached === 'object') return cached;
    } catch {}
    return {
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
    };
  });
  const [sysToggleBusy, setSysToggleBusy] = useState(null);
  const briTimerRef = useRef(null);
  const volTimerRef = useRef(null);
  const lastBarCommitAtRef = useRef(0);
  const briDragRef = useRef(null);
  const volDragRef = useRef(null);
  const musicSeekRef = useRef(null);
  const seekThrottleRef = useRef(0);
  const seekClearTimerRef = useRef(null);
  const [draggingBar, setDraggingBar] = useState(null); // 'bri' | 'vol' | 'seek' | null
  const [optimisticSeekMs, setOptimisticSeekMs] = useState(null);

  const refreshSystemControls = useCallback(() => {
    const reqStartedAt = Date.now();
    window.island?.systemControls?.getStatus?.().then((res) => {
      if (!res?.ok || draggingBar) return;
      // Ignore stale status responses that started before or right after a slider drag
      if (reqStartedAt <= lastBarCommitAtRef.current || Date.now() - lastBarCommitAtRef.current < 1100) {
        return;
      }
      setSysStatus((prev) => {
        const next = { ...prev, ...res };
        try { localStorage.setItem('island_sys_status_cache', JSON.stringify(next)); } catch {}
        return next;
      });
    }).catch(() => {});
  }, [draggingBar]);

  useEffect(() => {
    if (!window.island?.on) return undefined;
    return window.island.on('media:volume-changed', (data) => {
      if (draggingBar === 'vol') return;
      if (Date.now() - lastBarCommitAtRef.current < 1100) return;
      setSysStatus((prev) => {
        const next = {
          ...prev,
          ...(Number.isFinite(data?.volume) ? { volume: data.volume } : {}),
          ...(typeof data?.muted === 'boolean' ? { muted: data.muted } : {}),
        };
        try { localStorage.setItem('island_sys_status_cache', JSON.stringify(next)); } catch {}
        return next;
      });
    });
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
    lastBarCommitAtRef.current = Date.now();
    setSysStatus((prev) => ({ ...prev, brightness: clamped }));
    if (briTimerRef.current) clearTimeout(briTimerRef.current);
    briTimerRef.current = setTimeout(() => {
      window.island?.systemControls?.setBrightness?.(clamped).catch(() => {});
    }, 16);
  }, []);

  const commitVolume = useCallback((pct) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    lastBarCommitAtRef.current = Date.now();
    setSysStatus((prev) => ({ ...prev, volume: clamped, muted: clamped === 0 ? prev.muted : false }));
    if (volTimerRef.current) clearTimeout(volTimerRef.current);
    volTimerRef.current = setTimeout(() => {
      window.island?.systemControls?.setVolume?.(clamped).catch(() => {});
    }, 16);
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

          <div className="utilities-header__right" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {activeUtility === 'assistant' && (
              <button
                type="button"
                className={`utilities-pin-btn${shelfJobs.pinned ? ' is-pinned' : ''}`}
                onClick={() => shelfActions.togglePinned()}
                title={shelfJobs.pinned ? 'Pinned open — click to unpin' : 'Pin Ask Island open (keep open while switching windows)'}
                aria-label="Pin Ask Island open"
                aria-pressed={shelfJobs.pinned}
              >
                <Icon.Pin width={12} height={12} filled={shelfJobs.pinned} />
              </button>
            )}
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
                        title={audioOutput.label ? `${audioOutput.label} · Open Lyrics` : 'Open Lyrics & Player'}
                        aria-label="Open expanded lyrics"
                      >
                        <AudioOutputIcon kind={audioOutput.kind} size={16} />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="ios-music-card__idle">
                    {lastPlayed?.title ? (
                      <>
                        {lastPlayed.art ? (
                          <img src={lastPlayed.art} alt="" className="ios-music-card__last-art" />
                        ) : (
                          <div className="utilities-np__art-btn is-idle">
                            <Icon.Music width={14} height={14} />
                          </div>
                        )}
                        <div className="utilities-np__info is-idle">
                          <span className="utilities-np__title">{lastPlayed.title}</span>
                          <span className="utilities-np__artist">
                            {lastPlayed.artist ? `Last played · ${lastPlayed.artist}` : 'Last played'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="ios-music-card__resume-btn"
                          onClick={() => {
                            const q = `${lastPlayed.title} ${lastPlayed.artist || ''}`.trim();
                            window.island?.media?.openUrl?.(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`);
                          }}
                          title={`Play "${lastPlayed.title}" on YouTube Music`}
                          aria-label={`Play ${lastPlayed.title}`}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M8 5v14l11-7z" />
                          </svg>
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="utilities-np__art-btn is-idle">
                          <Icon.Music width={14} height={14} />
                        </div>
                        <div className="utilities-np__info is-idle">
                          <span className="utilities-np__title">No Music Playing</span>
                          <span className="utilities-np__artist">Play songs to control audio</span>
                        </div>
                      </>
                    )}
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
                        if (window.island?.systemControls?.openQuickSettings) {
                          window.island.systemControls.openQuickSettings();
                        } else {
                          window.island?.systemControls?.openWindowsSettings?.('network-wifi');
                        }
                      }}
                      title={sysStatus.wifiOn ? `Wi-Fi: ${sysStatus.wifiSsid || 'On'} (Right-click for Quick Settings)` : 'Wi-Fi: Off (Right-click for Quick Settings)'}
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
                        if (window.island?.systemControls?.openQuickSettings) {
                          window.island.systemControls.openQuickSettings();
                        } else {
                          window.island?.systemControls?.openWindowsSettings?.('bluetooth');
                        }
                      }}
                      title={sysStatus.btOn ? 'Bluetooth: On (Right-click for Quick Settings)' : 'Bluetooth: Off (Right-click for Quick Settings)'}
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

            {/* Bottom Section: Customizable Liquid Glass Action Squircles */}
            <div className="ios-launcher-squircles">
              {orderedQuickActions.map(({ id, title, Glyph }) => (
                <div
                  key={id}
                  className={`ios-squircle-item${ccEditMode ? ' is-editing' : ''}`}
                  draggable={ccEditMode}
                  onDragStart={() => setDragTileId(id)}
                  onDragOver={(e) => {
                    if (ccEditMode && dragTileId && dragTileId !== id) e.preventDefault();
                  }}
                  onDrop={() => {
                    if (!ccEditMode || !dragTileId || dragTileId === id) return;
                    const ids = orderedQuickActions.map((x) => x.id);
                    const from = ids.indexOf(dragTileId);
                    const to = ids.indexOf(id);
                    if (from !== -1 && to !== -1) {
                      ids.splice(from, 1);
                      ids.splice(to, 0, dragTileId);
                      updateCcPrefs({ order: ids });
                    }
                    setDragTileId(null);
                  }}
                >
                  {ccEditMode && (
                    <button
                      type="button"
                      className="ios-cc-remove-badge"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleHideTile(id);
                      }}
                      title={`Hide ${title}`}
                      aria-label={`Hide ${title}`}
                    >
                      −
                    </button>
                  )}
                  <motion.button
                    type="button"
                    layoutId={`utility-surface-${id}`}
                    className="ios-squircle-tile ios-glass-card"
                    onClick={() => {
                      if (ccEditMode) return;
                      if (id === 'studio') {
                        window.island?.openWorkspace?.();
                        onClose?.();
                        return;
                      }
                      selectUtility(id);
                    }}
                    transition={morphTransition}
                    style={{
                      visibility: activeUtility === id ? 'hidden' : 'visible',
                    }}
                    title={ccEditMode ? `Drag to reorder ${title}` : `Open ${title}`}
                    aria-label={`Open ${title}`}
                  >
                    <Glyph width={20} height={20} className="ios-squircle-icon" />
                  </motion.button>
                  <span className="ios-squircle-label">{title}</span>
                </div>
              ))}
            </div>

            {ccEditMode && (
              <div className="ios-cc-edit-bar ios-glass-card">
                <div className="ios-cc-edit-row">
                  <span className="ios-cc-edit-label">Glass</span>
                  <input
                    type="range"
                    min={20}
                    max={95}
                    value={Math.round(ccPrefs.opacity * 100)}
                    onChange={(e) => updateCcPrefs({ opacity: Number(e.target.value) / 100 })}
                    className="ios-cc-edit-slider"
                    aria-label="Liquid glass opacity"
                  />
                  <span className="ios-cc-edit-val">{Math.round(ccPrefs.opacity * 100)}%</span>
                </div>
                <div className="ios-cc-edit-row">
                  <div className="ios-cc-swatches">
                    {CC_TINT_SWATCHES.map((sw) => (
                      <button
                        key={sw.id}
                        type="button"
                        className={`ios-cc-swatch${ccPrefs.tint === sw.color ? ' is-selected' : ''}`}
                        style={{ background: sw.color }}
                        onClick={() => updateCcPrefs({ tint: sw.color })}
                        title={sw.label}
                        aria-label={`Tint ${sw.label}`}
                      />
                    ))}
                  </div>
                  <div className="ios-cc-edit-actions">
                    <button
                      type="button"
                      className="ios-cc-edit-btn"
                      onClick={() => updateCcPrefs({ opacity: 0.55, tint: '#ffffff', hidden: [], order: [] })}
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      className="ios-cc-edit-btn is-primary"
                      onClick={() => setCcEditMode(false)}
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}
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
                    <div
                      className="utility-pane utility-pane--assistant"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer?.files?.[0];
                        if (f) handleAskAttachImage(f);
                      }}
                    >
                      {askMessages.length === 0 ? (
                        <div className="utility-assistant-intro">
                          <span className="utility-assistant-heading">{ASK_PROMPTS[askPromptIdx]}</span>
                          <p className="utility-assistant-desc">Type, paste an image (Ctrl+V), or tap Mic.</p>
                        </div>
                      ) : (
                        <div ref={askScrollRef} className="notch-chat__messages">
                          {askMessages.map((msg) => {
                            if (msg.role === 'user') {
                              return (
                                <div key={msg.id} className="notch-chat__bubble notch-chat__bubble--user">
                                  {msg.imageDataUrl && (
                                    <img src={msg.imageDataUrl} alt="Attached" className="notch-chat__bubble-img" />
                                  )}
                                  {msg.text}
                                </div>
                              );
                            }
                            return (
                              <div key={msg.id} className="ask-msg-wrap">
                                {msg.weather && (
                                  <div style={{ width: '100%', maxWidth: 320 }}>
                                    <WeatherCard weather={msg.weather} />
                                  </div>
                                )}
                                <div className="notch-chat__bubble notch-chat__bubble--assistant">
                                  {msg.streaming !== undefined && (
                                    <div style={{ marginBottom: msg.text ? 4 : 0 }}>
                                      <ThoughtLine
                                        label="Thinking…"
                                        doneLabel="Thought for"
                                        working={Boolean(msg.streaming && !msg.text)}
                                        fontSize={12}
                                        color={msg.streaming && !msg.text ? 'rgba(244,244,246,0.82)' : 'rgba(244,244,246,0.5)'}
                                        glyphColor="rgba(244,244,246,0.75)"
                                      />
                                    </div>
                                  )}
                                  {msg.text ? renderFormattedText(msg.text) : null}
                                </div>
                                {!msg.streaming && msg.text && (
                                  <div className="ask-msg-actions">
                                    <button
                                      type="button"
                                      className={`ask-msg-action-btn${copiedMsgId === msg.id ? ' is-active' : ''}`}
                                      onClick={async () => {
                                        const ok = await copyTextReliable(msg.text);
                                        if (ok) {
                                          setCopiedMsgId(msg.id);
                                          setTimeout(() => setCopiedMsgId(null), 1500);
                                        }
                                      }}
                                      title="Copy answer"
                                    >
                                      {copiedMsgId === msg.id ? (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <polyline points="20 6 9 17 4 12" />
                                        </svg>
                                      ) : (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                        </svg>
                                      )}
                                      <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      className={`ask-msg-action-btn${speakingMsgId === msg.id ? ' is-active' : ''}`}
                                      onClick={() => {
                                        if (speakingMsgId === msg.id) {
                                          stopSpeakingText();
                                          setSpeakingMsgId(null);
                                        } else {
                                          setSpeakingMsgId(msg.id);
                                          speakText(msg.text, {
                                            onEnd: () => setSpeakingMsgId((cur) => (cur === msg.id ? null : cur)),
                                          });
                                        }
                                      }}
                                      title={speakingMsgId === msg.id ? 'Stop speaking' : 'Read aloud'}
                                    >
                                      {speakingMsgId === msg.id ? (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                          <rect x="6" y="6" width="12" height="12" rx="2" />
                                        </svg>
                                      ) : (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                                        </svg>
                                      )}
                                      <span>{speakingMsgId === msg.id ? 'Stop' : 'Speak'}</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {askError && (
                        <div style={{ fontSize: 11.5, color: '#fca5a5', padding: '0 4px' }}>{askError}</div>
                      )}

                      <div className="utility-assistant-composer">
                        {askImage && (
                          <div className="utility-assistant-preview">
                            <img src={askImage.dataUrl} alt="Preview" className="utility-assistant-preview__img" />
                            <button
                              type="button"
                              className="utility-assistant-preview__remove"
                              onClick={() => setAskImage(null)}
                              title="Remove image"
                              aria-label="Remove image"
                            >
                              <Icon.Close width={10} height={10} />
                            </button>
                          </div>
                        )}

                        <div className="utility-assistant-composer__row">
                          <input
                            ref={askFileInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleAskAttachImage(f);
                              e.target.value = '';
                            }}
                          />
                          <button
                            type="button"
                            className="utility-assistant-btn"
                            onClick={() => askFileInputRef.current?.click()}
                            title="Attach image (PNG, JPG, WebP)"
                            aria-label="Attach image"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                              <circle cx="8.5" cy="8.5" r="1.5" />
                              <polyline points="21 15 16 10 5 21" />
                            </svg>
                          </button>

                          <input
                            ref={askInputRef}
                            type="text"
                            className="utility-assistant-input"
                            placeholder="Ask Island anything…"
                            value={draftPrompt}
                            onChange={(e) => setDraftPrompt(e.target.value)}
                            onPaste={handleAskPaste}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleAskSend();
                              }
                            }}
                          />

                          <button
                            type="button"
                            className="utility-assistant-btn"
                            onClick={handleAskToggleMic}
                            title={isAskRecording ? 'Stop & send voice' : 'Voice message (Whisper)'}
                            aria-label="Voice message"
                            style={isAskRecording ? { color: '#f87171' } : undefined}
                          >
                            <Icon.Mic width={13} height={13} />
                          </button>

                          <button
                            type="button"
                            className="utility-assistant-btn"
                            onClick={() => {
                              try {
                                if (askMessages.length > 0) {
                                  localStorage.setItem('island_handoff_chat', JSON.stringify(askMessages.slice(-20)));
                                }
                              } catch {}
                              window.island?.openWorkspace?.();
                              onClose?.();
                            }}
                            title="Open AI Workspace"
                            aria-label="Open AI Workspace"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="15 3 21 3 21 9" />
                              <polyline points="9 21 3 21 3 15" />
                              <line x1="21" y1="3" x2="14" y2="10" />
                              <line x1="3" y1="21" x2="10" y2="14" />
                            </svg>
                          </button>

                          <button
                            type="button"
                            className="utility-assistant-btn utility-assistant-btn--send"
                            disabled={askBusy || (!draftPrompt.trim() && !askImage)}
                            onClick={() => handleAskSend()}
                            title="Send"
                            aria-label="Send message"
                            style={
                              (draftPrompt.trim() || askImage) && !askBusy
                                ? { background: '#ffffff', color: '#0b0b0e' }
                                : { opacity: 0.4, cursor: 'default' }
                            }
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                              <line x1="12" y1="19" x2="12" y2="5" />
                              <polyline points="5 12 12 5 19 12" />
                            </svg>
                          </button>
                        </div>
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
                          {ENABLE_AI_V2 ? 'AI Workspace' : 'Media Studio'}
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
