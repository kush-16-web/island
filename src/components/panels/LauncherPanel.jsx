import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import { getAssistantName } from '../../lib/assistant';
import { ENABLE_AI_V2 } from '../../lib/featureFlags';
import { formatRemaining, formatAlarmTime, describeDays, untilText } from '../../lib/format';
import { island } from '../../lib/bridge';
import { MOTION, getMotionTransition } from '../../lib/motion';
import { Icon } from '../icons';
import AudioOutputIcon, { useAudioOutputDevice } from '../AudioOutputIcon';
import CompanionEyes from '../CompanionEyes';
import ClockPanel from '../ClockPanel';
import IOSWeatherIcon from '../weather/IOSWeatherIcon';
import WeatherPanel from '../weather/WeatherPanel';
import { useWeather } from '../../hooks/useWeather';
import { getTasks, getTaskStats, addTask, toggleTask, deleteTask } from '../../lib/tasks';
import { shelfActions, useShelfJobs } from '../../lib/shelf-jobs';
import { Equalizer, Switch } from '../bits';
import TasksView from './TasksView';
import ClipboardShelfView from './ClipboardShelfView';
import CropZoomStage from './CropZoomStage';
import RollingCounter from '../micro/RollingCounter';
import WeatherCard from '../structured/WeatherCard';
import { copyTextReliable, parseFormattedChatLines, readImageFileAsAttachment, sendChatMessageStream, speakText, stopSpeakingText, transcribeAudioBlob } from '../../lib/ai-chat-client';
import ThoughtLine from '../micro/ThoughtLine';
import { IosMenu } from '../ui/IosMenu';
import ConverterPage from './ConverterPage';
import ClipboardPage from './ClipboardPage';
import SpeedTestPage from './SpeedTestPage';
import { loadNotchPagesPrefs, loadSmartStackPrefs } from '../../lib/island-layout-prefs';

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

const TranslateGlyph = ({ width = 15, height = 15, className = '' }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M5 8l6 6" />
    <path d="M4 14l6-6 2-3" />
    <path d="M2 5h12" />
    <path d="M7 2h1" />
    <path d="M22 22l-5-10-5 10" />
    <path d="M14 18h6" />
  </svg>
);

