import { useEffect, useMemo, useRef, useState } from 'react';
import Titlebar from '../common/Titlebar';
import { useThemeMode } from '../common/useThemeMode';
import { useWindowState } from '../common/useWindowState';
import { getIdleNotchPrefs, setIdleNotchPrefs, IDLE_PRESETS, IDLE_WIDGET_OPTIONS } from '../../lib/idle-prefs';
import { Icon } from '../icons';
import AuraStudio from './AuraStudio';
import IdleWidget from '../IdleWidget';
import CompanionEyes from '../CompanionEyes';
import { computeNotchDimensions } from '../../lib/notch-state';
import {
  DEFAULT_NOTCH_PAGES,
  DEFAULT_SMART_STACK,
  loadNotchPagesPrefs,
  saveNotchPagesPrefs,
  loadSmartStackPrefs,
  saveSmartStackPrefs,
} from '../../lib/island-layout-prefs';
import { playPowerSound } from '../../lib/audio/power-chime';
import '../common/quiet-glass.css';
import './settings-window.css';

const NAV_GROUPS = [
  {
    id: 'core',
    label: 'CORE',
    items: [
      { id: 'general', label: 'General', icon: Icon.Home },
      { id: 'notch', label: 'Notch & Widgets', icon: Icon.Sliders },
      { id: 'battery', label: 'Battery & HUDs', icon: Icon.Zap || Icon.Sun },
    ],
  },
  {
    id: 'experience',
    label: 'EXPERIENCE',
    items: [
      { id: 'music', label: 'Music & Aura', icon: Icon.Music },
      { id: 'ai', label: 'AI & Voice', icon: Icon.Sparkles },
      { id: 'pet', label: 'Desktop Pet', icon: Icon.Paw },
    ],
  },
  {
    id: 'system',
    label: 'SYSTEM',
    items: [
      { id: 'storage', label: 'Storage & Cleaner', icon: Icon.Layers },
    ],
  },
];

const ALL_TABS = NAV_GROUPS.flatMap((g) => g.items.map((it) => ({ ...it, group: g.label })));

const NOTCH_PRESET_CARDS = [
  { id: IDLE_PRESETS.EYES_ONLY, label: 'Eyes Only', patch: { preset: IDLE_PRESETS.EYES_ONLY, leftWidget: 'none', rightWidget: 'none', showEyes: true } },
  { id: IDLE_PRESETS.EYES_CLOCK, label: 'Clock + Battery', patch: { preset: IDLE_PRESETS.EYES_CLOCK, leftWidget: 'clock', rightWidget: 'battery', showEyes: true } },
  { id: IDLE_PRESETS.CLOCK_WEATHER, label: 'Weather + Battery', patch: { preset: IDLE_PRESETS.CLOCK_WEATHER, leftWidget: 'weather', rightWidget: 'battery', showEyes: true } },
  { id: IDLE_PRESETS.EYES_WEATHER, label: 'Weather + Date', patch: { preset: IDLE_PRESETS.EYES_WEATHER, leftWidget: 'weather', rightWidget: 'date', showEyes: true } },
];

const LEGACY_TAB_MAP = {
  appearance: 'general',
  windows: 'general',
  about: 'general',
  advanced: 'general',
  aura: 'music',
  lyrics: 'music',
  voice: 'ai',
};

const SEARCH_INDEX = [
  { id: 'gen-appearance', title: 'Appearance Mode', description: 'Switch between Dark and Dynamic album-art tint', group: 'CORE', tabId: 'general', tabLabel: 'General', cardLabel: 'Appearance & Taskbar', keywords: 'theme dark dynamic color' },
  { id: 'gen-taskbar', title: 'Custom Glass Taskbar', description: 'Replace Windows taskbar with frosted Island bar', group: 'CORE', tabId: 'general', tabLabel: 'General', cardLabel: 'Appearance & Taskbar', keywords: 'taskbar bar dock hide native' },
  { id: 'gen-display', title: 'Notch Display Monitor', description: 'Choose which monitor hosts the Dynamic Island', group: 'CORE', tabId: 'general', tabLabel: 'General', cardLabel: 'Display & Diagnostics', keywords: 'monitor screen display primary' },
  { id: 'gen-diag', title: 'Export Diagnostics', description: 'Copy runtime state for troubleshooting', group: 'CORE', tabId: 'general', tabLabel: 'General', cardLabel: 'Display & Diagnostics', keywords: 'debug logs crash about version' },
  { id: 'notch-vis', title: 'Notch Visibility Mode', description: 'Always visible, Smart hide, or Peek lip', group: 'CORE', tabId: 'notch', tabLabel: 'Notch & Widgets', cardLabel: 'Visibility & Behavior', keywords: 'always smart peek hide' },
  { id: 'notch-eyes', title: 'Companion Eyes & Animations', description: 'Center eyes visibility and blinking reactions', group: 'CORE', tabId: 'notch', tabLabel: 'Notch & Widgets', cardLabel: 'Visibility & Behavior', keywords: 'eyes blink companion idle' },
  { id: 'notch-slots', title: 'Idle Left & Right Widgets', description: 'Weather, Clock, Battery, CPU, Tasks, Timer', group: 'CORE', tabId: 'notch', tabLabel: 'Notch & Widgets', cardLabel: 'Idle Widget Slots', keywords: 'weather clock cpu tasks preset' },
  { id: 'notch-order', title: 'Notch Pages & Smart Stack Order', description: 'Reorder or hide carousel pages and Home stack cards', group: 'CORE', tabId: 'notch', tabLabel: 'Notch & Widgets', cardLabel: 'Pages & Stack Order', keywords: 'shelf clipboard translate converter speed test' },
  { id: 'bat-health', title: 'Battery Status & Windows Usage', description: 'Live charge level and per-app Windows battery breakdown', group: 'CORE', tabId: 'battery', tabLabel: 'Battery & HUDs', cardLabel: 'Battery Overview', keywords: 'battery usage apps drain health' },
  { id: 'bat-pct', title: 'Show Battery Percentage', description: 'Display battery % inside the resting Notch battery icon', group: 'CORE', tabId: 'battery', tabLabel: 'Battery & HUDs', cardLabel: 'HUD Indicators', keywords: 'battery percentage inside capsule' },
  { id: 'bat-osd-pct', title: 'Show Volume & Brightness %', description: 'Display numeric percentage beside the OSD slider', group: 'CORE', tabId: 'battery', tabLabel: 'Battery & HUDs', cardLabel: 'HUD Indicators', keywords: 'volume brightness osd hud percent' },
  { id: 'bat-mute', title: 'Mute Power Sounds', description: 'Silence Charging & Low Battery chimes', group: 'CORE', tabId: 'battery', tabLabel: 'Battery & HUDs', cardLabel: 'Power & Alert Sounds', keywords: 'mute silence chime' },
  { id: 'bat-sounds', title: 'Charging & Low Battery Sounds', description: 'Upload custom .mp3, .wav, or .ogg alert sounds', group: 'CORE', tabId: 'battery', tabLabel: 'Battery & HUDs', cardLabel: 'Power & Alert Sounds', keywords: 'upload audio custom sound mp3 wav' },
  { id: 'music-src', title: 'Media Source Mode', description: 'Smart auto-detect or pin Spotify / YouTube Music', group: 'EXPERIENCE', tabId: 'music', tabLabel: 'Music & Aura', cardLabel: 'Media & Lyrics', keywords: 'spotify youtube music player' },
  { id: 'music-aura', title: 'Aura Studio Visualizers', description: 'Customize Crystal Ball, Light Rays, and Liquid Metaballs', group: 'EXPERIENCE', tabId: 'music', tabLabel: 'Music & Aura', cardLabel: 'Aura Studio', keywords: 'aura visualizer shader cinema' },
  { id: 'ai-shortcut', title: 'AI Shortcut Target', description: 'Choose Notch or Studio for Ctrl+Shift+Space', group: 'EXPERIENCE', tabId: 'ai', tabLabel: 'AI & Voice', cardLabel: 'AI Provider & Models', keywords: 'shortcut key groq gemini' },
  { id: 'ai-voice', title: 'Voice & Speech Engine', description: 'Configure Gemini Live, Groq Whisper, or Kokoro local TTS', group: 'EXPERIENCE', tabId: 'ai', tabLabel: 'AI & Voice', cardLabel: 'Voice & Speech', keywords: 'voice mic tts kokoro whisper' },
  { id: 'pet-enable', title: 'Enable Desktop Pet', description: 'Toggle the 3D desktop kitten companion', group: 'EXPERIENCE', tabId: 'pet', tabLabel: 'Desktop Pet', cardLabel: 'Companion Pet', keywords: 'cat dog pet 3d webgl' },
  { id: 'sys-drives', title: 'Drive & RAM Health', description: 'Live storage bars, reclaimable cache, and Smart Clean', group: 'SYSTEM', tabId: 'storage', tabLabel: 'Storage & Cleaner', cardLabel: 'Storage Overview', keywords: 'disk drive ram clean smart' },
  { id: 'sys-caches', title: 'Cache Cleaners & Large Files', description: 'Clear Chrome, Edge, Brave, Shader, Temp, and npm caches', group: 'SYSTEM', tabId: 'storage', tabLabel: 'Storage & Cleaner', cardLabel: 'Cache & Large Files', keywords: 'chrome edge brave temp dns recycle' },
];

export default function SettingsApp() {
  const [activeCategory, setActiveCategory] = useState(() => {
    try {
      const hash = window.location.hash || '';
      const qIdx = hash.indexOf('?');
      const queryStr = qIdx >= 0 ? hash.slice(qIdx + 1) : window.location.search;
      const params = new URLSearchParams(queryStr);
      const rawTab = params.get('tab') || params.get('category') || 'general';
      const mapped = LEGACY_TAB_MAP[rawTab] || rawTab;
      if (ALL_TABS.some((c) => c.id === mapped)) return mapped;
    } catch {}
    return 'general';
  });

  const [navHistory, setNavHistory] = useState(() => [activeCategory]);
  const [navIdx, setNavIdx] = useState(0);
  const [activeCardLabel, setActiveCardLabel] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState(null);
  const [updateNote, setUpdateNote] = useState('');
  const searchInputRef = useRef(null);
  const mainScrollRef = useRef(null);

  const [petVisible, setPetVisible] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [notchVisibility, setNotchVisibility] = useState('always');
  const [mediaSourceMode, setMediaSourceMode] = useState('smart');
  const [displayInfo, setDisplayInfo] = useState({ selectedDisplayId: null, displays: [] });
  const [idlePrefs, setIdlePrefsState] = useState(getIdleNotchPrefs);
  const [taskbarState, setTaskbarState] = useState({ barEnabled: false, hideNativeTaskbar: false });
  const [notchPages, setNotchPages] = useState(loadNotchPagesPrefs);
  const [smartStack, setSmartStack] = useState(loadSmartStackPrefs);
  const [cleanerScan, setCleanerScan] = useState({ loading: false, drives: [], ram: null, caches: {}, largeFiles: [] });
  const [cleanerBusyId, setCleanerBusyId] = useState(null);
  const [cleanerMsg, setCleanerMsg] = useState('');
  const [livePower, setLivePower] = useState({ percent: 85, isCharging: false });

  const [powerSounds, setPowerSounds] = useState(() => {
    try {
      return {
        muted: localStorage.getItem('island:power-sound-muted') === 'true',
        showOsdPercent: localStorage.getItem('island:show-osd-percent') === 'true',
        showBatteryPercent: localStorage.getItem('island:show-battery-percent') !== 'false',
        chargingUrl: localStorage.getItem('island:power-sound-charging-url') || '',
        chargingName: localStorage.getItem('island:power-sound-charging-name') || 'Default Chime',
        lowUrl: localStorage.getItem('island:power-sound-low-url') || '',
        lowName: localStorage.getItem('island:power-sound-low-name') || 'Default Chime',
      };
    } catch {
      return { muted: false, showOsdPercent: false, showBatteryPercent: true, chargingUrl: '', chargingName: 'Default Chime', lowUrl: '', lowName: 'Default Chime' };
    }
  });

  const [aiShortcutTarget, setAiShortcutTarget] = useState(() => localStorage.getItem('island_ai_shortcut_target') || 'notch');
  const [chatProvider, setChatProvider] = useState(() => localStorage.getItem('island_chat_provider') || 'groq');
  const [groqChatModel, setGroqChatModel] = useState(() => localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-20b');
  const [groqWhisperModel, setGroqWhisperModel] = useState(() => localStorage.getItem('island_groq_whisper_model') || 'whisper-large-v3-turbo');
  const [voiceEngine, setVoiceEngine] = useState(() => localStorage.getItem('island_voice_engine') || 'gemini');
  const [speechLanguage, setSpeechLanguage] = useState(() => localStorage.getItem('island_speech_language') || 'en');
  const [aiStatus, setAiStatus] = useState({ gemini: { hasKey: false }, groq: { hasKey: false, keySource: null, keyMasked: null } });
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [groqKeyFeedback, setGroqKeyFeedback] = useState(null);

  const { appearanceMode, setAppearanceMode, accentColor } = useThemeMode();
  const { isMaximized, isTransitioning, toggleMaximize } = useWindowState();

  const flashSaved = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const navigateTo = (tabId, cardLabel = '', settingId = null) => {
    const resolved = LEGACY_TAB_MAP[tabId] || tabId;
    setSearchQuery('');
    setActiveCardLabel(cardLabel);
    if (resolved !== activeCategory) {
      setActiveCategory(resolved);
      setNavHistory((prev) => {
        const sliced = prev.slice(0, navIdx + 1);
        const next = [...sliced, resolved];
        setNavIdx(next.length - 1);
        return next;
      });
    }
    if (settingId) {
      setTimeout(() => {
        const el = document.querySelector(`[data-setting-id="${settingId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setHighlightedId(settingId);
          setTimeout(() => setHighlightedId((cur) => (cur === settingId ? null : cur)), 1200);
        }
      }, 60);
    } else if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  };

  const goBack = () => {
    if (navIdx <= 0) return;
    const nextIdx = navIdx - 1;
    setNavIdx(nextIdx);
    setActiveCategory(navHistory[nextIdx]);
    setActiveCardLabel('');
    setSearchQuery('');
  };

  const goForward = () => {
    if (navIdx >= navHistory.length - 1) return;
    const nextIdx = navIdx + 1;
    setNavIdx(nextIdx);
    setActiveCategory(navHistory[nextIdx]);
    setActiveCardLabel('');
    setSearchQuery('');
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    window.island?.taskbar?.getState?.().then((s) => {
      if (s) setTaskbarState({ barEnabled: Boolean(s.barEnabled), hideNativeTaskbar: Boolean(s.hideNativeTaskbar) });
    }).catch(() => {});

    window.island?.power?.getStatus?.().then((st) => {
      if (st && typeof st.percent === 'number') setLivePower({ percent: st.percent, isCharging: Boolean(st.isCharging) });
    }).catch(() => {});

    if (window.island?.getPetVisible) {
      window.island.getPetVisible().then((v) => setPetVisible(Boolean(v))).catch(() => {});
    } else {
      setPetVisible(localStorage.getItem('island_pet_visible') === 'true');
    }
    window.island?.getNotchVisibilityMode?.().then((m) => { if (m) setNotchVisibility(m); }).catch(() => {});
    window.island?.media?.getSourceMode?.().then((m) => { if (m) setMediaSourceMode(m); }).catch(() => {});
    window.island?.getNotchDisplays?.().then((info) => { if (info) setDisplayInfo(info); }).catch(() => {});
    window.island?.ai?.getStatus?.().then((st) => { if (st) setAiStatus(st); }).catch(() => {});

    if (window.island?.on) {
      const unsubTab = window.island.on('settings:tab-change', (data) => {
        if (data?.tab) navigateTo(data.tab);
      });
      const unsubPet = window.island.on('pet:visibility-changed', (data) => {
        if (typeof data?.visible === 'boolean') setPetVisible(data.visible);
      });
      const unsubVis = window.island.on('notch:visibility-changed', (data) => {
        if (data?.mode) setNotchVisibility(data.mode);
      });
      const unsubMediaMode = window.island.on('media:source-mode-changed', (data) => {
        if (data?.mode) setMediaSourceMode(data.mode);
      });
      return () => {
        unsubTab?.();
        unsubPet?.();
        unsubVis?.();
        unsubMediaMode?.();
      };
    }
    return undefined;
  }, []);

  const runCleanerScan = async () => {
    if (!window.island?.cleaner?.scan) return;
    setCleanerScan((prev) => ({ ...prev, loading: true }));
    try {
      const res = await window.island.cleaner.scan();
      if (res?.ok) {
        setCleanerScan({
          loading: false,
          drives: res.drives || [],
          ram: res.ram || null,
          caches: res.caches || {},
          largeFiles: res.largeFiles || [],
        });
        return;
      }
    } catch {}
    setCleanerScan((prev) => ({ ...prev, loading: false }));
  };

  useEffect(() => {
    if (activeCategory === 'storage') runCleanerScan();
  }, [activeCategory]);

  const handleRunCleanup = async (actionId) => {
    if (!window.island?.cleaner?.run || cleanerBusyId) return;
    setCleanerBusyId(actionId);
    setCleanerMsg('');
    try {
      const res = await window.island.cleaner.run(actionId);
      setCleanerMsg(res?.message || (res?.ok ? 'Cleanup complete.' : 'Cleanup failed.'));
      await runCleanerScan();
    } catch (err) {
      setCleanerMsg(err?.message || 'Cleanup failed.');
    } finally {
      setCleanerBusyId(null);
    }
  };

  const handlePickPowerSound = async (kind) => {
    const res = await window.island?.power?.pickSound?.(kind);
    if (!res?.ok || !res.url) return;
    setPowerSounds((prev) => {
      const next = kind === 'charging'
        ? { ...prev, chargingUrl: res.url, chargingName: res.fileName }
        : { ...prev, lowUrl: res.url, lowName: res.fileName };
      try {
        localStorage.setItem(kind === 'charging' ? 'island:power-sound-charging-url' : 'island:power-sound-low-url', res.url);
        localStorage.setItem(kind === 'charging' ? 'island:power-sound-charging-name' : 'island:power-sound-low-name', res.fileName);
      } catch {}
      return next;
    });
    flashSaved();
  };

  const handleResetPowerSound = (kind) => {
    setPowerSounds((prev) => {
      const next = kind === 'charging'
        ? { ...prev, chargingUrl: '', chargingName: 'Default Chime' }
        : { ...prev, lowUrl: '', lowName: 'Default Chime' };
      try {
        localStorage.removeItem(kind === 'charging' ? 'island:power-sound-charging-url' : 'island:power-sound-low-url');
        localStorage.removeItem(kind === 'charging' ? 'island:power-sound-charging-name' : 'island:power-sound-low-name');
      } catch {}
      return next;
    });
    flashSaved();
  };

  const moveLayoutItem = (list, setList, saveFn, idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    const copy = [...list];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    setList(copy);
    saveFn(copy);
    flashSaved();
  };

  const toggleLayoutItem = (list, setList, saveFn, idx) => {
    const target = list[idx];
    if (!target || target.locked) return;
    const visibleCount = list.filter((i) => i.visible).length;
    if (target.visible && visibleCount <= 1) return;
    const copy = list.map((it, i) => (i === idx ? { ...it, visible: !it.visible } : it));
    setList(copy);
    saveFn(copy);
    flashSaved();
  };

  const handleUpdateIdlePrefs = (patch) => {
    const next = setIdleNotchPrefs(patch);
    setIdlePrefsState(next);
    flashSaved();
  };

  const handleSetPref = (key, setter, value) => {
    setter(value);
    try { localStorage.setItem(key, String(value)); } catch {}
    flashSaved();
  };

  const handleSaveGroqKey = async () => {
    const trimmed = groqKeyInput.trim();
    if (!trimmed || !window.island?.groq?.setKey) return;
    try {
      await window.island.groq.setKey({ key: trimmed });
      setGroqKeyInput('');
      setGroqKeyFeedback('Saved to Settings.');
      window.island?.ai?.getStatus?.().then((st) => st && setAiStatus(st)).catch(() => {});
      setTimeout(() => setGroqKeyFeedback(null), 2500);
    } catch {
      setGroqKeyFeedback('Failed to save key.');
    }
  };

  const handleClearGroqKey = async () => {
    if (!window.island?.groq?.clearKey) return;
    await window.island.groq.clearKey();
    setGroqKeyFeedback('Cleared saved key.');
    window.island?.ai?.getStatus?.().then((st) => st && setAiStatus(st)).catch(() => {});
    setTimeout(() => setGroqKeyFeedback(null), 2500);
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((item) =>
      `${item.title} ${item.description} ${item.tabLabel} ${item.cardLabel} ${item.keywords}`.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const activeTabMeta = ALL_TABS.find((t) => t.id === activeCategory) || ALL_TABS[0];
  const rowHighlightClass = (id) => (highlightedId === id ? ' is-highlighted' : '');

  return (
    <div className={`bento-settings qg-window${isMaximized ? ' is-maximized' : ''}${isTransitioning ? ' is-transitioning' : ''}`}>
      <Titlebar
        title="Settings"
        subtitle={activeTabMeta.label}
        onMaximizeToggle={toggleMaximize}
        isMaximized={isMaximized}
      />

      <div className="bento-shell">
        {/* Left Sidebar (236px fixed) */}
        <aside className="bento-sidebar">
          <div className="bento-search-wrap">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className="bento-search-ico">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              className="bento-search-input"
              placeholder="Search settings..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery ? (
              <button type="button" className="bento-search-clear" onClick={() => setSearchQuery('')} aria-label="Clear search">
                ×
              </button>
            ) : (
              <span className="bento-search-kbd">Ctrl+F</span>
            )}
          </div>

          <nav className="bento-nav" aria-label="Settings Categories">
            {NAV_GROUPS.map((grp) => (
              <div key={grp.id} className="bento-nav-group">
                <div className="bento-nav-group-lbl">{grp.label}</div>
                {grp.items.map((item) => {
                  const IconCmp = item.icon;
                  const active = !searchQuery && activeCategory === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`bento-nav-btn${active ? ' is-active' : ''}`}
                      onClick={() => navigateTo(item.id)}
                    >
                      {IconCmp && <IconCmp width={15} height={15} />}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="bento-sidebar-footer">
            <span>Island v1.4</span>
            <button
              type="button"
              className="bento-update-link"
              onClick={() => {
                setUpdateNote('Up to date');
                setTimeout(() => setUpdateNote(''), 2200);
              }}
            >
              {updateNote || 'Check for Updates'}
            </button>
          </div>
        </aside>

        {/* Right Main Content Pane */}
        <main className="bento-main" ref={mainScrollRef}>
          {/* Clickable Breadcrumb Bar + Back/Forward History */}
          <div className="bento-topbar">
            <div className="bento-history-btns">
              <button type="button" className="bento-hist-btn" disabled={navIdx <= 0} onClick={goBack} aria-label="Back">
                ‹
              </button>
              <button type="button" className="bento-hist-btn" disabled={navIdx >= navHistory.length - 1} onClick={goForward} aria-label="Forward">
                ›
              </button>
            </div>

            <div className="bento-breadcrumbs" aria-label="Breadcrumb">
              {searchQuery ? (
                <span className="bento-crumb is-current">Search: “{searchQuery}”</span>
              ) : (
                <>
                  <button type="button" className="bento-crumb" onClick={() => navigateTo(activeTabMeta.id)}>
                    {activeTabMeta.group}
                  </button>
                  <span className="bento-crumb-sep">›</span>
                  <button
                    type="button"
                    className={`bento-crumb${!activeCardLabel ? ' is-current' : ''}`}
                    onClick={() => navigateTo(activeTabMeta.id)}
                  >
                    {activeTabMeta.label}
                  </button>
                  {activeCardLabel && (
                    <>
                      <span className="bento-crumb-sep">›</span>
                      <span className="bento-crumb is-current">{activeCardLabel}</span>
                    </>
                  )}
                </>
              )}
            </div>

            {savedNotice && <span className="bento-saved-pill">Saved</span>}
          </div>

          <div className="bento-content">
            {searchQuery.trim() ? (
              <div className="bento-search-results">
                <h2 className="bento-page-title">Search Results</h2>
                <p className="bento-page-sub">{searchResults.length} matching settings</p>
                {searchResults.length === 0 ? (
                  <div className="bento-card" style={{ padding: 24, textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>
                    No settings match “{searchQuery}”.
                  </div>
                ) : (
                  <div className="bento-card">
                    {searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        className="bento-row bento-row--clickable"
                        onClick={() => navigateTo(res.tabId, res.cardLabel, res.id)}
                      >
                        <div className="bento-row__text">
                          <span className="bento-row__title">{res.title}</span>
                          <span className="bento-row__sub">{res.description}</span>
                        </div>
                        <span className="bento-crumb-badge">
                          {res.group} › {res.tabLabel} › {res.cardLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* 1. GENERAL */}
                {activeCategory === 'general' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">General</h2>
                    <p className="bento-page-sub">Appearance, custom glass taskbar, display routing, and diagnostics.</p>

                    <div className="bento-grid-2">
                      <div className="bento-card">
                        <div className="bento-card__head">Appearance &amp; Taskbar</div>
                        <div className={`bento-row${rowHighlightClass('gen-appearance')}`} data-setting-id="gen-appearance">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Appearance Mode</span>
                            <span className="bento-row__sub">Dark neutral or Dynamic album-art tint</span>
                          </div>
                          <div className="bento-seg">
                            {['dark', 'dynamic'].map((m) => (
                              <button
                                key={m}
                                type="button"
                                className={`bento-seg-btn${appearanceMode === m ? ' is-active' : ''}`}
                                onClick={() => { setAppearanceMode(m); flashSaved(); }}
                              >
                                {m === 'dark' ? 'Dark' : 'Dynamic'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className={`bento-row${rowHighlightClass('gen-taskbar')}`} data-setting-id="gen-taskbar">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Custom Glass Taskbar</span>
                            <span className="bento-row__sub">Use Island floating taskbar dock</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={taskbarState.barEnabled}
                            className={`ios-green-switch${taskbarState.barEnabled ? ' is-on' : ''}`}
                            onClick={async () => {
                              const next = !taskbarState.barEnabled;
                              setTaskbarState((p) => ({ ...p, barEnabled: next }));
                              await window.island?.taskbar?.setEnabled?.(next);
                              flashSaved();
                            }}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>

                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Hide Native Windows Taskbar</span>
                            <span className="bento-row__sub">Auto-hide standard Windows taskbar while active</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={taskbarState.hideNativeTaskbar}
                            className={`ios-green-switch${taskbarState.hideNativeTaskbar ? ' is-on' : ''}`}
                            onClick={async () => {
                              const next = !taskbarState.hideNativeTaskbar;
                              setTaskbarState((p) => ({ ...p, hideNativeTaskbar: next }));
                              await window.island?.taskbar?.setHideNative?.(next);
                              flashSaved();
                            }}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>
                      </div>

                      <div className="bento-card">
                        <div className="bento-card__head">Display &amp; Diagnostics</div>
                        <div className={`bento-row${rowHighlightClass('gen-display')}`} data-setting-id="gen-display">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Notch Display</span>
                            <span className="bento-row__sub">Monitor hosting the top Dynamic Island</span>
                          </div>
                          <select
                            className="bento-select"
                            value={displayInfo.selectedDisplayId ?? 'primary'}
                            onChange={(e) => {
                              const parsed = e.target.value === 'primary' ? null : Number(e.target.value);
                              setDisplayInfo((p) => ({ ...p, selectedDisplayId: parsed }));
                              window.island?.setNotchDisplay?.(parsed);
                              flashSaved();
                            }}
                          >
                            <option value="primary">Primary Display</option>
                            {(displayInfo.displays || []).map((d, i) => (
                              <option key={d.id} value={d.id}>Display {i + 1} ({d.bounds?.width}×{d.bounds?.height})</option>
                            ))}
                          </select>
                        </div>

                        <div className={`bento-row${rowHighlightClass('gen-diag')}`} data-setting-id="gen-diag">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Export Diagnostics</span>
                            <span className="bento-row__sub">Windows 11 • Electron 44.9 • DWM Acrylic</span>
                          </div>
                          <button
                            type="button"
                            className="bento-btn"
                            onClick={() => {
                              try {
                                navigator.clipboard?.writeText(JSON.stringify({ version: '1.4', appearanceMode, petVisible, os: 'Windows 11' }, null, 2));
                                setCopiedDiag(true);
                                setTimeout(() => setCopiedDiag(false), 1800);
                              } catch {}
                            }}
                          >
                            {copiedDiag ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 2. NOTCH & WIDGETS */}
                {activeCategory === 'notch' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">Notch &amp; Widgets</h2>
                    <p className="bento-page-sub">Live resting pill preview, visibility behavior, and carousel order.</p>

                    {/* Top Live Preview Card */}
                    <div className="bento-card bento-preview-card">
                      <div className="bento-preview-stage">
                        <div
                          className="idle-concept-notch idle-concept-notch--snug"
                          style={{
                            width: computeNotchDimensions({ notchState: 'compact', mode: 'idle', idlePrefs }).width,
                            height: computeNotchDimensions({ notchState: 'compact', mode: 'idle', idlePrefs }).height,
                            borderBottomLeftRadius: computeNotchDimensions({ notchState: 'compact', mode: 'idle', idlePrefs }).bottomRadius,
                            borderBottomRightRadius: computeNotchDimensions({ notchState: 'compact', mode: 'idle', idlePrefs }).bottomRadius,
                          }}
                        >
                          <div className="idle__slot idle__slot--left">
                            <IdleWidget type={idlePrefs.leftWidget || 'weather'} now={new Date()} weather={{ temp: 26, weatherCode: 0, isDay: true }} battery={{ level: livePower.percent, charging: livePower.isCharging }} />
                          </div>
                          {idlePrefs.showEyes !== false && (
                            <div className="idle__center-eyes">
                              <CompanionEyes mood="idle" size="md" animationsEnabled={idlePrefs.companionAnimations} />
                            </div>
                          )}
                          <div className="idle__slot idle__slot--right">
                            <IdleWidget type={idlePrefs.rightWidget || 'battery'} now={new Date()} weather={{ temp: 26, weatherCode: 0, isDay: true }} battery={{ level: livePower.percent, charging: livePower.isCharging }} />
                          </div>
                        </div>
                      </div>
                      <div className="bento-preview-presets">
                        {NOTCH_PRESET_CARDS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className={`bento-btn${idlePrefs.leftWidget === p.patch.leftWidget && idlePrefs.rightWidget === p.patch.rightWidget ? ' is-primary' : ''}`}
                            onClick={() => handleUpdateIdlePrefs(p.patch)}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="bento-grid-2">
                      <div className="bento-card">
                        <div className="bento-card__head">Visibility &amp; Slots</div>
                        <div className={`bento-row${rowHighlightClass('notch-vis')}`} data-setting-id="notch-vis">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Visibility Mode</span>
                            <span className="bento-row__sub">Control when the resting pill stays visible</span>
                          </div>
                          <div className="bento-seg">
                            {['always', 'smart', 'peek'].map((m) => (
                              <button
                                key={m}
                                type="button"
                                className={`bento-seg-btn${notchVisibility === m ? ' is-active' : ''}`}
                                onClick={() => {
                                  setNotchVisibility(m);
                                  window.island?.setNotchVisibilityMode?.(m);
                                  flashSaved();
                                }}
                              >
                                {m.charAt(0).toUpperCase() + m.slice(1)}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className={`bento-row${rowHighlightClass('notch-eyes')}`} data-setting-id="notch-eyes">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Companion Eyes</span>
                            <span className="bento-row__sub">Show expressive blinking eyes in center</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={idlePrefs.showEyes !== false}
                            className={`ios-green-switch${idlePrefs.showEyes !== false ? ' is-on' : ''}`}
                            onClick={() => handleUpdateIdlePrefs({ showEyes: idlePrefs.showEyes === false })}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>

                        <div className={`bento-row${rowHighlightClass('notch-slots')}`} data-setting-id="notch-slots">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Left &amp; Right Slots</span>
                            <span className="bento-row__sub">Choose idle pill widgets</span>
                          </div>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <select
                              className="bento-select"
                              value={idlePrefs.leftWidget || 'weather'}
                              onChange={(e) => handleUpdateIdlePrefs({ leftWidget: e.target.value })}
                            >
                              {IDLE_WIDGET_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                            <select
                              className="bento-select"
                              value={idlePrefs.rightWidget || 'battery'}
                              onChange={(e) => handleUpdateIdlePrefs({ rightWidget: e.target.value })}
                            >
                              {IDLE_WIDGET_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                          </div>
                        </div>
                      </div>

                      <div className={`bento-card${rowHighlightClass('notch-order')}`} data-setting-id="notch-order">
                        <div className="bento-card__head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span>Pages &amp; Stack Order</span>
                          <button
                            type="button"
                            className="bento-btn"
                            onClick={() => {
                              const p = DEFAULT_NOTCH_PAGES.map((d) => ({ ...d }));
                              const s = DEFAULT_SMART_STACK.map((d) => ({ ...d }));
                              setNotchPages(p);
                              setSmartStack(s);
                              saveNotchPagesPrefs(p);
                              saveSmartStackPrefs(s);
                              flashSaved();
                            }}
                          >
                            Reset
                          </button>
                        </div>
                        <div className="settings-order-cols" style={{ padding: '10px 14px 14px' }}>
                          <div className="settings-order-col">
                            <div className="settings-order-heading">Notch Pages</div>
                            {notchPages.map((item, idx) => (
                              <div key={item.id} className={`settings-order-row${item.visible ? '' : ' is-hidden'}`}>
                                <span className="settings-order-lbl">{item.label}</span>
                                <div className="settings-order-acts">
                                  <button type="button" className="settings-order-btn" disabled={idx === 0} onClick={() => moveLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx, -1)}>↑</button>
                                  <button type="button" className="settings-order-btn" disabled={idx === notchPages.length - 1} onClick={() => moveLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx, 1)}>↓</button>
                                  {!item.locked && (
                                    <button type="button" className={`settings-order-btn${item.visible ? ' is-on' : ''}`} onClick={() => toggleLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx)}>
                                      {item.visible ? 'On' : 'Off'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                          <div className="settings-order-col">
                            <div className="settings-order-heading">Home Smart Stack</div>
                            {smartStack.map((item, idx) => (
                              <div key={item.id} className={`settings-order-row${item.visible ? '' : ' is-hidden'}`}>
                                <span className="settings-order-lbl">{item.label}</span>
                                <div className="settings-order-acts">
                                  <button type="button" className="settings-order-btn" disabled={idx === 0} onClick={() => moveLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx, -1)}>↑</button>
                                  <button type="button" className="settings-order-btn" disabled={idx === smartStack.length - 1} onClick={() => moveLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx, 1)}>↓</button>
                                  <button type="button" className={`settings-order-btn${item.visible ? ' is-on' : ''}`} onClick={() => toggleLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx)}>
                                    {item.visible ? 'On' : 'Off'}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. BATTERY & HUDS */}
                {activeCategory === 'battery' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">Battery &amp; HUDs</h2>
                    <p className="bento-page-sub">Live battery status, iOS capsule percentage, OSD indicators, and custom chimes.</p>

                    {/* Top Live Battery Preview Card */}
                    <div className={`bento-card bento-preview-card${rowHighlightClass('bat-health')}`} data-setting-id="bat-health">
                      <div className="bento-bat-hero">
                        <div className="bento-bat-hero-left">
                          <span className="bento-bat-pct" style={{ color: livePower.isCharging ? '#30D158' : '#ffffff' }}>
                            {livePower.percent}%
                          </span>
                          <div className="bento-bat-meta">
                            <span className="bento-row__title">{livePower.isCharging ? 'Plugged In • Charging' : 'On Battery Power'}</span>
                            <span className="bento-row__sub">Notch capsule &amp; 20% / 10% low-battery alerts active</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="bento-btn"
                          onClick={() => window.island?.openExternal?.('ms-settings:batterysaver-usagedetails')}
                        >
                          Windows Battery Usage ↗
                        </button>
                      </div>
                    </div>

                    <div className="bento-grid-2">
                      <div className="bento-card">
                        <div className="bento-card__head">HUD Indicators</div>
                        <div className={`bento-row${rowHighlightClass('bat-pct')}`} data-setting-id="bat-pct">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Show Battery Percentage</span>
                            <span className="bento-row__sub">Display % inside the resting Notch battery icon</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={powerSounds.showBatteryPercent}
                            className={`ios-green-switch${powerSounds.showBatteryPercent ? ' is-on' : ''}`}
                            onClick={() => {
                              const nextVal = !powerSounds.showBatteryPercent;
                              setPowerSounds((p) => ({ ...p, showBatteryPercent: nextVal }));
                              try {
                                localStorage.setItem('island:show-battery-percent', String(nextVal));
                                window.dispatchEvent(new CustomEvent('island:osd-prefs-changed'));
                              } catch {}
                              flashSaved();
                            }}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>

                        <div className={`bento-row${rowHighlightClass('bat-osd-pct')}`} data-setting-id="bat-osd-pct">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Show Volume &amp; Brightness %</span>
                            <span className="bento-row__sub">Display numeric percentage beside the OSD slider</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={powerSounds.showOsdPercent}
                            className={`ios-green-switch${powerSounds.showOsdPercent ? ' is-on' : ''}`}
                            onClick={() => {
                              const nextVal = !powerSounds.showOsdPercent;
                              setPowerSounds((p) => ({ ...p, showOsdPercent: nextVal }));
                              try {
                                localStorage.setItem('island:show-osd-percent', String(nextVal));
                                window.dispatchEvent(new CustomEvent('island:osd-prefs-changed'));
                              } catch {}
                              flashSaved();
                            }}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>

                        <div className={`bento-row${rowHighlightClass('bat-mute')}`} data-setting-id="bat-mute">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Mute Power Sounds</span>
                            <span className="bento-row__sub">Silence Charging &amp; Low Battery chimes</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={powerSounds.muted}
                            className={`ios-green-switch${powerSounds.muted ? ' is-on' : ''}`}
                            onClick={() => {
                              const nextMuted = !powerSounds.muted;
                              setPowerSounds((p) => ({ ...p, muted: nextMuted }));
                              try { localStorage.setItem('island:power-sound-muted', String(nextMuted)); } catch {}
                              flashSaved();
                            }}
                          >
                            <span className="ios-green-switch__thumb" />
                          </button>
                        </div>
                      </div>

                      <div className={`bento-card${rowHighlightClass('bat-sounds')}`} data-setting-id="bat-sounds">
                        <div className="bento-card__head">Power &amp; Alert Sounds</div>
                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Charging Sound</span>
                            <span className="bento-row__sub">{powerSounds.chargingName}</span>
                          </div>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button type="button" className="bento-btn" onClick={() => playPowerSound('charging', powerSounds.chargingUrl, false)} title="Preview">▶</button>
                            <button type="button" className="bento-btn" onClick={() => handlePickPowerSound('charging')}>Upload</button>
                            {powerSounds.chargingUrl && <button type="button" className="bento-btn" onClick={() => handleResetPowerSound('charging')}>Reset</button>}
                          </div>
                        </div>

                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Low Battery Sound</span>
                            <span className="bento-row__sub">{powerSounds.lowName}</span>
                          </div>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button type="button" className="bento-btn" onClick={() => playPowerSound('low-battery', powerSounds.lowUrl, false)} title="Preview">▶</button>
                            <button type="button" className="bento-btn" onClick={() => handlePickPowerSound('low-battery')}>Upload</button>
                            {powerSounds.lowUrl && <button type="button" className="bento-btn" onClick={() => handleResetPowerSound('low-battery')}>Reset</button>}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 4. MUSIC & AURA */}
                {activeCategory === 'music' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">Music &amp; Aura</h2>
                    <p className="bento-page-sub">Playback source routing and Aura Studio visualizers.</p>

                    <div className="bento-card" style={{ marginBottom: 14 }}>
                      <div className="bento-card__head">Media &amp; Lyrics</div>
                      <div className={`bento-row${rowHighlightClass('music-src')}`} data-setting-id="music-src">
                        <div className="bento-row__text">
                          <span className="bento-row__title">Media Source Mode</span>
                          <span className="bento-row__sub">Auto-detect active player or prefer Spotify / YouTube Music</span>
                        </div>
                        <div className="bento-seg">
                          {['smart', 'spotify', 'ytmusic'].map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`bento-seg-btn${mediaSourceMode === m ? ' is-active' : ''}`}
                              onClick={() => {
                                setMediaSourceMode(m);
                                window.island?.media?.setSourceMode?.(m);
                                flashSaved();
                              }}
                            >
                              {m === 'smart' ? 'Smart' : m === 'spotify' ? 'Spotify' : 'YT Music'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className={rowHighlightClass('music-aura')} data-setting-id="music-aura">
                      <AuraStudio />
                    </div>
                  </div>
                )}

                {/* 5. AI & VOICE */}
                {activeCategory === 'ai' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">AI &amp; Voice</h2>
                    <p className="bento-page-sub">Shortcut routing, Groq/Gemini API keys, and speech engine.</p>

                    <div className="bento-grid-2">
                      <div className="bento-card">
                        <div className="bento-card__head">AI Provider &amp; Models</div>
                        <div className={`bento-row${rowHighlightClass('ai-shortcut')}`} data-setting-id="ai-shortcut">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Shortcut (Ctrl+Shift+Space)</span>
                            <span className="bento-row__sub">Open chat in Notch or Studio</span>
                          </div>
                          <div className="bento-seg">
                            {['notch', 'studio'].map((t) => (
                              <button key={t} type="button" className={`bento-seg-btn${aiShortcutTarget === t ? ' is-active' : ''}`} onClick={() => handleSetPref('island_ai_shortcut_target', setAiShortcutTarget, t)}>
                                {t === 'notch' ? 'Notch' : 'Studio'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Chat Provider</span>
                            <span className="bento-row__sub">Groq Llama/GPT-OSS or Google Gemini</span>
                          </div>
                          <div className="bento-seg">
                            {['groq', 'gemini'].map((p) => (
                              <button key={p} type="button" className={`bento-seg-btn${chatProvider === p ? ' is-active' : ''}`} onClick={() => handleSetPref('island_chat_provider', setChatProvider, p)}>
                                {p === 'groq' ? 'Groq' : 'Gemini'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Groq API Key</span>
                            <span className="bento-row__sub">{aiStatus.groq?.hasKey ? `Configured (${aiStatus.groq.keyMasked || 'saved'})` : 'Not configured'}</span>
                          </div>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <input
                              type="password"
                              className="bento-input"
                              placeholder="gsk_..."
                              value={groqKeyInput}
                              onChange={(e) => setGroqKeyInput(e.target.value)}
                            />
                            <button type="button" className="bento-btn is-primary" onClick={handleSaveGroqKey}>Save</button>
                            {aiStatus.groq?.hasKey && <button type="button" className="bento-btn" onClick={handleClearGroqKey}>Clear</button>}
                          </div>
                        </div>
                        {groqKeyFeedback && <div style={{ padding: '6px 14px', fontSize: 11, color: '#30D158' }}>{groqKeyFeedback}</div>}
                      </div>

                      <div className="bento-card">
                        <div className="bento-card__head">Voice &amp; Speech</div>
                        <div className={`bento-row${rowHighlightClass('ai-voice')}`} data-setting-id="ai-voice">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Voice Engine</span>
                            <span className="bento-row__sub">Gemini Live, Groq + Whisper, or Local Kokoro</span>
                          </div>
                          <div className="bento-seg">
                            {['gemini', 'groq', 'kokoro'].map((v) => (
                              <button key={v} type="button" className={`bento-seg-btn${voiceEngine === v ? ' is-active' : ''}`} onClick={() => handleSetPref('island_voice_engine', setVoiceEngine, v)}>
                                {v.charAt(0).toUpperCase() + v.slice(1)}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="bento-row">
                          <div className="bento-row__text">
                            <span className="bento-row__title">Groq Chat &amp; Whisper Model</span>
                            <span className="bento-row__sub">{groqChatModel} • {groqWhisperModel}</span>
                          </div>
                          <select className="bento-select" value={speechLanguage} onChange={(e) => handleSetPref('island_speech_language', setSpeechLanguage, e.target.value)}>
                            <option value="en">English</option>
                            <option value="hi">Hindi</option>
                            <option value="es">Spanish</option>
                            <option value="fr">French</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 6. DESKTOP PET */}
                {activeCategory === 'pet' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">Desktop Pet</h2>
                    <p className="bento-page-sub">Optional 3D kitten companion roaming your desktop.</p>

                    <div className="bento-card" style={{ maxWidth: 620 }}>
                      <div className="bento-card__head">Companion Pet</div>
                      <div className={`bento-row${rowHighlightClass('pet-enable')}`} data-setting-id="pet-enable">
                        <div className="bento-row__text">
                          <span className="bento-row__title">Enable Desktop Pet</span>
                          <span className="bento-row__sub">{petVisible ? 'WebGL process active' : 'Zero CPU/GPU background overhead when off'}</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={petVisible}
                          className={`ios-green-switch${petVisible ? ' is-on' : ''}`}
                          onClick={() => {
                            const next = !petVisible;
                            setPetVisible(next);
                            localStorage.setItem('island_pet_visible', String(next));
                            window.island?.setPetVisible?.(next);
                            flashSaved();
                          }}
                        >
                          <span className="ios-green-switch__thumb" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* 7. STORAGE & CLEANER */}
                {activeCategory === 'storage' && (
                  <div className="bento-page">
                    <h2 className="bento-page-title">Storage &amp; Cleaner</h2>
                    <p className="bento-page-sub">Visual drive &amp; RAM health, browser/shader caches, and large files spotlight.</p>

                    {(() => {
                      const totalReclaimable = Object.values(cleanerScan.caches || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
                      const reclaimStr = totalReclaimable >= 1024 ** 3
                        ? `${(totalReclaimable / (1024 ** 3)).toFixed(2)} GB`
                        : `${(totalReclaimable / (1024 * 1024)).toFixed(0)} MB`;
                      const mainDrive = cleanerScan.drives?.[0];
                      const mainPct = mainDrive && mainDrive.totalBytes > 0 ? Math.round((mainDrive.usedBytes / mainDrive.totalBytes) * 100) : 0;
                      const ramObj = cleanerScan.ram;
                      const ramPct = ramObj && ramObj.totalBytes > 0 ? Math.round((ramObj.usedBytes / ramObj.totalBytes) * 100) : 0;
                      const r = 18;
                      const circ = 2 * Math.PI * r;

                      return (
                        <div className="bento-grid-2">
                          <div className={`bento-card${rowHighlightClass('sys-drives')}`} data-setting-id="sys-drives" style={{ padding: 14 }}>
                            <div className="settings-cleaner-hero">
                              <div className="settings-cleaner-gauges">
                                {mainDrive && (
                                  <div className="settings-gauge-item">
                                    <svg width="46" height="46" viewBox="0 0 46 46" className="settings-gauge-svg">
                                      <circle cx="23" cy="23" r={r} className="settings-gauge-bg" />
                                      <circle cx="23" cy="23" r={r} className={`settings-gauge-fg${mainPct > 88 ? ' is-warn' : ''}`} strokeDasharray={circ} strokeDashoffset={circ * (1 - mainPct / 100)} />
                                    </svg>
                                    <div className="settings-gauge-meta">
                                      <span className="settings-gauge-val">{mainPct}%</span>
                                      <span className="settings-gauge-lbl">{mainDrive.id} Full</span>
                                    </div>
                                  </div>
                                )}
                                {ramObj && (
                                  <div className="settings-gauge-item">
                                    <svg width="46" height="46" viewBox="0 0 46 46" className="settings-gauge-svg">
                                      <circle cx="23" cy="23" r={r} className="settings-gauge-bg" />
                                      <circle cx="23" cy="23" r={r} className="settings-gauge-fg settings-gauge-fg--ram" strokeDasharray={circ} strokeDashoffset={circ * (1 - ramPct / 100)} />
                                    </svg>
                                    <div className="settings-gauge-meta">
                                      <span className="settings-gauge-val">{ramPct}%</span>
                                      <span className="settings-gauge-lbl">RAM ({(ramObj.usedBytes / (1024 ** 3)).toFixed(1)}/{(ramObj.totalBytes / (1024 ** 3)).toFixed(0)}G)</span>
                                    </div>
                                  </div>
                                )}
                              </div>
                              <div className="settings-cleaner-hero-right">
                                <div className="settings-reclaim-box">
                                  <span className="settings-reclaim-val">{reclaimStr}</span>
                                  <span className="settings-reclaim-lbl">Reclaimable</span>
                                </div>
                                <button type="button" className="settings-smart-clean-btn" disabled={Boolean(cleanerBusyId)} onClick={() => handleRunCleanup('smart_all')}>
                                  {cleanerBusyId === 'smart_all' ? 'Cleaning…' : 'Smart Clean'}
                                </button>
                                <button type="button" className="bento-btn" onClick={runCleanerScan} disabled={cleanerScan.loading}>
                                  {cleanerScan.loading ? '…' : 'Scan'}
                                </button>
                              </div>
                            </div>

                            {cleanerScan.drives.length > 0 && (
                              <>
                                <div className="settings-drives-grid">
                                  {cleanerScan.drives.map((drv, idx) => {
                                    const total = drv.totalBytes || 1;
                                    const junkBytes = idx === 0 ? Math.min(totalReclaimable, drv.usedBytes) : 0;
                                    const usedPct = (Math.max(0, drv.usedBytes - junkBytes) / total) * 100;
                                    const junkPct = (junkBytes / total) * 100;
                                    return (
                                      <div key={drv.id} className="settings-drive-card">
                                        <div className="settings-drive-head">
                                          <span className="settings-drive-name">{drv.id} {drv.label}</span>
                                          <span className="settings-drive-pct">{(drv.freeBytes / (1024 ** 3)).toFixed(1)} GB free / {(drv.totalBytes / (1024 ** 3)).toFixed(0)} GB</span>
                                        </div>
                                        <div className="settings-drive-bar settings-drive-bar--seg">
                                          <div className="settings-drive-seg is-used" style={{ width: `${usedPct.toFixed(2)}%` }} />
                                          {junkPct > 0.1 && <div className="settings-drive-seg is-junk" style={{ width: `${Math.max(1.2, junkPct).toFixed(2)}%` }} />}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                                <div className="settings-drive-legend">
                                  <span><i className="is-used" /> System &amp; Apps</span>
                                  <span><i className="is-junk" /> Reclaimable Cache</span>
                                  <span><i className="is-free" /> Free Space</span>
                                </div>
                              </>
                            )}

                            {cleanerScan.largeFiles?.length > 0 && (
                              <div className="settings-large-files">
                                <div className="settings-order-heading" style={{ marginTop: 8 }}>Large Files (&gt; 50 MB)</div>
                                {cleanerScan.largeFiles.map((lf) => (
                                  <div key={lf.path} className="settings-cleaner-row">
                                    <div className="settings-cleaner-info">
                                      <span className="settings-cleaner-title">{lf.name}</span>
                                      <code className="settings-cleaner-cmd">{lf.folder}</code>
                                    </div>
                                    <div className="settings-cleaner-acts">
                                      <span className="settings-cleaner-size">{(lf.sizeBytes / (1024 * 1024)).toFixed(0)} MB</span>
                                      <button type="button" className="bento-btn" onClick={() => window.island?.cleaner?.reveal?.(lf.path)}>Show</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className={rowHighlightClass('sys-caches')} data-setting-id="sys-caches" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div className="bento-card">
                              <div className="bento-card__head">Browser &amp; Shader Caches</div>
                              <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {[
                                  { id: 'chrome_cache', title: 'Chrome Web Cache', cmd: 'Chrome\\Cache_Data', bytes: cleanerScan.caches?.chrome_cache },
                                  { id: 'edge_cache', title: 'Edge Web Cache', cmd: 'Edge\\Cache_Data', bytes: cleanerScan.caches?.edge_cache },
                                  { id: 'brave_cache', title: 'Brave Web Cache', cmd: 'Brave\\Cache_Data', bytes: cleanerScan.caches?.brave_cache },
                                  { id: 'dx_cache', title: 'DirectX & GPU Shaders', cmd: 'D3DSCache + NVIDIA', bytes: cleanerScan.caches?.dx_cache },
                                ].map((act) => {
                                  const mb = typeof act.bytes === 'number' ? (act.bytes / (1024 * 1024)).toFixed(1) : null;
                                  const busy = cleanerBusyId === act.id;
                                  return (
                                    <div key={act.id} className="settings-cleaner-row">
                                      <div className="settings-cleaner-info">
                                        <span className="settings-cleaner-title">{act.title}</span>
                                        <code className="settings-cleaner-cmd">{act.cmd}</code>
                                      </div>
                                      <div className="settings-cleaner-acts">
                                        {mb !== null && <span className="settings-cleaner-size">{mb} MB</span>}
                                        <button type="button" className="bento-btn" disabled={Boolean(cleanerBusyId)} onClick={() => handleRunCleanup(act.id)}>
                                          {busy ? 'Running…' : 'Clean'}
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="bento-card">
                              <div className="bento-card__head">System &amp; Temp Tools</div>
                              <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {[
                                  { id: 'user_temp', title: 'User Temp Files', cmd: '%TEMP%', bytes: cleanerScan.caches?.user_temp },
                                  { id: 'win_temp', title: 'Windows Temp', cmd: 'C:\\Windows\\Temp', bytes: cleanerScan.caches?.win_temp },
                                  { id: 'thumb_cache', title: 'Thumbnail Cache', cmd: 'thumbcache_*.db', bytes: cleanerScan.caches?.thumb_cache },
                                  { id: 'npm_cache', title: 'npm Package Cache', cmd: '%LOCALAPPDATA%\\npm-cache', bytes: cleanerScan.caches?.npm_cache },
                                  { id: 'dns_flush', title: 'Flush DNS Cache', cmd: 'ipconfig /flushdns' },
                                  { id: 'recycle_bin', title: 'Empty Recycle Bin', cmd: 'Clear-RecycleBin -Force' },
                                  { id: 'disk_cleanup', title: 'Windows Disk Cleanup', cmd: 'cleanmgr.exe' },
                                ].map((act) => {
                                  const mb = typeof act.bytes === 'number' ? (act.bytes / (1024 * 1024)).toFixed(1) : null;
                                  const busy = cleanerBusyId === act.id;
                                  return (
                                    <div key={act.id} className="settings-cleaner-row">
                                      <div className="settings-cleaner-info">
                                        <span className="settings-cleaner-title">{act.title}</span>
                                        <code className="settings-cleaner-cmd">{act.cmd}</code>
                                      </div>
                                      <div className="settings-cleaner-acts">
                                        {mb !== null && <span className="settings-cleaner-size">{mb} MB</span>}
                                        <button type="button" className="bento-btn" disabled={Boolean(cleanerBusyId)} onClick={() => handleRunCleanup(act.id)}>
                                          {busy ? 'Running…' : 'Clean'}
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                            {cleanerMsg && <div className="settings-cleaner-msg">{cleanerMsg}</div>}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