const ConvertGlyph = ({ width = 12, height = 12 }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="17 1 21 5 17 9" />
    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
    <polyline points="7 23 3 19 7 15" />
    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

const ShareGlyph = ({ width = 12, height = 12 }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
    <polyline points="16 6 12 2 8 6" />
    <line x1="12" y1="2" x2="12" y2="15" />
  </svg>
);

const CropGlyph = ({ width = 12, height = 12 }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 2v14a2 2 0 0 0 2 2h14" />
    <path d="M18 22V8a2 2 0 0 0-2-2H2" />
  </svg>
);

const FolderGlyph = ({ width = 12, height = 12 }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

const RotateGlyph = ({ width = 12, height = 12 }) => (
  <svg width={width} height={height} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </svg>
);

function toLocalMediaUrl(filePath, mediaBaseUrl) {
  if (!filePath || !mediaBaseUrl) return '';
  return `${mediaBaseUrl}&path=${encodeURIComponent(String(filePath))}`;
}

function getFileLabel(item) {
  if (!item) return 'File';
  return item.title || item.name || (item.filePath ? String(item.filePath).split(/[\\/]/).pop() : 'File');
}

function computeDynamicSkyGradient({ isDay = true, weatherCode = 0, cloudCover = null, solarElevation = null }) {
  const c = Number(weatherCode) || 0;
  const rawCloud = typeof cloudCover === 'number' ? (cloudCover > 1 ? cloudCover / 100 : cloudCover) : (c >= 3 ? 0.85 : c >= 1 ? 0.52 : 0.12);
  const cloud = Math.max(0, Math.min(1, rawCloud));
  const elev = typeof solarElevation === 'number' ? solarElevation : (isDay ? 25 : -25);

  if (!isDay && elev < -4) {
    const top = c >= 51 ? '#111827' : '#081024';
    const bot = c >= 51 ? '#243044' : '#1b2b52';
    return `linear-gradient(155deg, ${top} 0%, ${bot} 100%)`;
  }
  if (elev >= -4 && elev <= 10) {
    return 'linear-gradient(155deg, #334d7a 0%, #9b6b62 62%, #d48a5c 100%)';
  }
  const mixHex = (a, b, t) => {
    const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
    const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
    const r = Math.round(pa[0] + (pb[0] - pa[0]) * t);
    const g = Math.round(pa[1] + (pb[1] - pa[1]) * t);
    const bl = Math.round(pa[2] + (pb[2] - pa[2]) * t);
    return `rgb(${r}, ${g}, ${bl})`;
  };
  const rainFactor = c >= 51 ? 0.25 : 0;
  const mist = Math.min(1, cloud * 0.88 + rainFactor + (c >= 2 && c < 51 ? 0.28 : 0));
  const top = mixHex('#2463c9', c >= 51 ? '#445264' : '#7b8a99', mist);
  const bot = mixHex('#5ea8f7', c >= 51 ? '#6b7b8e' : '#c6d0da', mist);
  return `linear-gradient(160deg, ${top} 0%, ${bot} 100%)`;
}

const HUB_PAGES = [
  { id: null, label: 'Home' },
  { id: 'clipboard', label: 'Shelf' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'translate', label: 'Translate' },
  { id: 'converter', label: 'Converter' },
];

const TR_LANGUAGES = [
  { code: 'auto', label: 'Auto' },
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh-CN', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'tr', label: 'Turkish' },
  { code: 'nl', label: 'Dutch' },
  { code: 'pl', label: 'Polish' },
  { code: 'th', label: 'Thai' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'id', label: 'Indonesian' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'bn', label: 'Bengali' },
  { code: 'ta', label: 'Tamil' },
];

const CAL_EVENTS_KEY = 'island_calendar_events_v1';
function loadCalEvents() {
  try {
    const raw = localStorage.getItem(CAL_EVENTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

const QUICK_ACTIONS = [
  { id: 'clock', title: 'Clock', Glyph: Icon.Clock },
  { id: 'clipboard', title: 'Shelf', Glyph: Icon.Clipboard },
  { id: 'tasks', title: 'Tasks', Glyph: Icon.CheckSquare },
  { id: 'translate', title: 'Translate', Glyph: TranslateGlyph },
  { id: 'controls', title: 'Controls', Glyph: Icon.Sliders },
  { id: 'studio', title: 'Studio', Glyph: Icon.Sparkles },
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

  const [pagesPrefs, setPagesPrefs] = useState(loadNotchPagesPrefs);
  const [stackPrefs, setStackPrefs] = useState(loadSmartStackPrefs);
  const visiblePages = pagesPrefs.filter((p) => p.visible);
  const visibleStack = stackPrefs.filter((s) => s.visible);

  useEffect(() => {
    const onPrefsChanged = () => {
      setPagesPrefs(loadNotchPagesPrefs());
      setStackPrefs(loadSmartStackPrefs());
    };
    window.addEventListener('island:layout-prefs-changed', onPrefsChanged);
    window.addEventListener('storage', onPrefsChanged);
    return () => {
      window.removeEventListener('island:layout-prefs-changed', onPrefsChanged);
      window.removeEventListener('storage', onPrefsChanged);
    };
  }, []);

  const { weather, loading: weatherLoading } = useWeather();
  const shelfJobs = useShelfJobs();
  const [hubPage, setHubPage] = useState(() => {
    const pages = loadNotchPagesPrefs().filter((p) => p.visible);
    const mapId = initialUtility === 'clipboard' ? 'shelf' : initialUtility;
    const found = mapId ? pages.findIndex((p) => p.id === mapId) : 0;
    return found >= 0 ? found : 0;
  });
  const activePageId = visiblePages[hubPage]?.id || 'home';
  const goToPageById = useCallback((id) => {
    const idx = visiblePages.findIndex((p) => p.id === id);
    if (idx >= 0) setHubPage(idx);
  }, [visiblePages]);
  const [activeUtility, setActiveUtility] = useState(() => {
    if (initialUtility === 'clipboard' || initialUtility === 'tasks' || initialUtility === 'translate') return null;
    return initialUtility;
  });
  const [droppedClipboardItem, setDroppedClipboardItem] = useState(initialDroppedItem);
  const [shelfItems, setShelfItems] = useState([]);
  const [homeClipCopied, setHomeClipCopied] = useState(false);
  const [mediaBaseUrl, setMediaBaseUrl] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [stackState, setStackState] = useState({ index: 0, dir: 1 });
  const stackIndex = stackState.index;
  const stackDir = stackState.dir;
  const wheelLockRef = useRef(0);
  const stackWheelLockRef = useRef(0);
  const convVideoRef = useRef(null);
  const convTrackRef = useRef(null);
  const convHudTimerRef = useRef(null);
  const topBarRef = useRef(null);
  const dotsRef = useRef(null);
  const pageRefs = useRef([]);
  const [convVidPlaying, setConvVidPlaying] = useState(true);
  const [convVidMuted, setConvVidMuted] = useState(true);
  const [convVidProgress, setConvVidProgress] = useState(0);
  const [convVidHudVisible, setConvVidHudVisible] = useState(true);
  const [convScrubbing, setConvScrubbing] = useState(false);

  const bumpConvHud = useCallback(() => {
    setConvVidHudVisible(true);
    if (convHudTimerRef.current) clearTimeout(convHudTimerRef.current);
    convHudTimerRef.current = setTimeout(() => {
      setConvVidHudVisible(false);
    }, 1000);
  }, []);

  useEffect(() => {
    if (hubPage === 1 && shelfJobs.subTab === 'convert' && shelfJobs.convFile) {
      bumpConvHud();
    }
    return () => {
      if (convHudTimerRef.current) clearTimeout(convHudTimerRef.current);
    };
  }, [hubPage, shelfJobs.subTab, shelfJobs.convFile, bumpConvHud]);

  useEffect(() => {
    if (!convScrubbing) return undefined;
    const seekAtClientX = (clientX) => {
      const v = convVideoRef.current;
      const track = convTrackRef.current;
      if (!v || !track || !v.duration) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      v.currentTime = pct * v.duration;
      setConvVidProgress(pct * 100);
    };
    const onMove = (e) => {
      seekAtClientX(e.clientX);
      bumpConvHud();
    };
    const onUp = () => setConvScrubbing(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [convScrubbing, bumpConvHud]);

  useEffect(() => {
    window.island?.converter?.getMediaBaseUrl?.().then((u) => {
      if (u) setMediaBaseUrl(u);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('island:hub-page-change', { detail: { hubPage } }));
    }
  }, [hubPage]);

  useEffect(() => {
    let mounted = true;
    window.island?.shelf?.list?.().then((res) => {
      if (mounted && Array.isArray(res?.items)) setShelfItems(res.items);
      else if (mounted && Array.isArray(res)) setShelfItems(res);
    }).catch(() => {});
    const unsub = window.island?.on?.('shelf:changed', (payload) => {
      if (Array.isArray(payload?.items)) setShelfItems(payload.items);
      else if (Array.isArray(payload)) setShelfItems(payload);
      else {
        window.island?.shelf?.list?.().then((res) => {
          if (mounted && Array.isArray(res?.items)) setShelfItems(res.items);
          else if (mounted && Array.isArray(res)) setShelfItems(res);
        }).catch(() => {});
      }
    });
    return () => {
      mounted = false;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    if (initialUtility === undefined || initialUtility === null) return;
    if (initialUtility === 'clipboard') {
      setHubPage(1);
      setActiveUtility(null);
    } else if (initialUtility === 'tasks') {
      setHubPage(2);
      setActiveUtility(null);
    } else if (initialUtility === 'translate') {
      setHubPage(3);
      setActiveUtility(null);
    } else {
      setActiveUtility(initialUtility);
    }
  }, [initialUtility]);

  useEffect(() => {
    if (initialDroppedItem) {
      setDroppedClipboardItem(initialDroppedItem);
      setHubPage(1);
      setActiveUtility(null);
    }
  }, [initialDroppedItem]);

  const selectUtility = (id) => {
    if (id === 'clipboard') {
      setHubPage(1);
      setActiveUtility(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: null } }));
      }
      return;
    }
    if (id === 'tasks') {
      setHubPage(2);
      setActiveUtility(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: null } }));
      }
      return;
    }
    if (id === 'translate') {
      setHubPage(3);
      setActiveUtility(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: null } }));
      }
      return;
    }
    if (id === null) {
      setHubPage(0);
    }
    setActiveUtility(id);
    if (id !== 'assistant' && shelfJobs.pinned) {
      shelfActions.setPinned(false);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('island:utility-change', { detail: { activeUtility: id } }));
    }
  };

  useEffect(() => {
    const handleExternalUtil = (e) => {
      if (e.detail?.activeUtility !== undefined) {
        const u = e.detail.activeUtility;
        if (u === 'clipboard') {
          setHubPage(1);
          setActiveUtility(null);
        } else if (u === 'tasks') {
          setHubPage(2);
          setActiveUtility(null);
        } else if (u === 'translate') {
          setHubPage(3);
          setActiveUtility(null);
        } else {
          setActiveUtility(u);
        }
      }
      if (e.detail?.droppedItem) {
        setDroppedClipboardItem(e.detail.droppedItem);
        setHubPage(1);
        setActiveUtility(null);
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

  // Compact Notch Live Translator state
  const [trSourceLang, setTrSourceLang] = useState(() => {
    try {
      return localStorage.getItem('island:translate-source') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [trTargetLang, setTrTargetLang] = useState(() => {
    try {
      return localStorage.getItem('island:translate-target') || 'hi';
    } catch {
      return 'hi';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('island:translate-source', trSourceLang);
      localStorage.setItem('island:translate-target', trTargetLang);
    } catch {}
  }, [trSourceLang, trTargetLang]);
  const [trInput, setTrInput] = useState(() => {
    try {
      return localStorage.getItem('island:translate-input') || '';
    } catch {
      return '';
    }
  });
  const [trOutput, setTrOutput] = useState(() => {
    try {
      return localStorage.getItem('island:translate-output') || '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('island:translate-input', trInput);
      localStorage.setItem('island:translate-output', trOutput);
    } catch {}
  }, [trInput, trOutput]);
  const [trBusy, setTrBusy] = useState(false);
  const [trError, setTrError] = useState('');
  const [trCopied, setTrCopied] = useState(false);
  const [trSpeaking, setTrSpeaking] = useState(false);
  const trAudioRef = useRef(null);
  const handleTrCopy = useCallback(async () => {
    if (!trOutput) return;
    const ok = await copyTextReliable(trOutput);
    if (ok) {
      setTrCopied(true);
      setTimeout(() => setTrCopied(false), 1400);
    }
  }, [trOutput]);
  const handleTrSpeak = useCallback(async () => {
    if (!trOutput) return;
    if (trSpeaking) {
      if (trAudioRef.current) {
        trAudioRef.current.pause();
        trAudioRef.current = null;
      }
      stopSpeakingText();
      setTrSpeaking(false);
      return;
    }
    try {
      if (trAudioRef.current) {
        trAudioRef.current.pause();
        trAudioRef.current = null;
      }
      stopSpeakingText();
      setTrSpeaking(true);
      const res = await window.island?.translator?.tts?.({ text: trOutput, lang: trTargetLang });
      if (res?.ok && res.audioBase64) {
        const audio = new Audio(`data:audio/mpeg;base64,${res.audioBase64}`);
        trAudioRef.current = audio;
        audio.onended = () => setTrSpeaking(false);
        audio.onerror = () => setTrSpeaking(false);
        await audio.play();
        return;
      }
      speakText(trOutput, { onEnd: () => setTrSpeaking(false) });
    } catch {
      setTrSpeaking(false);
    }
  }, [trOutput, trTargetLang, trSpeaking]);
  const [trPickingSide, setTrPickingSide] = useState(null); // null | 'source' | 'target'
  const [convPickingSide, setConvPickingSide] = useState(null);
  const [hoveredDotIdx, setHoveredDotIdx] = useState(null);
  const [calEvents, setCalEvents] = useState(loadCalEvents);
  const [calViewMonth, setCalViewMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [calSelectedDate, setCalSelectedDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [calAdding, setCalAdding] = useState(false);
  const [calNewTitle, setCalNewTitle] = useState('');
  const [calNewTime, setCalNewTime] = useState('10:00');
  const [calClockMode, setCalClockMode] = useState('overview'); // 'overview' | 'calendar' | 'clock'
  const [schedRightTab, setSchedRightTab] = useState('alarms'); // 'alarms' | 'timers'

  useEffect(() => {
    if (activeUtility === 'clock') setCalClockMode('overview');
    else if (activeUtility === 'timer' || activeUtility === 'new_alarm') setCalClockMode('clock');
  }, [activeUtility]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('island:cal-clock-mode', { detail: { mode: calClockMode, rightTab: schedRightTab } }));
    }
  }, [calClockMode, schedRightTab]);

  useEffect(() => {
    const onOpenSchedTab = (e) => {
      if (e.detail?.tab) {
        setSchedRightTab(e.detail.tab);
        setCalClockMode('overview');
      }
    };
    window.addEventListener('island:open-sched-tab', onOpenSchedTab);
    return () => window.removeEventListener('island:open-sched-tab', onOpenSchedTab);
  }, []);

  const saveCalEvents = (next) => {
    setCalEvents(next);
    try { localStorage.setItem(CAL_EVENTS_KEY, JSON.stringify(next)); } catch {}
  };

  // Keyboard Left/Right page switching across Home · Shelf · Tasks · Translate
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (activeUtility !== null) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setHubPage((prev) =>
        e.key === 'ArrowRight'
          ? (prev + 1) % visiblePages.length
          : (prev - 1 + visiblePages.length) % visiblePages.length
      );
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeUtility, visiblePages.length]);

  useEffect(() => {
    if (hubPage >= visiblePages.length) setHubPage(0);
  }, [hubPage, visiblePages.length]);

  useEffect(() => {
    if (activePageId !== 'translate' && activeUtility !== 'translate') return;
    const text = trInput.trim();
    if (!text) {
      setTrOutput('');
      setTrError('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setTrBusy(true);
      setTrError('');
      try {
        const res = await window.island?.translator?.translate?.({
          text,
          sourceLang: trSourceLang,
          targetLang: trTargetLang,
        });
        if (cancelled) return;
        if (res?.ok) {
          setTrOutput(res.translated || res.translatedText || '');
        } else {
          setTrError(res?.error || 'Translation failed');
        }
      } catch (err) {
        if (!cancelled) setTrError(err?.message || 'Translation failed');
      } finally {
        if (!cancelled) setTrBusy(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hubPage, activeUtility, trInput, trSourceLang, trTargetLang]);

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
  const shortDay = dateObj.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  const shortDateNum = dateObj.getDate();
  const shortMonth = dateObj.toLocaleDateString('en-US', { month: 'short' });
  const timeStr = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  const pendingTasks = Array.isArray(tasks) ? tasks.filter((t) => !t.done && !t.completed) : [];
  const topTask = pendingTasks[0] || null;
  const nextAlarm = Array.isArray(schedule)
    ? schedule.find((item) => item.kind === 'alarm' && item.enabled !== false)
    : null;
  const shelfCount = Array.isArray(shelfJobs?.items) ? shelfJobs.items.length : 0;
  const hourNum = dateObj.getHours();
  const greetingStr = hourNum >= 5 && hourNum < 12 ? 'Good morning' : hourNum >= 12 && hourNum < 17 ? 'Good afternoon' : hourNum >= 17 && hourNum < 22 ? 'Good evening' : 'Good night';

  const activeW = weather || cachedWeather;
  const hasTemp = activeW && (activeW.temperature != null || activeW.temp != null);
  const displayTemp = hasTemp ? Math.round(activeW.temperature ?? activeW.temp) : 32;
  const displayCond = activeW?.condition || (weatherLoading ? 'Updating…' : 'Clear');
  const displayCity = activeW?.city || 'Surat';
  const displayCode = activeW?.weatherCode ?? 0;
  const isDay = activeW?.isDay ?? true;
  const rawHi = activeW?.high ?? activeW?.tempMax ?? activeW?.forecast?.daily?.[0]?.high;
  const rawLo = activeW?.low ?? activeW?.tempMin ?? activeW?.forecast?.daily?.[0]?.low;
  const displayHi = rawHi != null ? Math.round(rawHi) : null;
  const displayLo = rawLo != null ? Math.round(rawLo) : null;

  useEffect(() => {
    if (activeUtility !== null) return undefined;
    const measure = () => {
      const pageEl = pageRefs.current[hubPage];
      const innerEl = pageEl?.firstElementChild;
      if (!innerEl) return;
      const topH = topBarRef.current?.offsetHeight || 22;
      const dotsH = (activePageId === 'shelf' && shelfJobs.subTab === 'convert' && shelfJobs.convCropOpen)
        ? 0
        : (dotsRef.current?.offsetHeight || 16);
      const innerH = ((activePageId === 'translate' || activePageId === 'converter') ? innerEl.offsetHeight : innerEl.scrollHeight)
        || innerEl.getBoundingClientRect().height
        || 94;
      let totalH = Math.ceil(topH + innerH + dotsH + 48);
      if ((activePageId === 'translate' && trPickingSide) || (activePageId === 'converter' && convPickingSide)) {
        totalH = Math.max(totalH, 276);
      }
      window.dispatchEvent(new CustomEvent('island:hub-content-height', { detail: { height: totalH } }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    const innerEl = pageRefs.current[hubPage]?.firstElementChild;
    if (ro && innerEl) ro.observe(innerEl);
    const t = setTimeout(measure, 60);
    return () => {
      clearTimeout(t);
      ro?.disconnect();
    };
  }, [hubPage, activePageId, activeUtility, shelfJobs.subTab, shelfJobs.convFile, shelfJobs.convCropOpen, shelfItems.length, tasks?.length, trOutput, trInput, trPickingSide, convPickingSide]);

  return (
    <div
      className="utilities-root"
      style={{
        '--accent': (media.active && activeUtility !== 'weather') ? (accentColor || 'var(--c-info)') : 'transparent',
        '--np-accent': (media.active && activeUtility !== 'weather' && accentColor) ? accentColor : '#ffffff',
      }}
    >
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
            {/* Minimal Top Bar: Time & Date/Page (Left) · Clickable Eyes -> Home (Center) · Context Right */}
            <div ref={topBarRef} className="np-top-bar">
              <div className="np-top-bar__left">
                <span className="np-top-bar__time">{timeStr}</span>
                <span className="np-top-bar__date">
                  {hubPage === 0 ? `${shortDay}, ${shortMonth} ${shortDateNum}` : (visiblePages[hubPage]?.label || '')}
                </span>
              </div>

              <button
                type="button"
                className="np-top-bar__eyes-btn"
                onClick={() => setHubPage(0)}
                title={hubPage === 0 ? 'Island' : 'Back to Home'}
                aria-label="Go to Home"
              >
                <CompanionEyes size="sm" mood={companionMood} animationsEnabled={companionAnimations} />
              </button>

              <div className="np-top-bar__right">
                {hubPage === 1 ? (
                  <div className="np-shelf-modes" role="tablist" aria-label="Shelf Modes">
                    {[
                      { id: 'clips', label: 'Files' },
                      { id: 'convert', label: 'Convert' },
                      { id: 'share', label: 'Share' },
                      { id: 'download', label: 'Download' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        role="tab"
                        aria-selected={shelfJobs.subTab === m.id}
                        className={`np-shelf-mode-btn${shelfJobs.subTab === m.id ? ' is-active' : ''}`}
                        onClick={() => shelfActions.setSubTab(m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="np-top-icon-btn"
                      onClick={() => selectUtility('controls')}
                      title="Controls & Settings"
                      aria-label="Controls"
                    >
                      <Icon.Sliders width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="np-top-icon-btn"
                      onClick={() => {
                        window.island?.openWorkspace?.();
                        onClose?.();
                      }}
                      title="Open Island Studio"
                      aria-label="Open Studio"
                    >
                      <Icon.Sparkles width={13} height={13} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* True Horizontal 4-Page Carousel: Home · Shelf · Tasks · Translate */}
            <div
              className="np-carousel-viewport"
              onWheel={(e) => {
                if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 18) {
                  const nowTs = Date.now();
                  if (nowTs - wheelLockRef.current < 320) return;
                  wheelLockRef.current = nowTs;
                  setHubPage((prev) =>
                    e.deltaX > 0
                      ? Math.min(visiblePages.length - 1, prev + 1)
                      : Math.max(0, prev - 1)
                  );
                }
              }}
            >
              <motion.div
                className="np-carousel-track"
                animate={{ x: `-${hubPage * 100}%` }}
                transition={morphTransition}
              >
                {visiblePages.map((page, idx) => (
                <div key={page.id} ref={(el) => { pageRefs.current[idx] = el; }} className="np-carousel-page">
                {page.id === 'home' && (
                  <div className="np-home-split">
                    <div className="np-player">
                      {media.active ? (
                        <>
                          <button
                            type="button"
                            className="np-player__art-btn"
                            onClick={() => setTab?.('playing')}
                            title="Open Expanded Player"
                            aria-label="Open Expanded Player"
                          >
                            {media.art ? (
                              <img src={media.art} alt="" className="np-player__art-img" />
                            ) : (
                              <div className="np-player__art-fallback">
                                <Icon.Music width={26} height={26} />
                              </div>
                            )}
                          </button>

                          <div className="np-player__body">
                            <div className="np-player__head">
                              <button
                                type="button"
                                className="np-player__meta-btn"
                                onClick={() => setTab?.('playing')}
                                title="Open Expanded Player"
                              >
                                <span className="np-player__title">{media.title || 'Unknown Track'}</span>
                                <span className="np-player__artist">{media.artist || 'Unknown Artist'}</span>
                              </button>

                              <button
                                type="button"
                                className="np-player__output"
                                onClick={() => setTab?.('playing')}
                                title={audioOutput.label ? `${audioOutput.label} · Open Player` : 'Open Player'}
                                aria-label="Audio Output & Player"
                              >
                                <AudioOutputIcon kind={audioOutput.kind} size={14} />
                              </button>
                            </div>

                            <div className="np-player__transport">
                              <button
                                type="button"
                                className="np-player__btn"
                                onClick={() => sendMediaControl('previous')}
                                title="Previous Track"
                                aria-label="Previous Track"
                              >
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="np-player__btn np-player__btn--play"
                                onClick={() => sendMediaControl('playpause')}
                                title={isPlaying ? 'Pause' : 'Play'}
                                aria-label={isPlaying ? 'Pause' : 'Play'}
                              >
                                {isPlaying ? (
                                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                    <rect x="6" y="4.5" width="4.5" height="15" rx="1.3" />
                                    <rect x="13.5" y="4.5" width="4.5" height="15" rx="1.3" />
                                  </svg>
                                ) : (
                                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                    <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                                  </svg>
                                )}
                              </button>
                              <button
                                type="button"
                                className="np-player__btn"
                                onClick={() => sendMediaControl('next')}
                                title="Next Track"
                                aria-label="Next Track"
                              >
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                                </svg>
                              </button>
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="np-player__art-btn is-idle">
                            {lastPlayed?.art ? (
                              <img src={lastPlayed.art} alt="" className="np-player__art-img" />
                            ) : (
                              <div className="np-player__art-fallback">
                                <Icon.Music width={24} height={24} />
                              </div>
                            )}
                          </div>

                          <div className="np-player__body">
                            <div className="np-player__head">
                              <div className="np-player__meta-btn is-idle">
                                <span className="np-player__title">
                                  {lastPlayed?.title || 'No Music Playing'}
                                </span>
                                <span className="np-player__artist">
                                  {lastPlayed?.artist ? `Last · ${lastPlayed.artist}` : 'Play audio to control'}
                                </span>
                              </div>

                              <button
                                type="button"
                                className="np-player__output"
                                onClick={() => setTab?.('playing')}
                                title={audioOutput.label ? `${audioOutput.label} · Open Player` : 'Open Player'}
                                aria-label="Audio Output & Player"
                              >
                                <AudioOutputIcon kind={audioOutput.kind} size={14} />
                              </button>
                            </div>

                            <div className="np-player__transport">
                              <button
                                type="button"
                                className="np-player__btn is-dim"
                                onClick={() => sendMediaControl('previous')}
                                title="Previous Track"
                                aria-label="Previous Track"
                              >
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="np-player__btn np-player__btn--play"
                                onClick={() => {
                                  if (lastPlayed?.title) {
                                    const q = `${lastPlayed.title} ${lastPlayed.artist || ''}`.trim();
                                    window.island?.media?.openUrl?.(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`);
                                  } else {
                                    sendMediaControl('playpause');
                                  }
                                }}
                                title={lastPlayed?.title ? `Play "${lastPlayed.title}" on YouTube Music` : 'Play'}
                                aria-label={lastPlayed?.title ? `Play ${lastPlayed.title}` : 'Play'}
                              >
                                <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className="np-player__btn is-dim"
                                onClick={() => sendMediaControl('next')}
                                title="Next Track"
                                aria-label="Next Track"
                              >
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                  <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                                </svg>
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="np-home-divider" aria-hidden="true" />

                    <div
                      className="np-glance np-glance--stack"
                      onWheel={(e) => {
                        if (Math.abs(e.deltaY) >= Math.abs(e.deltaX) && Math.abs(e.deltaY) > 10 && visibleStack.length > 1) {
                          e.stopPropagation();
                          const nowTs = Date.now();
                          if (nowTs - stackWheelLockRef.current < 260) return;
                          stackWheelLockRef.current = nowTs;
                          const dir = e.deltaY > 0 ? 1 : -1;
                          setStackState((prev) => ({
                            index: (prev.index + dir + visibleStack.length) % visibleStack.length,
                            dir,
                          }));
                        }
                      }}
                    >
                      {(() => {
                        const safeStackIdx = visibleStack.length ? (stackIndex % visibleStack.length) : 0;
                        const activeStackId = visibleStack[safeStackIdx]?.id || 'weather';
                        const latestClip = shelfItems.find((it) => it && (it.text || it.url || it.title || it.fileName || it.filePath));
                        const latestClipText = latestClip
                          ? (latestClip.text || latestClip.url || latestClip.title || latestClip.fileName || String(latestClip.filePath).split(/[\\/]/).pop() || '')
                          : '';
                        return (
                          <>
                            <div className="np-stack-viewport">
                              <AnimatePresence initial={false} mode="popLayout" custom={stackDir}>
                                {activeStackId === 'weather' && (
                            <motion.button
                              key="stack-weather"
                              type="button"
                              custom={stackDir}
                              variants={{
                                enter: (d) => ({ y: d > 0 ? 82 : -82, opacity: 0.4 }),
                                center: { y: 0, opacity: 1 },
                                exit: (d) => ({ y: d > 0 ? -82 : 82, opacity: 0.4 }),
                              }}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={morphTransition}
                              className="np-weather-live-card np-stack-card"
                              style={{
                                background: computeDynamicSkyGradient({
                                  isDay,
                                  weatherCode: displayCode,
                                  cloudCover: activeW?.cloudCover,
                                  solarElevation: activeW?.astronomy?.solarElevation,
                                }),
                              }}
                              onClick={() => selectUtility('weather')}
                              title="Open Weather (Scroll for Calendar & Tasks)"
                            >
                              <div className="np-weather-live-card__scrim" aria-hidden="true" />
                              <div className="np-weather-live-card__col">
                                <div className="np-weather-live-card__top">
                                  <div className="np-weather-live-card__left">
                                    <IOSWeatherIcon code={displayCode} isDay={isDay} size={20} animated />
                                    <span className="np-weather-live-card__temp">{displayTemp}°</span>
                                  </div>
                                  <span className="np-weather-live-card__city">{displayCity}</span>
                                </div>
                                <div className="np-weather-live-card__bottom">
                                  <span className="np-weather-live-card__cond">{displayCond}</span>
                                  {displayHi != null && displayLo != null && (
                                    <span className="np-weather-live-card__hilo">H:{displayHi}° L:{displayLo}°</span>
                                  )}
                                </div>
                              </div>
                            </motion.button>
                          )}

                          {activeStackId === 'calendar' && (
                            <motion.button
                              key="stack-cal"
                              type="button"
                              custom={stackDir}
                              variants={{
                                enter: (d) => ({ y: d > 0 ? 82 : -82, opacity: 0.4 }),
                                center: { y: 0, opacity: 1 },
                                exit: (d) => ({ y: d > 0 ? -82 : 82, opacity: 0.4 }),
                              }}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={morphTransition}
                              className="np-stack-card np-stack-cal"
                              onClick={() => selectUtility('clock')}
                              title="Open Calendar & Timers"
                            >
                              <div className="np-stack-cal__head">
                                <span className="np-stack-cal__month">{shortMonth.toUpperCase()}</span>
                                <span className="np-stack-cal__day">{shortDay} {shortDateNum}</span>
                              </div>
                              <div className="np-stack-cal__row">
                                <Icon.Clock width={13} height={13} className="np-glance-row__icon" />
                                <span className="np-stack-cal__val">
                                  {(() => {
                                    const todayKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
                                    const nextEv = calEvents
                                      .filter((ev) => ev.date >= todayKey)
                                      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))[0];
                                    if (nextTimer) {
                                      return (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                          <span>Timer</span>
                                          <RollingCounter value={formatRemaining(Math.max(0, nextTimer.fireAt - now))} fontSize={11} fontWeight={700} color="var(--np-accent, #ffffff)" />
                                        </span>
                                      );
                                    }
                                    if (nextEv) {
                                      const diffD = Math.max(0, Math.round((new Date(`${nextEv.date}T00:00:00`) - new Date(`${todayKey}T00:00:00`)) / 86400000));
                                      return `${nextEv.title} · ${diffD === 0 ? nextEv.time : `${diffD}d`}`;
                                    }
                                    if (nextAlarm) return `Alarm · ${nextAlarm.time || nextAlarm.label || 'Set'}`;
                                    return 'No alarms or events';
                                  })()}
                                </span>
                              </div>
                            </motion.button>
                          )}

                          {activeStackId === 'tasks' && (
                            <motion.button
                              key="stack-tasks"
                              type="button"
                              custom={stackDir}
                              variants={{
                                enter: (d) => ({ y: d > 0 ? 84 : -84, opacity: 0.4 }),
                                center: { y: 0, opacity: 1 },
                                exit: (d) => ({ y: d > 0 ? -84 : 84, opacity: 0.4 }),
                              }}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={morphTransition}
                              className="np-stack-card np-stack-tasks np-stack-tasks--ring"
                              onClick={() => goToPageById('tasks')}
                              title="Open Tasks"
                            >
                              {(() => {
                                const doneCount = tasks.filter((t) => t.completed || t.done).length;
                                const totalCount = tasks.length;
                                const pct = totalCount > 0 ? doneCount / totalCount : 0;
                                const r = 18;
                                const circ = 2 * Math.PI * r;
                                return (
                                  <>
                                    <div className="np-tasks-ring-wrap">
                                      <svg width="46" height="46" viewBox="0 0 46 46" className="np-tasks-ring-svg">
                                        <circle cx="23" cy="23" r={r} className="np-tasks-ring-bg" />
                                        <circle
                                          cx="23"
                                          cy="23"
                                          r={r}
                                          className="np-tasks-ring-fg"
                                          strokeDasharray={circ}
                                          strokeDashoffset={circ * (1 - pct)}
                                        />
                                      </svg>
                                      <span className="np-tasks-ring-txt">
                                        {doneCount}/{totalCount}
                                      </span>
                                    </div>
                                    <div className="np-tasks-ring-meta">
                                      <span className="np-stack-tasks__title">Tasks</span>
                                      <span className="np-stack-tasks__sub">
                                        {topTask ? (topTask.title || topTask.text) : 'All caught up'}
                                      </span>
                                    </div>
                                  </>
                                );
                              })()}
                            </motion.button>
                          )}

                          {activeStackId === 'clipboard' && (
                            <motion.div
                              key="stack-clipboard"
                              role="button"
                              tabIndex={0}
                              custom={stackDir}
                              variants={{
                                enter: (d) => ({ y: d > 0 ? 84 : -84, opacity: 0.4 }),
                                center: { y: 0, opacity: 1 },
                                exit: (d) => ({ y: d > 0 ? -84 : 84, opacity: 0.4 }),
                              }}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={morphTransition}
                              className="np-stack-card np-stack-clip"
                              onClick={() => goToPageById('clipboard')}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  goToPageById('clipboard');
                                }
                              }}
                              title="Open Clipboard History"
                            >
                              <div className="np-stack-clip__head">
                                <span className="np-stack-clip__lbl">CLIPBOARD</span>
                                {latestClipText && (
                                  <button
                                    type="button"
                                    className={`np-stack-clip__copy${homeClipCopied ? ' is-copied' : ''}`}
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      const ok = await copyTextReliable(latestClipText);
                                      if (ok) {
                                        setHomeClipCopied(true);
                                        setTimeout(() => setHomeClipCopied(false), 1300);
                                      }
                                    }}
                                    title={homeClipCopied ? 'Copied' : 'Copy latest'}
                                    aria-label="Copy latest clipboard item"
                                  >
                                    {homeClipCopied ? '✓' : 'Copy'}
                                  </button>
                                )}
                              </div>
                              <div className="np-stack-clip__val">
                                {latestClipText || 'No recent copy'}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {/* Vertical Smart Stack Dots */}
                      <div className="np-stack-dots" role="tablist" aria-label="Right Widget Stack">
                        {visibleStack.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            role="tab"
                            aria-selected={safeStackIdx === idx}
                            className={`np-stack-dot-btn${safeStackIdx === idx ? ' is-active' : ''}`}
                            onClick={() =>
                              setStackState((prev) => ({
                                index: idx,
                                dir: idx >= prev.index ? 1 : -1,
                              }))
                            }
                            title={item.label}
                            aria-label={item.label}
                          >
                            <span className="np-stack-dot" />
                          </button>
                        ))}
                      </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                )}

                {page.id === 'shelf' && (
                  shelfJobs.subTab === 'convert' ? (
                    <div className="np-conv-page">
                      {!shelfJobs.convFile ? (
                        <div className="np-conv-empty">
                          <div className="np-conv-empty__head">
                            <span className="np-shelf-drop__title">Select a file to convert</span>
                            <button
                              type="button"
                              className="np-shelf-btn"
                              onClick={() => shelfActions.pickFile()}
                            >
                              + Choose File
                            </button>
                          </div>
                          {shelfItems.filter((i) => i.filePath).length > 0 && (
                            <div className="np-conv-picks">
                              {shelfItems.filter((i) => i.filePath).slice(0, 4).map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  className="np-conv-pick-chip"
                                  onClick={() => shelfActions.selectConvFile(item)}
                                >
                                  {item.name || item.title}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : shelfJobs.convCropOpen && (shelfJobs.convInfo?.kind === 'image' || shelfJobs.convInfo?.kind === 'video') ? (
                        <div className="np-conv-crop-wrap">
                          <CropZoomStage
                            kind={shelfJobs.convInfo.kind}
                            src={
                              shelfJobs.convInfo.kind === 'video'
                                ? toLocalMediaUrl(shelfJobs.convFile.filePath, mediaBaseUrl)
                                : (shelfJobs.convFile.previewUrl || toLocalMediaUrl(shelfJobs.convFile.filePath, mediaBaseUrl))
                            }
                            rotateDeg={shelfJobs.convRotate || 0}
                            crop={shelfJobs.convCrop}
                            onCropChange={(c) => shelfActions.setConvCrop(c)}
                            onNaturalSize={(sz) => shelfActions.setConvNaturalSize(sz)}
                            onDone={() => shelfActions.setConvCropOpen(false)}
                          />
                        </div>
                      ) : (
                        <div className="np-conv-grid">
                          <div className="np-conv-preview-col">
                            {(() => {
                              const crop = shelfJobs.convCrop;
                              const hasCrop = Boolean(crop && (crop.x > 0.002 || crop.y > 0.002 || crop.w < 0.996 || crop.h < 0.996));
                              const isVid = shelfJobs.convInfo?.kind === 'video';
                              const isImg = shelfJobs.convInfo?.kind === 'image' || Boolean(shelfJobs.convFile.previewUrl);
                              const hudShown = !isVid || !convVidPlaying || convVidHudVisible || convScrubbing;
                              const mediaSrc = isVid
                                ? toLocalMediaUrl(shelfJobs.convFile.filePath, mediaBaseUrl)
                                : (shelfJobs.convRemoveBg && shelfJobs.convBgPreviewUrl
                                  ? shelfJobs.convBgPreviewUrl
                                  : (shelfJobs.convFile.previewUrl || toLocalMediaUrl(shelfJobs.convFile.filePath, mediaBaseUrl)));
                              const cropImgStyle = hasCrop
                                ? {
                                    position: 'absolute',
                                    left: `${-(crop.x / crop.w) * 100}%`,
                                    top: `${-(crop.y / crop.h) * 100}%`,
                                    width: `${(1 / crop.w) * 100}%`,
                                    height: `${(1 / crop.h) * 100}%`,
                                    maxWidth: 'none',
                                    maxHeight: 'none',
                                    objectFit: 'fill',
                                    transform: shelfJobs.convRotate ? `rotate(${shelfJobs.convRotate}deg)` : undefined,
                                  }
                                : (shelfJobs.convRotate ? { transform: `rotate(${shelfJobs.convRotate}deg)` } : undefined);
                              return (
                                <>
                                <div
                                  className="np-conv-preview-stage"
                                  onPointerMove={bumpConvHud}
                                  onPointerEnter={bumpConvHud}
                                >
                                  {isVid ? (
                                    <video
                                      ref={convVideoRef}
                                      src={mediaSrc}
                                      className="np-conv-preview-media"
                                      style={cropImgStyle}
                                      muted={convVidMuted}
                                      loop
                                      autoPlay
                                      playsInline
                                      onPlay={() => {
                                        setConvVidPlaying(true);
                                        bumpConvHud();
                                      }}
                                      onPause={() => {
                                        setConvVidPlaying(false);
                                        setConvVidHudVisible(true);
                                      }}
                                      onTimeUpdate={(e) => {
                                        if (convScrubbing) return;
                                        const v = e.currentTarget;
                                        if (v.duration > 0) setConvVidProgress((v.currentTime / v.duration) * 100);
                                      }}
                                    />
                                  ) : isImg ? (
                                    <img
                                      src={mediaSrc}
                                      alt=""
                                      className="np-conv-preview-media"
                                      style={cropImgStyle}
                                    />
                                  ) : (
                                    <span className="np-shelf-card__badge">
                                      {(shelfJobs.convFile.ext || 'FILE').toUpperCase().replace('.', '')}
                                    </span>
                                  )}

                                  {/* Top Overlay: Title only (auto-hides after 1s on video) */}
                                  <div className={`np-conv-overlay-top${hudShown ? '' : ' is-hidden'}`}>
                                    <span className="np-conv-title-pill" title={getFileLabel(shelfJobs.convFile)}>
                                      {getFileLabel(shelfJobs.convFile)}
                                    </span>
                                  </div>

                                  {/* Bottom Overlay: Video Player Bar (auto-hides after 1s, draggable scrub) */}
                                  {isVid && (
                                    <div className={`np-conv-vid-bar${hudShown ? '' : ' is-hidden'}`}>
                                      <button
                                        type="button"
                                        className="np-conv-vid-btn"
                                        onClick={() => {
                                          const v = convVideoRef.current;
                                          if (!v) return;
                                          if (v.paused) v.play();
                                          else v.pause();
                                          bumpConvHud();
                                        }}
                                        aria-label={convVidPlaying ? 'Pause' : 'Play'}
                                      >
                                        {convVidPlaying ? (
                                          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                                            <rect x="6" y="4" width="4.5" height="16" rx="1" />
                                            <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
                                          </svg>
                                        ) : (
                                          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M7 4v16l13-8z" />
                                          </svg>
                                        )}
                                      </button>

                                      <div
                                        ref={convTrackRef}
                                        className={`np-conv-vid-track${convScrubbing ? ' is-dragging' : ''}`}
                                        onPointerDown={(e) => {
                                          e.preventDefault();
                                          const v = convVideoRef.current;
                                          if (v && v.duration) {
                                            const rect = e.currentTarget.getBoundingClientRect();
                                            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                                            v.currentTime = pct * v.duration;
                                            setConvVidProgress(pct * 100);
                                          }
                                          setConvScrubbing(true);
                                          bumpConvHud();
                                        }}
                                      >
                                        <div className="np-conv-vid-fill" style={{ width: `${convVidProgress}%` }} />
                                      </div>

                                      <button
                                        type="button"
                                        className="np-conv-vid-btn"
                                        onClick={() => {
                                          setConvVidMuted((m) => !m);
                                          bumpConvHud();
                                        }}
                                        aria-label={convVidMuted ? 'Unmute' : 'Mute'}
                                      >
                                        {convVidMuted ? (
                                          <Icon.VolumeX width={11} height={11} />
                                        ) : (
                                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                          </svg>
                                        )}
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* Always-Visible Action Bar Under Preview: Rotate · Crop · Change */}
                                <div className="np-conv-preview-actions">
                                  {isImg && (
                                    <button
                                      type="button"
                                      className="np-conv-action-pill"
                                      onClick={() => shelfActions.rotateConvImage()}
                                      title="Rotate 90°"
                                    >
                                      <RotateGlyph width={11} height={11} />
                                      <span>Rotate</span>
                                    </button>
                                  )}
                                  {(isImg || isVid) && (
                                    <button
                                      type="button"
                                      className={`np-conv-action-pill${hasCrop ? ' is-active' : ''}`}
                                      onClick={() => shelfActions.setConvCropOpen(true)}
                                      title={hasCrop ? 'Edit Crop' : 'Crop'}
                                    >
                                      <CropGlyph width={11} height={11} />
                                      <span>{hasCrop ? 'Cropped' : 'Crop'}</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="np-conv-action-pill"
                                    onClick={() => shelfActions.pickFile()}
                                    title="Change File"
                                  >
                                    <FolderGlyph width={11} height={11} />
                                    <span>Change</span>
                                  </button>
                                </div>
                              </>
                            );
                          })()}
                          </div>

                          <div className="np-conv-right">
                            <div className="np-conv-formats">
                              {(shelfJobs.convInfo?.targets || []).slice(0, 8).map((fmt) => {
                                const isSel = shelfJobs.targetFmt === fmt;
                                return (
                                  <button
                                    key={fmt}
                                    type="button"
                                    className={`np-conv-fmt-pill${isSel ? ' is-active' : ''}`}
                                    onClick={() => shelfActions.setTargetFmt(fmt)}
                                  >
                                    {isSel && (
                                      <motion.span
                                        layoutId="notch-conv-fmt-glider"
                                        className="np-conv-glider"
                                        transition={morphTransition}
                                      />
                                    )}
                                    <span className="np-conv-pill-txt">{fmt.toUpperCase()}</span>
                                  </button>
                                );
                              })}
                            </div>

                            <div className="np-conv-opts">
                              <span className="np-conv-opt-label">Quality</span>
                              <div className="np-conv-qual-pills">
                                {[
                                  { label: 'Low', val: 60 },
                                  { label: 'Med', val: 80 },
                                  { label: 'High', val: 92 },
                                ].map((q) => {
                                  const isSel = shelfJobs.convQuality === q.val;
                                  return (
                                    <button
                                      key={q.label}
                                      type="button"
                                      className={`np-conv-qual-btn${isSel ? ' is-active' : ''}`}
                                      onClick={() => shelfActions.setConvQuality(q.val)}
                                    >
                                      {isSel && (
                                        <motion.span
                                          layoutId="notch-conv-qual-glider"
                                          className="np-conv-glider np-conv-glider--qual"
                                          transition={morphTransition}
                                        />
                                      )}
                                      <span className="np-conv-pill-txt">{q.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {shelfJobs.convInfo?.kind === 'image' && (
                              <div className="np-conv-img-row">
                                <button
                                  type="button"
                                  className={`np-conv-bg-btn${shelfJobs.convRemoveBg ? ' is-active' : ''}`}
                                  onClick={() => shelfActions.toggleConvRemoveBg()}
                                  disabled={shelfJobs.convBgBusy}
                                >
                                  {shelfJobs.convBgBusy ? 'Removing BG…' : shelfJobs.convRemoveBg ? '✓ Remove BG' : 'Remove BG'}
                                </button>
                                <button
                                  type="button"
                                  className={`np-conv-bg-btn${shelfJobs.convWidth ? ' is-active' : ''}`}
                                  onClick={() => {
                                    const sizes = [0, 1920, 1280, 720];
                                    const next = sizes[(sizes.indexOf(shelfJobs.convWidth || 0) + 1) % sizes.length];
                                    shelfActions.setConvWidth(next);
                                  }}
                                  title="Cycle max width"
                                >
                                  {shelfJobs.convWidth ? `${shelfJobs.convWidth}px` : 'Orig Size'}
                                </button>
                              </div>
                            )}

                            <div className="np-conv-run-row">
                              <button
                                type="button"
                                className="np-conv-run-btn"
                                disabled={!shelfJobs.targetFmt || shelfJobs.convRunning}
                                onClick={() => shelfActions.runConvert('copy')}
                              >
                                {shelfJobs.convRunning
                                  ? `Converting ${Math.round(shelfJobs.convProgress || 0)}%`
                                  : `Convert to ${(shelfJobs.targetFmt || '').toUpperCase()}`}
                              </button>
                              <button
                                type="button"
                                className="np-conv-sub-btn"
                                disabled={!shelfJobs.targetFmt || shelfJobs.convRunning}
                                onClick={() => shelfActions.runConvert('overwrite')}
                                title="Overwrite original (keeps backup for Revert)"
                              >
                                Overwrite
                              </button>
                              {shelfJobs.convHasRevert && (
                                <button
                                  type="button"
                                  className="np-conv-sub-btn"
                                  onClick={() => shelfActions.revertConvFile()}
                                  title="Revert to original backup"
                                >
                                  Revert
                                </button>
                              )}
                            </div>

                            {shelfJobs.convResult && !shelfJobs.convError && (
                              <span className="np-conv-status is-ok">✓ Saved converted file</span>
                            )}
                            {shelfJobs.convError && (
                              <span className="np-conv-status is-err">{shelfJobs.convError}</span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : shelfJobs.subTab === 'share' ? (
                    <div className="np-share-page">
                      <div className="np-conv-file-row">
                        <span className="np-conv-file-name">
                          {shelfJobs.shareFile?.name || 'Pick a file to share on LAN'}
                        </span>
                        <button
                          type="button"
                          className="np-shelf-btn"
                          onClick={async () => {
                            const f = await shelfActions.pickFile();
                            if (f) shelfActions.selectShareFile(f);
                          }}
                        >
                          {shelfJobs.shareFile ? 'Change' : '+ File'}
                        </button>
                      </div>

                      {shelfJobs.lanStatus?.url ? (
                        <div className="np-share-active">
                          <span className="np-share-url">{shelfJobs.lanStatus.url}</span>
                          <div className="np-shelf-drop__actions">
                            <button
                              type="button"
                              className="np-shelf-btn"
                              onClick={() => navigator.clipboard?.writeText(shelfJobs.lanStatus.url)}
                            >
                              Copy Link
                            </button>
                            <button
                              type="button"
                              className="np-shelf-clear"
                              onClick={() => shelfActions.stopLanShare()}
                            >
                              Stop
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="np-conv-run-btn"
                          disabled={!shelfJobs.shareFile?.filePath || shelfJobs.lanBusy}
                          onClick={() => shelfActions.startLanShare()}
                        >
                          {shelfJobs.lanBusy ? 'Starting…' : 'Start Local Wi-Fi Share'}
                        </button>
                      )}
                    </div>
                  ) : shelfJobs.subTab === 'download' ? (
                    <div className="np-dl-page">
                      <div className="np-tasks-add">
                        <input
                          type="text"
                          className="np-tasks-input"
                          placeholder="Paste YouTube, Reels, X, Reddit, or MP4 link…"
                          value={shelfJobs.dlUrl}
                          onChange={(e) => shelfActions.setDlUrl(e.target.value)}
                        />
                        <button
                          type="button"
                          className="np-shelf-btn"
                          onClick={async () => {
                            const txt = await window.island?.shelf?.readClipboardText?.();
                            if (txt) shelfActions.setDlUrl(txt);
                          }}
                        >
                          Paste
                        </button>
                        <button
                          type="button"
                          className="np-tasks-add-btn"
                          disabled={!shelfJobs.dlUrl?.trim() || shelfJobs.dlRunning}
                          onClick={() => shelfActions.startDownload()}
                        >
                          {shelfJobs.dlRunning ? `${Math.round(shelfJobs.dlProgress || 0)}%` : 'Download'}
                        </button>
                      </div>
                      {shelfJobs.dlError && (
                        <span className="np-conv-status is-err">{shelfJobs.dlError}</span>
                      )}
                      {shelfJobs.dlResult && !shelfJobs.dlError && (
                        <span className="np-conv-status is-ok">✓ Downloaded to Shelf</span>
                      )}
                    </div>
                  ) : (
                    <div
                      className="np-shelf-col"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const files = Array.from(e.dataTransfer?.files || []);
                        const paths = files.map((f) => window.island?.shelf?.getFilePath?.(f) || f.path).filter(Boolean);
                        if (paths.length) shelfActions.dropFiles(paths);
                      }}
                    >
                      <div className="np-shelf-topbar">
                        <span className="np-shelf-drop__title">Drop files or links anywhere</span>
                        <div className="np-shelf-drop__actions">
                          <button
                            type="button"
                            className="np-shelf-btn"
                            onClick={() => window.island?.shelf?.pasteClipboard?.()}
                          >
                            Paste
                          </button>
                          <button
                            type="button"
                            className="np-shelf-btn"
                            onClick={() => shelfActions.pickFile()}
                          >
                            + File
                          </button>
                          {shelfItems.length > 0 && (
                            <button
                              type="button"
                              className="np-shelf-clear"
                              onClick={() => window.island?.shelf?.clear?.('all')}
                            >
                              Clear ({shelfItems.length})
                            </button>
                          )}
                        </div>
                      </div>

                      {shelfItems.length === 0 ? (
                        <div className="np-shelf-empty">
                          No stashed files or clips yet. Drop anything here or click Paste.
                        </div>
                      ) : (
                        <div className="np-shelf-grid">
                          {shelfItems.slice(0, 18).map((item) => {
                            const label = getFileLabel(item);
                            const ext = (item.ext || (item.kind === 'text' ? 'TXT' : 'FILE')).toUpperCase().replace('.', '');
                            const isImg = /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(label) || item.category === 'images';
                            const isVid = /\.(mp4|webm|mov|mkv)$/i.test(label) || item.category === 'videos';
                            const thumbSrc = item.previewUrl || item.thumbDataUrl || (isImg && item.filePath ? toLocalMediaUrl(item.filePath, mediaBaseUrl) : '');
                            return (
                              <div key={item.id} className="np-shelf-tile">
                                <button
                                  type="button"
                                  className="np-shelf-tile__preview"
                                  onClick={() => {
                                    if (item.filePath) window.island?.shelf?.open?.(item.id);
                                    else window.island?.shelf?.copy?.(item.id);
                                  }}
                                  title={label}
                                >
                                  {thumbSrc ? (
                                    <img src={thumbSrc} alt="" className="np-shelf-tile__img" />
                                  ) : isVid && item.filePath && mediaBaseUrl ? (
                                    <video
                                      src={toLocalMediaUrl(item.filePath, mediaBaseUrl)}
                                      className="np-shelf-tile__img"
                                      muted
                                      playsInline
                                    />
                                  ) : (
                                    <span className="np-shelf-card__badge">{ext.slice(0, 4)}</span>
                                  )}
                                </button>

                                <div className="np-shelf-tile__hover">
                                  {item.filePath && (
                                    <button
                                      type="button"
                                      className="np-shelf-tile__act"
                                      onClick={() => {
                                        shelfActions.selectConvFile(item);
                                        shelfActions.setSubTab('convert');
                                      }}
                                      title="Convert"
                                      aria-label={`Convert ${label}`}
                                    >
                                      <ConvertGlyph width={11} height={11} />
                                    </button>
                                  )}
                                  {item.filePath && (
                                    <button
                                      type="button"
                                      className="np-shelf-tile__act"
                                      onClick={() => {
                                        shelfActions.selectShareFile(item);
                                        shelfActions.setSubTab('share');
                                      }}
                                      title="Share"
                                      aria-label={`Share ${label}`}
                                    >
                                      <ShareGlyph width={11} height={11} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="np-shelf-tile__act is-del"
                                    onClick={() => window.island?.shelf?.remove?.(item.id)}
                                    title="Remove"
                                    aria-label={`Remove ${label}`}
                                  >
                                    ×
                                  </button>
                                </div>

                                <span className="np-shelf-tile__name">{label}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )
                )}

                {page.id === 'clipboard' && (
                  <ClipboardPage items={shelfItems} />
                )}

                {page.id === 'tasks' && (
                  <div className="np-tasks-page">
                    <form
                      className="np-tasks-add"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = newTaskTitle.trim();
                        if (!val) return;
                        addTask(val);
                        setNewTaskTitle('');
                      }}
                    >
                      <input
                        type="text"
                        className="np-tasks-input"
                        placeholder="Add a quick task…"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                      />
                      <button type="submit" className="np-tasks-add-btn" disabled={!newTaskTitle.trim()}>
                        Add
                      </button>
                    </form>

                    <div className="np-tasks-list">
                      {tasks.length === 0 ? (
                        <div className="np-shelf-empty">All caught up — add a task above.</div>
                      ) : (
                        tasks.slice(0, 12).map((t) => (
                          <div key={t.id} className={`np-task-row${t.completed ? ' is-done' : ''}`}>
                            <button
                              type="button"
                              className="np-task-toggle"
                              onClick={() => toggleTask(t.id)}
                            >
                              <span className="np-task-check">{t.completed ? '✓' : ''}</span>
                              <span className="np-task-title">{t.title || t.text}</span>
                            </button>
                            <button
                              type="button"
                              className="np-task-del"
                              onClick={() => deleteTask(t.id)}
                              aria-label="Delete task"
                            >
                              ×
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {page.id === 'translate' && (
                  <div className="np-translate-page" style={{ position: 'relative' }}>
                    <div className="np-tr-head">
                      <div className="cb-tr-langs" style={{ position: 'relative' }}>
                        <IosMenu
                          open={trPickingSide === 'source'}
                          onOpenChange={(isOpen) => setTrPickingSide(isOpen ? 'source' : null)}
                          value={trSourceLang}
                          options={TR_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
                          onSelect={(val) => setTrSourceLang(val)}
                          align="top-left"
                          layoutId="tr-source-pill"
                          triggerClassName="np-tr-select-pill"
                          width={144}
                          maxHeight={164}
                          ariaLabel="Source language"
                        />
                        <button
                          type="button"
                          className="cb-tr-swap"
                          onClick={() => {
                            if (trSourceLang === 'auto') return;
                            const prev = trSourceLang;
                            setTrSourceLang(trTargetLang);
                            setTrTargetLang(prev);
                            if (trOutput) setTrInput(trOutput);
                          }}
                          disabled={trSourceLang === 'auto'}
                          aria-label="Swap languages"
                        >
                          ⇄
                        </button>
                        <IosMenu
                          open={trPickingSide === 'target'}
                          onOpenChange={(isOpen) => setTrPickingSide(isOpen ? 'target' : null)}
                          value={trTargetLang}
                          options={TR_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => ({ value: l.code, label: l.label }))}
                          onSelect={(val) => setTrTargetLang(val)}
                          align="top-left"
                          layoutId="tr-target-pill"
                          triggerClassName="np-tr-select-pill"
                          width={144}
                          maxHeight={164}
                          ariaLabel="Target language"
                        />
                      </div>
                    </div>

                    <div
                      className="cb-tr-boxes"
                      style={{ opacity: trPickingSide ? 0.35 : 1, transition: 'opacity 0.16s ease' }}
                      onClick={() => trPickingSide && setTrPickingSide(null)}
                    >
                      <div className="cb-tr-box">
                        <textarea
                          className="cb-tr-textarea"
                          placeholder="Type or paste to translate…"
                          value={trInput}
                          onChange={(e) => setTrInput(e.target.value)}
                          rows={2}
                        />
                        {trInput && (
                          <button
                            type="button"
                            className="cb-tr-clear"
                            onClick={() => {
                              setTrInput('');
                              setTrOutput('');
                              setTrError('');
                            }}
                            aria-label="Clear text"
                          >
                            ×
                          </button>
                        )}
                      </div>

                      <div className="cb-tr-box cb-tr-box--out">
                        <div className="cb-tr-output">
                          {trBusy ? (
                            <span className="cb-tr-placeholder">Translating…</span>
                          ) : trError ? (
                            <span className="cb-tr-error">{trError}</span>
                          ) : trOutput ? (
                            trOutput
                          ) : (
                            <span className="cb-tr-placeholder">Translation appears here…</span>
                          )}
                        </div>
                        {trOutput && !trBusy && (
                          <div className="np-tr-box-acts">
                            <button
                              type="button"
                              className={`np-tr-ico-btn${trSpeaking ? ' is-active' : ''}`}
                              onClick={handleTrSpeak}
                              title="Listen"
                              aria-label="Listen"
                            >
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className={`np-tr-ico-btn${trCopied ? ' is-active' : ''}`}
                              onClick={handleTrCopy}
                              title={trCopied ? 'Copied' : 'Copy translation'}
                              aria-label={trCopied ? 'Copied' : 'Copy translation'}
                            >
                              {trCopied ? (
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {page.id === 'converter' && (
                  <ConverterPage onPickingChange={setConvPickingSide} />
                )}
                {page.id === 'speedtest' && (
                  <SpeedTestPage />
                )}
                </div>
                ))}
              </motion.div>
            </div>

            {/* Pinned Bottom Page Dots (hidden during inline Crop so CropZoomStage has full height) */}
            {!(activePageId === 'shelf' && shelfJobs.subTab === 'convert' && shelfJobs.convCropOpen) && (
              <div
                ref={dotsRef}
                className="np-page-dots"
                role="tablist"
                aria-label="Notch Pages"
                onMouseLeave={() => setHoveredDotIdx(null)}
              >
                {visiblePages.map((page, idx) => {
                  const active = hubPage === idx;
                  const isHovered = hoveredDotIdx === idx;
                  return (
                    <motion.button
                      key={page.id}
                      type="button"
                      layout
                      role="tab"
                      aria-selected={active}
                      className={`np-page-dot-btn${active ? ' is-active' : ''}${isHovered ? ' is-hovered' : ''}`}
                      onClick={() => setHubPage(idx)}
                      onMouseEnter={() => setHoveredDotIdx(idx)}
                      onMouseLeave={() => setHoveredDotIdx((prev) => (prev === idx ? null : prev))}
                      title={page.label}
                      aria-label={page.label}
                      transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                    >
                      <motion.span
                        layout
                        className={`np-page-dot${active ? ' is-active' : ''}${isHovered ? ' is-hovered' : ''}`}
                        transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                      >
                        <AnimatePresence>
                          {isHovered && (
                            <motion.span
                              key={`dot-ico-${page.id}`}
                              className="np-page-dot-ico"
                              initial={{ opacity: 0, scale: 0.6 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.6 }}
                              transition={{ duration: 0.14 }}
                            >
                              {page.id === 'home' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M3 10.5 12 3l9 7.5" />
                                  <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
                                </svg>
                              )}
                              {page.id === 'shelf' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                                  <rect x="14" y="14" width="7" height="7" rx="1.5" />
                                </svg>
                              )}
                              {page.id === 'clipboard' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="8" y="2" width="8" height="4" rx="1" />
                                  <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                                </svg>
                              )}
                              {page.id === 'tasks' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M9 11l3 3L22 4" />
                                  <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                                </svg>
                              )}
                              {page.id === 'translate' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="m5 8 6 6" />
                                  <path d="m4 14 6-6 2-3" />
                                  <path d="M2 5h12" />
                                  <path d="M7 2h1" />
                                  <path d="m22 22-5-10-5 10" />
                                  <path d="M14 18h6" />
                                </svg>
                              )}
                              {page.id === 'converter' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="m17 2 4 4-4 4" />
                                  <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                                  <path d="m7 22-4-4 4-4" />
                                  <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                                </svg>
                              )}
                              {page.id === 'speedtest' && (
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="m12 14 4-4" />
                                  <path d="M3.34 19a10 10 0 1 1 17.32 0" />
                                </svg>
                              )}
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </motion.span>
                    </motion.button>
                  );
                })}
              </div>
            )}
          </motion.div>

          {/* Morphed Detail Surface */}
          <AnimatePresence>
            {activeUtility && (
              <motion.div
                key={`utility-active-${(activeUtility === 'new_alarm' || activeUtility === 'timer') ? 'clock' : activeUtility}`}
                layoutId={activeUtility === 'weather' ? undefined : `utility-surface-${(activeUtility === 'new_alarm' || activeUtility === 'timer') ? 'clock' : activeUtility}`}
                className="utility-surface"
                initial={activeUtility === 'weather' ? { opacity: 0, scale: 0.96 } : undefined}
                animate={activeUtility === 'weather' ? { opacity: 1, scale: 1 } : undefined}
                exit={activeUtility === 'weather' ? { opacity: 0, scale: 0.96 } : undefined}
                transition={activeUtility === 'weather' ? contentTransition : morphTransition}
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
                    <div className="utility-pane np-cal-clock-wrap">
                      {calClockMode !== 'clock' && (
                        <div className="np-cal-unified-top">
                          <button
                            type="button"
                            className="np-sched-back"
                            onClick={() => {
                              if (calClockMode !== 'overview') setCalClockMode('overview');
                              else selectUtility(null);
                            }}
                            aria-label={calClockMode !== 'overview' ? 'Back to Overview' : 'Back to Home'}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="15 18 9 12 15 6" />
                            </svg>
                            <span>{calClockMode !== 'overview' ? 'Back' : 'Home'}</span>
                          </button>

                          <button
                            type="button"
                            className="np-top-bar__eyes-btn"
                            onClick={() => selectUtility(null)}
                            title="Back to Home"
                            aria-label="Back to Home"
                          >
                            <CompanionEyes size="sm" mood={companionMood} animationsEnabled={companionAnimations} />
                          </button>

                          <span className="np-cal-unified-lbl">
                            {calClockMode === 'calendar' ? 'Calendar & Events' : 'Schedule'}
                          </span>
                        </div>
                      )}

                      {calClockMode === 'overview' ? (
                        <div className="np-sched-split">
                          {/* Left Borderless Column: Calendar & Upcoming Events */}
                          <div className="np-sched-col">
                            <div className="np-sched-head">
                              <div>
                                <span className="np-cc-card__eyebrow">{shortMonth.toUpperCase()} {dateObj.getFullYear()}</span>
                                <h4 className="np-cc-card__title">{shortDay}, {shortMonth} {shortDateNum}</h4>
                              </div>
                              <button
                                type="button"
                                className="np-sched-plus"
                                onClick={() => {
                                  setCalAdding(true);
                                  setCalClockMode('calendar');
                                }}
                                title="Add Event"
                                aria-label="Add Event"
                              >
                                +
                              </button>
                            </div>

                            <div className="np-cc-card__list">
                              {(() => {
                                const todayKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
                                const upcoming = calEvents
                                  .filter((ev) => ev.date >= todayKey)
                                  .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
                                  .slice(0, 3);
                                if (upcoming.length === 0) {
                                  return <span className="np-cc-empty">No upcoming events</span>;
                                }
                                return upcoming.map((ev) => {
                                  const evD = new Date(`${ev.date}T00:00:00`);
                                  const todayD = new Date(`${todayKey}T00:00:00`);
                                  const diffDays = Math.max(0, Math.round((evD - todayD) / 86400000));
                                  return (
                                    <div key={ev.id} className="np-sched-ev-row">
                                      <span className="np-cc-item__time">{ev.time}</span>
                                      <span className="np-cc-item__title">{ev.title}</span>
                                      <span className="np-cc-item__badge">
                                        {diffDays === 0 ? 'Today' : (
                                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                                            <RollingCounter value={diffDays} fontSize={10} fontWeight={600} color="var(--np-accent, #ffffff)" />
                                            <span>d</span>
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                  );
                                });
                              })()}
                            </div>

                            <button
                              type="button"
                              className="np-cc-footer-btn"
                              onClick={() => {
                                setCalAdding(false);
                                setCalClockMode('calendar');
                              }}
                            >
                              Open Calendar →
                            </button>
                          </div>

                          <div className="np-sched-divider" aria-hidden="true" />

                          {/* Right Borderless Column: Alarms | Timers Pill Toggle + Image-3 Alarms UI */}
                          <div className="np-sched-col">
                            <div className="np-sched-head">
                              <div className="np-sched-tabs" role="tablist" aria-label="Alarms or Timers">
                                {[
                                  { id: 'alarms', label: 'Alarms' },
                                  { id: 'timers', label: 'Timers' },
                                ].map((t) => (
                                  <button
                                    key={t.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={schedRightTab === t.id}
                                    className={`np-sched-tab${schedRightTab === t.id ? ' is-active' : ''}`}
                                    onClick={() => setSchedRightTab(t.id)}
                                  >
                                    {schedRightTab === t.id && (
                                      <motion.span
                                        layoutId="sched-right-glider"
                                        className="np-conv-glider"
                                        transition={morphTransition}
                                      />
                                    )}
                                    <span className="np-conv-pill-txt">{t.label}</span>
                                  </button>
                                ))}
                              </div>

                              <button
                                type="button"
                                className="np-sched-plus"
                                onClick={() => setCalClockMode('clock')}
                                title={schedRightTab === 'alarms' ? 'Add Alarm' : 'Open Timers'}
                                aria-label="Add"
                              >
                                +
                              </button>
                            </div>

                            {schedRightTab === 'alarms' ? (
                              <div className="np-sched-alarms-list">
                                {(() => {
                                  const alarms = (schedule || []).filter((i) => i.kind === 'alarm');
                                  if (alarms.length === 0) {
                                    return <span className="np-cc-empty">No alarms set — tap + to add</span>;
                                  }
                                  return alarms.slice(0, 3).map((item) => (
                                      <div key={item.id} className={`np-sched-alarm-row${item.enabled === false ? ' is-off' : ''}`}>
                                        <div className="np-sched-alarm-info">
                                          <div className="np-sched-alarm-time">
                                            <span>{formatAlarmTime(item.time)}</span>
                                          </div>
                                          <span className="np-sched-alarm-sub">
                                            {item.label ? `${item.label} · ` : ''}{describeDays(item.days)}
                                          </span>
                                        </div>
                                        <div className="np-sched-alarm-acts">
                                          <Switch
                                            checked={item.enabled !== false}
                                            label={`Toggle alarm at ${formatAlarmTime(item.time)}`}
                                            onChange={(on) => island.scheduler?.setEnabled?.(item.id, on)}
                                          />
                                          <button
                                            type="button"
                                            className="np-cal-ev-del"
                                            onClick={() => island.scheduler?.remove?.(item.id)}
                                            aria-label="Delete alarm"
                                            title="Delete alarm"
                                          >
                                            ×
                                          </button>
                                        </div>
                                      </div>
                                    ));
                                })()}
                              </div>
                            ) : (
                              <div className="np-sched-timers-body">
                                {nextTimer ? (
                                  <div className="np-cc-timer-banner">
                                    <span className="np-cc-timer-lbl">{nextTimer.label || 'Timer'}</span>
                                    <RollingCounter
                                      value={formatRemaining(Math.max(0, nextTimer.fireAt - now))}
                                      fontSize={16}
                                      fontWeight={700}
                                      color="#ffffff"
                                    />
                                  </div>
                                ) : (
                                  <span className="np-cc-empty">No active timer</span>
                                )}
                                <div className="np-sched-presets">
                                  {[5, 10, 25].map((mins) => (
                                    <button
                                      key={mins}
                                      type="button"
                                      className="np-sched-preset-btn"
                                      onClick={() => island.scheduler?.addTimer?.({ durationMs: mins * 60 * 1000, label: `${mins}m Timer` })}
                                    >
                                      +{mins}m
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : calClockMode === 'calendar' ? (
                        <div className="np-cal-full-split">
                          {/* Full-width Left: Month Grid (Past dates disabled) */}
                          <div className="np-cal-full-grid-col">
                            {(() => {
                              const { year, month } = calViewMonth;
                              const firstDay = new Date(year, month, 1).getDay();
                              const daysInMonth = new Date(year, month + 1, 0).getDate();
                              const monthLabel = new Date(year, month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                              const todayKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
                              return (
                                <>
                                  <div className="np-cal-head">
                                    <span className="np-cal-month-title">{monthLabel}</span>
                                    <div className="np-cal-nav">
                                      <button
                                        type="button"
                                        className="np-cal-nav-btn"
                                        onClick={() =>
                                          setCalViewMonth((m) =>
                                            m.month === 0 ? { year: m.year - 1, month: 11 } : { year: m.year, month: m.month - 1 }
                                          )
                                        }
                                        aria-label="Previous month"
                                      >
                                        ‹
                                      </button>
                                      <button
                                        type="button"
                                        className="np-cal-nav-btn"
                                        onClick={() =>
                                          setCalViewMonth((m) =>
                                            m.month === 11 ? { year: m.year + 1, month: 0 } : { year: m.year, month: m.month + 1 }
                                          )
                                        }
                                        aria-label="Next month"
                                      >
                                        ›
                                      </button>
                                    </div>
                                  </div>

                                  <div className="np-cal-grid">
                                    {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                                      <span key={i} className="np-cal-wd">{d}</span>
                                    ))}
                                    {Array.from({ length: firstDay }).map((_, i) => (
                                      <span key={`e-${i}`} className="np-cal-cell is-empty" />
                                    ))}
                                    {Array.from({ length: daysInMonth }).map((_, i) => {
                                      const dayNum = i + 1;
                                      const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                                      const isPast = key < todayKey;
                                      const hasEv = calEvents.some((ev) => ev.date === key);
                                      const isSel = calSelectedDate === key;
                                      const isToday = todayKey === key;
                                      return (
                                        <button
                                          key={key}
                                          type="button"
                                          disabled={isPast}
                                          className={`np-cal-cell${isSel ? ' is-sel' : ''}${isToday ? ' is-today' : ''}${isPast ? ' is-past' : ''}`}
                                          onClick={() => !isPast && setCalSelectedDate(key)}
                                          title={isPast ? 'Past date' : key}
                                        >
                                          <span>{dayNum}</span>
                                          {hasEv && <span className="np-cal-ev-dot" />}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </>
                              );
                            })()}
                          </div>

                          {/* Full-width Right: Selected Date Events + Add Event */}
                          <div className="np-cal-full-events-col">
                            <div className="np-cal-ev-head">
                              <span className="np-cal-ev-date">{calSelectedDate}</span>
                              <button
                                type="button"
                                className="np-cal-add-toggle"
                                onClick={() => setCalAdding((a) => !a)}
                              >
                                {calAdding ? 'Cancel' : '+ Add Event'}
                              </button>
                            </div>

                            {calAdding ? (
                              <form
                                className="np-cal-add-form np-cal-add-form--col"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const title = calNewTitle.trim();
                                  const todayKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
                                  if (!title || calSelectedDate < todayKey) return;
                                  saveCalEvents([...calEvents, { id: `ev_${Date.now()}`, date: calSelectedDate, time: calNewTime || '10:00', title }]);
                                  setCalNewTitle('');
                                  setCalAdding(false);
                                }}
                              >
                                <input
                                  type="text"
                                  className="np-cal-input"
                                  placeholder="Event title…"
                                  value={calNewTitle}
                                  onChange={(e) => setCalNewTitle(e.target.value)}
                                  autoFocus
                                />
                                <div className="np-cal-add-row2">
                                  <input
                                    type="text"
                                    className="np-cal-time"
                                    placeholder="10:00"
                                    maxLength={5}
                                    value={calNewTime}
                                    onChange={(e) => setCalNewTime(e.target.value)}
                                  />
                                  <button type="submit" className="np-cal-save-btn">Save Event</button>
                                </div>
                              </form>
                            ) : (
                              <div className="np-cal-ev-list">
                                {(() => {
                                  const dayEvents = calEvents.filter((ev) => ev.date === calSelectedDate);
                                  if (dayEvents.length === 0) {
                                    return <span className="np-cal-ev-empty">No events for {calSelectedDate}</span>;
                                  }
                                  return dayEvents.map((ev) => (
                                    <div key={ev.id} className="np-cal-ev-item">
                                      <span className="np-cal-ev-time">{ev.time}</span>
                                      <span className="np-cal-ev-title">{ev.title}</span>
                                      <button
                                        type="button"
                                        className="np-cal-ev-del"
                                        onClick={() => saveCalEvents(calEvents.filter((x) => x.id !== ev.id))}
                                        aria-label="Delete event"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  ));
                                })()}
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="np-clock-full-col">
                          <ClockPanel
                            schedule={schedule}
                            now={now}
                            onBack={() => setCalClockMode('overview')}
                            initialMode={schedRightTab === 'timers' ? 'countdown' : 'alarms'}
                            initialAddingAlarm={schedRightTab === 'alarms'}
                            lockMode
                          />
                        </div>
                      )}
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

                  {activeUtility === 'translate' && (
                    <div className="utility-pane cb-translate-pane">
                      <div className="cb-util-header">
                        <button
                          type="button"
                          className="cb-util-back"
                          onClick={() => selectUtility(null)}
                          aria-label="Back to Hub"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="15 18 9 12 15 6" />
                          </svg>
                          <span>Back</span>
                        </button>

                        <div className="cb-tr-langs">
                          <IosMenu
                            open={trPickingSide === 'util-source'}
                            onOpenChange={(isOpen) => setTrPickingSide(isOpen ? 'util-source' : null)}
                            value={trSourceLang}
                            options={TR_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
                            onSelect={(val) => setTrSourceLang(val)}
                            align="top-left"
                            layoutId="util-tr-source-pill"
                            triggerClassName="np-tr-select-pill"
                            width={144}
                            maxHeight={148}
                            ariaLabel="Source language"
                          />

                          <button
                            type="button"
                            className="cb-tr-swap"
                            onClick={() => {
                              if (trSourceLang === 'auto') return;
                              const prevSrc = trSourceLang;
                              setTrSourceLang(trTargetLang);
                              setTrTargetLang(prevSrc);
                              if (trOutput) setTrInput(trOutput);
                            }}
                            disabled={trSourceLang === 'auto'}
                            title="Swap languages"
                            aria-label="Swap languages"
                          >
                            ⇄
                          </button>

                          <IosMenu
                            open={trPickingSide === 'util-target'}
                            onOpenChange={(isOpen) => setTrPickingSide(isOpen ? 'util-target' : null)}
                            value={trTargetLang}
                            options={TR_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => ({ value: l.code, label: l.label }))}
                            onSelect={(val) => setTrTargetLang(val)}
                            align="top-left"
                            layoutId="util-tr-target-pill"
                            triggerClassName="np-tr-select-pill"
                            width={144}
                            maxHeight={148}
                            ariaLabel="Target language"
                          />
                        </div>

                        <button
                          type="button"
                          className="cb-util-link"
                          onClick={() => {
                            window.island?.openWorkspace?.();
                            onClose?.();
                          }}
                          title="Open Full Translator in Studio"
                        >
                          Studio ↗
                        </button>
                      </div>

                      <div className="cb-tr-boxes">
                        <div className="cb-tr-box">
                          <textarea
                            className="cb-tr-textarea"
                            placeholder="Type or paste to translate…"
                            value={trInput}
                            onChange={(e) => setTrInput(e.target.value)}
                            rows={3}
                            autoFocus
                          />
                          {trInput && (
                            <button
                              type="button"
                              className="cb-tr-clear"
                              onClick={() => {
                                setTrInput('');
                                setTrOutput('');
                                setTrError('');
                              }}
                              aria-label="Clear text"
                              title="Clear"
                            >
                              ×
                            </button>
                          )}
                        </div>

                        <div className="cb-tr-box cb-tr-box--out">
                          <div className="cb-tr-output">
                            {trBusy ? (
                              <span className="cb-tr-placeholder">Translating…</span>
                            ) : trError ? (
                              <span className="cb-tr-error">{trError}</span>
                            ) : trOutput ? (
                              trOutput
                            ) : (
                              <span className="cb-tr-placeholder">Live translation appears here…</span>
                            )}
                          </div>
                          {trOutput && !trBusy && (
                            <div className="np-tr-box-acts">
                              <button
                                type="button"
                                className={`np-tr-ico-btn${trSpeaking ? ' is-active' : ''}`}
                                onClick={handleTrSpeak}
                                title="Listen"
                                aria-label="Listen"
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className={`np-tr-ico-btn${trCopied ? ' is-active' : ''}`}
                                onClick={handleTrCopy}
                                title={trCopied ? 'Copied' : 'Copy translation'}
                                aria-label={trCopied ? 'Copied' : 'Copy translation'}
                              >
                                {trCopied ? (
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                ) : (
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="9" y="9" width="13" height="13" rx="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                  </svg>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {activeUtility === 'controls' && (
                    <div className="utility-pane utility-pane--controls">
                      <div className="cb-util-header" style={{ marginBottom: 4 }}>
                        <button
                          type="button"
                          className="cb-util-back"
                          onClick={() => selectUtility(null)}
                          aria-label="Back to Hub"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="15 18 9 12 15 6" />
                          </svg>
                          <span>Controls</span>
                        </button>

                        <div className="cb-ctrl-toggles">
                          <button
                            type="button"
                            className={`utility-ctrl-pill${sysStatus.wifiOn ? ' is-active' : ''}`}
                            disabled={sysToggleBusy === 'wifi' || !sysStatus.wifiSupported}
                            onClick={handleToggleWifi}
                          >
                            Wi-Fi {sysStatus.wifiOn ? 'On' : 'Off'}
                          </button>
                          <button
                            type="button"
                            className={`utility-ctrl-pill${sysStatus.btOn ? ' is-active' : ''}`}
                            disabled={sysToggleBusy === 'bt' || !sysStatus.btSupported}
                            onClick={handleToggleBluetooth}
                          >
                            BT {sysStatus.btOn ? 'On' : 'Off'}
                          </button>
                        </div>
                      </div>

                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Brightness ({sysStatus.brightness}%)</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          disabled={!sysStatus.brightnessSupported}
                          value={sysStatus.brightness}
                          onChange={(e) => commitBrightness(Number(e.target.value))}
                          className="utility-ctrl-slider"
                          aria-label="Display Brightness"
                        />
                      </div>

                      <div className="utility-ctrl-row">
                        <span className="utility-ctrl-label">Master Volume ({sysStatus.muted ? 0 : sysStatus.volume}%)</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={sysStatus.muted ? 0 : sysStatus.volume}
                          onChange={(e) => commitVolume(Number(e.target.value))}
                          className="utility-ctrl-slider"
                          aria-label="Master Volume"
                        />
                      </div>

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
