import { useEffect, useRef, useState } from 'react';
import Titlebar from '../common/Titlebar';
import { useThemeMode } from '../common/useThemeMode';
import { useWindowState } from '../common/useWindowState';
import { getIdleNotchPrefs, setIdleNotchPrefs, IDLE_PRESETS, IDLE_WIDGET_OPTIONS, IDLE_WIDGETS } from '../../lib/idle-prefs';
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

const CATEGORIES = [
  { id: 'general', label: 'General', icon: Icon.Home },
  { id: 'appearance', label: 'Appearance', icon: Icon.Sun },
  { id: 'notch', label: 'Notch & Visibility', icon: Icon.Sliders },
  { id: 'storage', label: 'Storage & Cleaner', icon: Icon.Layers, badge: 'New' },
  { id: 'aura', label: 'Aura Studio', icon: Icon.Sparkles, badge: 'New' },
  { id: 'windows', label: 'Windows', icon: Icon.Layers },
  { id: 'ai', label: 'AI & Models', icon: Icon.Sparkles },
  { id: 'voice', label: 'Voice & Audio', icon: Icon.Mic },
  { id: 'lyrics', label: 'Music & Lyrics', icon: Icon.Music, badge: 'In Hub' },
  { id: 'pet', label: 'Desktop Pet', icon: Icon.Paw },
  { id: 'advanced', label: 'Advanced', icon: Icon.Sliders },
  { id: 'about', label: 'About', icon: Icon.Clock },
];

/**
 * SettingsApp: Compact Desktop Preferences Window (Phase 1A.3).
 * 
 * 540×520 compact drill-down navigation:
 * - Category list with smooth transition into detail view
 * - Back navigation button for rapid, focused access
 * - Functional Appearance Mode with live swatch preview
 * - Functional Desktop Pet companion toggle
 * - Monochrome icons, no nested card clutter, high contrast
 */
function AppleDropdown({ value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const selectedOpt = options.find((o) => o.id === value) || options[0];
  const dropdownRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  return (
    <div className="apple-dropdown-container" ref={dropdownRef}>
      <button
        type="button"
        className={`apple-dropdown-btn${open ? ' is-open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="apple-dropdown-btn__label">{selectedOpt?.label || value}</span>
        <svg
          className={`apple-dropdown-btn__chevron${open ? ' is-open' : ''}`}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {open && (
        <div className="apple-dropdown-menu" role="listbox">
          {options.map((opt) => {
            const isSelected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                className={`apple-dropdown-item${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                role="option"
                aria-selected={isSelected}
              >
                <span className="apple-dropdown-item__text">{opt.label}</span>
                {isSelected && (
                  <svg
                    className="apple-dropdown-item__check"
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SettingsApp() {
  const [activeCategory, setActiveCategory] = useState(() => {
    try {
      const hash = window.location.hash || '';
      const queryStr = hash.includes('?') ? hash.split('?')[1] : '';
      const params = new URLSearchParams(queryStr);
      const initialTab = params.get('tab') || params.get('category');
      if (initialTab && CATEGORIES.some((c) => c.id === initialTab)) {
        return initialTab;
      }
    } catch {}
    return 'general';
  });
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
      return { muted: false, showOsdPercent: false, chargingUrl: '', chargingName: 'Default Chime', lowUrl: '', lowName: 'Default Chime' };
    }
  });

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

  const moveLayoutItem = (list, setList, saveFn, idx, dir) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    const copy = [...list];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    setList(copy);
    saveFn(copy);
  };

  const toggleLayoutItem = (list, setList, saveFn, idx) => {
    const target = list[idx];
    if (!target || target.locked) return;
    const visibleCount = list.filter((i) => i.visible).length;
    if (target.visible && visibleCount <= 1) return;
    const copy = list.map((it, i) => (i === idx ? { ...it, visible: !it.visible } : it));
    setList(copy);
    saveFn(copy);
  };

  useEffect(() => {
    window.island?.taskbar?.getState?.().then((s) => {
      if (s) setTaskbarState({ barEnabled: Boolean(s.barEnabled), hideNativeTaskbar: Boolean(s.hideNativeTaskbar) });
    }).catch(() => {});
  }, []);

  // AI & Voice preferences (persisted to localStorage + .env status)
  const [aiShortcutTarget, setAiShortcutTarget] = useState(() => localStorage.getItem('island_ai_shortcut_target') || 'notch');
  const [chatProvider, setChatProvider] = useState(() => localStorage.getItem('island_chat_provider') || 'groq');
  const [groqChatModel, setGroqChatModel] = useState(() => localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-20b');
  const [groqWhisperModel, setGroqWhisperModel] = useState(() => localStorage.getItem('island_groq_whisper_model') || 'whisper-large-v3-turbo');
  const [voiceEngine, setVoiceEngine] = useState(() => localStorage.getItem('island_voice_engine') || 'gemini');
  const [kokoroVoice, setKokoroVoice] = useState(() => localStorage.getItem('island_kokoro_voice') || 'af_heart');
  const [allowCloudFallback, setAllowCloudFallback] = useState(() => localStorage.getItem('island_voice_cloud_fallback') === 'true');
  const [speechLanguage, setSpeechLanguage] = useState(() => localStorage.getItem('island_speech_language') || 'en');
  const [aiStatus, setAiStatus] = useState({ gemini: { hasKey: false }, groq: { hasKey: false, keySource: null, keyMasked: null } });
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [groqKeyFeedback, setGroqKeyFeedback] = useState(null);

  const flashSaved = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleSetPref = (key, setter, value) => {
    setter(value);
    try { localStorage.setItem(key, String(value)); } catch {}
    flashSaved();
  };

  const refreshAiStatus = () => {
    window.island?.ai?.getStatus?.().then((st) => {
      if (st) setAiStatus(st);
    }).catch(() => {});
  };

  const handleSaveGroqKey = async () => {
    const trimmed = groqKeyInput.trim();
    if (!trimmed || !window.island?.groq?.setKey) return;
    try {
      await window.island.groq.setKey({ key: trimmed });
      setGroqKeyInput('');
      setGroqKeyFeedback('Saved to Settings.');
      refreshAiStatus();
      setTimeout(() => setGroqKeyFeedback(null), 2500);
    } catch {
      setGroqKeyFeedback('Failed to save key.');
    }
  };

  const handleClearGroqKey = async () => {
    if (!window.island?.groq?.clearKey) return;
    await window.island.groq.clearKey();
    setGroqKeyFeedback('Cleared saved key.');
    refreshAiStatus();
    setTimeout(() => setGroqKeyFeedback(null), 2500);
  };

  const handleUpdateIdlePrefs = (patch) => {
    const next = setIdleNotchPrefs(patch);
    setIdlePrefsState(next);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const {
    appearanceMode,
    setAppearanceMode,
    accentColor,
    isDynamic,
    hasAlbumColor,
    coverArtUrl,
    windowStyle,
  } = useThemeMode();

  const { isMaximized, isTransitioning, toggleMaximize } = useWindowState();

  // Load initial settings & handle IPC
  useEffect(() => {
    // 1. Check Pet Visibility
    if (window.island?.getPetVisible) {
      window.island.getPetVisible().then((v) => setPetVisible(Boolean(v))).catch(() => {});
    } else {
      setPetVisible(localStorage.getItem('island_pet_visible') === 'true');
    }

    // 2. Check Notch Visibility & Displays
    if (window.island?.getNotchVisibilityMode) {
      window.island.getNotchVisibilityMode().then((m) => {
        if (m) setNotchVisibility(m);
      }).catch(() => {});
    }
    if (window.island?.media?.getSourceMode) {
      window.island.media.getSourceMode().then((m) => {
        if (m) setMediaSourceMode(m);
      }).catch(() => {});
    }
    if (window.island?.getNotchDisplays) {
      window.island.getNotchDisplays().then((info) => {
        if (info) setDisplayInfo(info);
      }).catch(() => {});
    }
    refreshAiStatus();

    // 3. Listen to external tab-change requests, pet updates, and notch visibility via IPC
    if (window.island?.on) {
      const unsubTab = window.island.on('settings:tab-change', (data) => {
        if (data?.tab && CATEGORIES.some((c) => c.id === data.tab)) {
          setActiveCategory(data.tab);
        }
      });
      const unsubPet = window.island.on('pet:visibility-changed', (data) => {
        if (typeof data?.visible === 'boolean') {
          setPetVisible(data.visible);
        }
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

  const handleSelectNotchVisibility = (mode) => {
    setNotchVisibility(mode);
    if (window.island?.setNotchVisibilityMode) {
      window.island.setNotchVisibilityMode(mode);
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleSelectMediaSourceMode = (mode) => {
    setMediaSourceMode(mode);
    if (window.island?.media?.setSourceMode) {
      window.island.media.setSourceMode(mode);
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleSelectDisplay = (displayId) => {
    const parsed = displayId === 'primary' ? null : Number(displayId);
    setDisplayInfo((prev) => ({ ...prev, selectedDisplayId: parsed }));
    if (window.island?.setNotchDisplay) {
      window.island.setNotchDisplay(parsed);
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleTogglePet = () => {
    const next = !petVisible;
    setPetVisible(next);
    localStorage.setItem('island_pet_visible', String(next));
    if (window.island?.setPetVisible) {
      window.island.setPetVisible(next);
    }
  };

  const handleSelectAppearance = (mode) => {
    setAppearanceMode(mode);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const copyDiagnostics = () => {
    const diag = {
      app: 'Island AI Desktop',
      version: '0.1.0',
      appearanceMode,
      accentColor,
      petVisible,
      os: 'Windows 11 (x64)',
      electron: '44.9.0',
      time: new Date().toISOString(),
    };
    navigator.clipboard?.writeText(JSON.stringify(diag, null, 2));
    setCopiedDiag(true);
    setTimeout(() => setCopiedDiag(false), 1800);
  };

  const currentCat = CATEGORIES.find((c) => c.id === activeCategory);

  return (
    <div
      className={`quiet-glass-window settings-window${hasAlbumColor ? ' is-dynamic' : ''}${isMaximized ? ' is-maximized' : ''}${isTransitioning ? ' is-transitioning' : ''}`}
      style={windowStyle}
    >
      {coverArtUrl && (
        <div className="quiet-glass-ambient-art" aria-hidden="true">
          <img src={coverArtUrl} alt="" className="quiet-glass-ambient-art__img" />
          <div className="quiet-glass-ambient-art__overlay" />
        </div>
      )}
      <Titlebar
        title="Settings"
        subtitle={currentCat ? currentCat.label : ''}
        accentColor={accentColor}
        isDynamic={hasAlbumColor}
        isMaximized={isMaximized}
        onToggleMaximize={toggleMaximize}
      />

      <div className="settings-body settings-body--split">
        {/* Left Sidebar */}
        <aside className="settings-sidebar">
          <div className="settings-sidebar__list">
            {CATEGORIES.map((cat) => {
              const Glyph = cat.icon;
              const isActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`settings-sidebar__item${isActive ? ' is-active' : ''}${cat.id === 'aura' ? ' is-featured' : ''}`}
                  onClick={() => setActiveCategory(cat.id)}
                >
                  <span className="settings-sidebar__icon">
                    <Glyph width={15} height={15} />
                  </span>
                  <span className="settings-sidebar__label">{cat.label}</span>
                  {cat.badge && (
                    <span className={`settings-sidebar__badge${cat.id === 'aura' ? ' is-featured-badge' : ''}`}>{cat.badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Stage */}
        <main className="settings-stage">
          {savedNotice && (
            <div className="settings-stage__toast">
              <Icon.Check width={12} height={12} /> Saved
            </div>
          )}

          <div className="settings-stage__content">
            {/* 0. AURA STUDIO */}
            {activeCategory === 'aura' && (
              <AuraStudio accentColor={accentColor} />
            )}

            {/* 1. GENERAL */}
            {activeCategory === 'general' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">General</h2>
                  <p className="settings-pane__desc">
                    Desktop shortcuts and startup behavior.
                  </p>

                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Custom Liquid Glass Bar</span>
                        <span className="settings-item-row__sub">Float Island&apos;s translucent dock &amp; Control Center at bottom edge.</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-switch${taskbarState.barEnabled ? ' is-checked' : ''}`}
                        role="switch"
                        aria-checked={taskbarState.barEnabled}
                        onClick={async () => {
                          const next = !taskbarState.barEnabled;
                          const res = await window.island?.taskbar?.setEnabled?.(next);
                          if (res) setTaskbarState({ barEnabled: Boolean(res.barEnabled), hideNativeTaskbar: Boolean(res.hideNativeTaskbar) });
                        }}
                      >
                        <span className="settings-switch__thumb" />
                      </button>
                    </div>

                    {taskbarState.barEnabled && (
                      <div className="settings-item-row">
                        <div className="settings-item-row__text">
                          <span className="settings-item-row__label">Hide Windows Taskbar</span>
                          <span className="settings-item-row__sub">Replaces Shell_TrayWnd with AppBar space &amp; crash-safe watchdog restore.</span>
                        </div>
                        <button
                          type="button"
                          className={`settings-switch${taskbarState.hideNativeTaskbar ? ' is-checked' : ''}`}
                          role="switch"
                          aria-checked={taskbarState.hideNativeTaskbar}
                          onClick={async () => {
                            const next = !taskbarState.hideNativeTaskbar;
                            const res = await window.island?.taskbar?.setHideNative?.(next);
                            if (res) setTaskbarState((p) => ({ ...p, hideNativeTaskbar: Boolean(res.hideNativeTaskbar) }));
                          }}
                        >
                          <span className="settings-switch__thumb" />
                        </button>
                      </div>
                    )}

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Launch on Startup</span>
                        <span className="settings-item-row__sub">Start Island in background when signing in.</span>
                      </div>
                      <span className="settings-tag">System Tray</span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">AI Workspace</span>
                        <span className="settings-item-row__sub">Open dedicated AI companion workspace.</span>
                      </div>
                      <span className="settings-kbd"><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>A</kbd></span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Settings</span>
                        <span className="settings-item-row__sub">Open dedicated settings window.</span>
                      </div>
                      <span className="settings-kbd"><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>S</kbd></span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Talk to Island</span>
                        <span className="settings-item-row__sub">Trigger ambient voice speech session.</span>
                      </div>
                      <span className="settings-kbd"><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd></span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Open Island Hub</span>
                        <span className="settings-item-row__sub">Expand dynamic island companion.</span>
                      </div>
                      <span className="settings-kbd"><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>Space</kbd></span>
                    </div>
                  </div>
                </div>
              )}

              {/* 2. APPEARANCE */}
              {activeCategory === 'appearance' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Appearance</h2>
                  <p className="settings-pane__desc">
                    Choose between dynamic artwork tinting or neutral dark graphite.
                  </p>

                  <div className="settings-list-group">
                    <div
                      className={`settings-select-row${appearanceMode === 'dynamic_frosted' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectAppearance('dynamic_frosted')}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="settings-select-row__radio">
                        <span className="settings-radio-dot" />
                      </div>
                      <div className="settings-select-row__text">
                        <div className="settings-select-row__title">Dynamic Frosted</div>
                        <div className="settings-select-row__desc">
                          Subtly reflects accent tones from currently playing music. Falls back to neutral graphite when idle.
                        </div>
                      </div>
                    </div>

                    <div
                      className={`settings-select-row${appearanceMode === 'dark_frosted' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectAppearance('dark_frosted')}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="settings-select-row__radio">
                        <span className="settings-radio-dot" />
                      </div>
                      <div className="settings-select-row__text">
                        <div className="settings-select-row__title">Dark Frosted</div>
                        <div className="settings-select-row__desc">
                          Neutral graphite appearance across all windows with no music color adaptation.
                        </div>
                      </div>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Active Accent</span>
                        <span className="settings-item-row__sub">
                          {isDynamic
                            ? hasAlbumColor
                              ? 'Derived from album art'
                              : 'Neutral graphite fallback'
                            : 'Constant neutral slate'}
                        </span>
                      </div>
                      <div className="settings-swatch-chip">
                        <span className="settings-swatch-dot" style={{ backgroundColor: accentColor }} />
                        <code>{accentColor}</code>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. NOTCH & VISIBILITY */}
              {activeCategory === 'notch' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Notch & Visibility</h2>
                  <p className="settings-pane__desc">
                    Top-attached notch behavior, visibility modes, and display placement.
                  </p>

                  <div className="settings-list-group">
                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${notchVisibility === 'always' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectNotchVisibility('always')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Always Visible</span>
                        <span className="settings-item-row__sub">Compact notch stays anchored at top-center.</span>
                      </div>
                      {notchVisibility === 'always' && <span className="settings-tag">Active</span>}
                    </button>

                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${notchVisibility === 'smart_hide' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectNotchVisibility('smart_hide')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Smart Hide</span>
                        <span className="settings-item-row__sub">Hides when idle; reveals on media, voice, or shortcuts.</span>
                      </div>
                      {notchVisibility === 'smart_hide' && <span className="settings-tag">Active</span>}
                    </button>

                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${notchVisibility === 'peek' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectNotchVisibility('peek')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Peek at Top Edge</span>
                        <span className="settings-item-row__sub">Tucks into a minimal top-edge lip until hovered.</span>
                      </div>
                      {notchVisibility === 'peek' && <span className="settings-tag">Active</span>}
                    </button>

                    {displayInfo.displays.length > 1 && (
                      <div className="settings-item-row">
                        <div className="settings-item-row__text">
                          <span className="settings-item-row__label">Target Display</span>
                          <span className="settings-item-row__sub">Choose which monitor hosts the notch.</span>
                        </div>
                        <select
                          className="settings-select"
                          value={displayInfo.selectedDisplayId ?? 'primary'}
                          onChange={(e) => handleSelectDisplay(e.target.value)}
                          aria-label="Target Display"
                        >
                          <option value="primary">Primary Display</option>
                          {displayInfo.displays.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.label}{d.isPrimary ? ' (Primary)' : ''} — {d.bounds?.width}×{d.bounds?.height}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <h3 className="settings-subhead" style={{ marginTop: 22 }}>Customizable Widgets</h3>
                  <div className="idle-concept-card">
                    <div className="idle-concept-card__header">
                      <span className="idle-concept-card__title">Interactive idle notch concept</span>
                    </div>

                    <div className="idle-concept-card__stage">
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
                          <IdleWidget
                            type={idlePrefs.leftWidget || 'weather'}
                            now={new Date()}
                            weather={{ temp: 28, weatherCode: 0, isDay: true }}
                            battery={{ level: 85, charging: false }}
                            cpuPercent={14}
                            taskStats={{ ratio: '2/7', completed: 2, total: 7 }}
                            activeTimer={{ display: '04:15' }}
                          />
                        </div>

                        {idlePrefs.showEyes !== false && (
                          <div className="idle__center-eyes">
                            <CompanionEyes
                              mood="idle"
                              size="md"
                              animationsEnabled={idlePrefs.companionAnimations}
                            />
                          </div>
                        )}

                        <div className="idle__slot idle__slot--right">
                          <IdleWidget
                            type={idlePrefs.rightWidget || 'date'}
                            now={new Date()}
                            weather={{ temp: 28, weatherCode: 0, isDay: true }}
                            battery={{ level: 85, charging: false }}
                            cpuPercent={14}
                            taskStats={{ ratio: '2/7', completed: 2, total: 7 }}
                            activeTimer={{ display: '04:15' }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="idle-concept-card__controls">
                      <div className="idle-concept-control">
                        <label className="idle-concept-control__label">Left widget</label>
                        <AppleDropdown
                          value={idlePrefs.leftWidget || 'weather'}
                          options={IDLE_WIDGET_OPTIONS.filter((o) => o.id === 'none' || o.id !== (idlePrefs.rightWidget || 'none'))}
                          onChange={(val) => handleUpdateIdlePrefs({ leftWidget: val })}
                        />
                      </div>

                      <div className="idle-concept-control">
                        <label className="idle-concept-control__label">Right widget</label>
                        <AppleDropdown
                          value={idlePrefs.rightWidget || 'date'}
                          options={IDLE_WIDGET_OPTIONS.filter((o) => o.id === 'none' || o.id !== (idlePrefs.leftWidget || 'none'))}
                          onChange={(val) => handleUpdateIdlePrefs({ rightWidget: val })}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="settings-list-group" style={{ marginTop: 14 }}>
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Companion Eyes</span>
                        <span className="settings-item-row__sub">Show centered living companion eyes in idle state.</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-toggle${idlePrefs.showEyes !== false ? ' is-on' : ''}`}
                        onClick={() => handleUpdateIdlePrefs({ showEyes: idlePrefs.showEyes === false ? true : false })}
                        role="switch"
                        aria-checked={idlePrefs.showEyes !== false}
                        aria-label="Toggle Companion Eyes"
                      >
                        <span className="settings-toggle__thumb" />
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Companion Animations</span>
                        <span className="settings-item-row__sub">Natural blinking and subtle event reactions.</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-toggle${idlePrefs.companionAnimations ? ' is-on' : ''}`}
                        onClick={() => handleUpdateIdlePrefs({ companionAnimations: !idlePrefs.companionAnimations })}
                        role="switch"
                        aria-checked={idlePrefs.companionAnimations}
                        aria-label="Toggle Companion Animations"
                      >
                        <span className="settings-toggle__thumb" />
                      </button>
                    </div>
                  </div>

                  <h3 className="settings-subhead" style={{ marginTop: 18 }}>Notch Pages &amp; Home Smart Stack</h3>
                  <div className="settings-list-group" style={{ padding: 12 }}>
                    <div className="settings-row" style={{ marginBottom: 10 }}>
                      <div className="settings-row__text">
                        <span className="settings-item-row__label">Customize Order</span>
                        <span className="settings-item-row__sub">Arrange or hide Notch carousel pages and Home stack cards</span>
                      </div>
                      <button
                        type="button"
                        className="settings-chip"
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
                        Reset Default
                      </button>
                    </div>

                    <div className="settings-order-cols">
                      <div className="settings-order-col">
                        <div className="settings-order-heading">Notch Pages</div>
                        {notchPages.map((item, idx) => (
                          <div key={item.id} className={`settings-order-row${item.visible ? '' : ' is-hidden'}`}>
                            <span className="settings-order-lbl">{item.label}</span>
                            <div className="settings-order-acts">
                              <button
                                type="button"
                                className="settings-order-btn"
                                disabled={idx === 0}
                                onClick={() => moveLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx, -1)}
                                title="Move up"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="settings-order-btn"
                                disabled={idx === notchPages.length - 1}
                                onClick={() => moveLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx, 1)}
                                title="Move down"
                              >
                                ↓
                              </button>
                              {!item.locked && (
                                <button
                                  type="button"
                                  className={`settings-order-btn${item.visible ? ' is-on' : ''}`}
                                  onClick={() => toggleLayoutItem(notchPages, setNotchPages, saveNotchPagesPrefs, idx)}
                                >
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
                              <button
                                type="button"
                                className="settings-order-btn"
                                disabled={idx === 0}
                                onClick={() => moveLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx, -1)}
                                title="Move up"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="settings-order-btn"
                                disabled={idx === smartStack.length - 1}
                                onClick={() => moveLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx, 1)}
                                title="Move down"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className={`settings-order-btn${item.visible ? ' is-on' : ''}`}
                                onClick={() => toggleLayoutItem(smartStack, setSmartStack, saveSmartStackPrefs, idx)}
                              >
                                {item.visible ? 'On' : 'Off'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <h3 className="settings-subhead" style={{ marginTop: 18 }}>Power &amp; HUD Indicators</h3>
                  <div className="settings-list-group" style={{ padding: 12 }}>
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Show Volume &amp; Brightness %</span>
                        <span className="settings-item-row__sub">Display numeric percentage beside the OSD slider</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-toggle${powerSounds.showOsdPercent ? ' is-on' : ''}`}
                        onClick={() => {
                          const nextVal = !powerSounds.showOsdPercent;
                          setPowerSounds((p) => ({ ...p, showOsdPercent: nextVal }));
                          try {
                            localStorage.setItem('island:show-osd-percent', String(nextVal));
                            window.dispatchEvent(new CustomEvent('island:osd-prefs-changed'));
                          } catch {}
                          flashSaved();
                        }}
                        role="switch"
                        aria-checked={powerSounds.showOsdPercent}
                        aria-label="Show Volume and Brightness Percentage"
                      >
                        <span className="settings-toggle__thumb" />
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Show Battery Percentage</span>
                        <span className="settings-item-row__sub">Display battery % inside the resting Notch battery icon</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-toggle${powerSounds.showBatteryPercent ? ' is-on' : ''}`}
                        onClick={() => {
                          const nextVal = !powerSounds.showBatteryPercent;
                          setPowerSounds((p) => ({ ...p, showBatteryPercent: nextVal }));
                          try {
                            localStorage.setItem('island:show-battery-percent', String(nextVal));
                            window.dispatchEvent(new CustomEvent('island:osd-prefs-changed'));
                          } catch {}
                          flashSaved();
                        }}
                        role="switch"
                        aria-checked={powerSounds.showBatteryPercent}
                        aria-label="Show Battery Percentage"
                      >
                        <span className="settings-toggle__thumb" />
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Mute Power Sounds</span>
                        <span className="settings-item-row__sub">Silence Charging &amp; Low Battery chimes</span>
                      </div>
                      <button
                        type="button"
                        className={`settings-toggle${powerSounds.muted ? ' is-on' : ''}`}
                        onClick={() => {
                          const nextMuted = !powerSounds.muted;
                          setPowerSounds((p) => ({ ...p, muted: nextMuted }));
                          try { localStorage.setItem('island:power-sound-muted', String(nextMuted)); } catch {}
                          flashSaved();
                        }}
                        role="switch"
                        aria-checked={powerSounds.muted}
                        aria-label="Mute Power Sounds"
                      >
                        <span className="settings-toggle__thumb" />
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Charging Sound</span>
                        <span className="settings-item-row__sub">{powerSounds.chargingName}</span>
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="settings-chip"
                          onClick={() => playPowerSound('charging', powerSounds.chargingUrl, false)}
                          title="Preview Charging Sound"
                        >
                          ▶
                        </button>
                        <button
                          type="button"
                          className="settings-chip"
                          onClick={() => handlePickPowerSound('charging')}
                        >
                          Upload
                        </button>
                        {powerSounds.chargingUrl && (
                          <button
                            type="button"
                            className="settings-chip"
                            onClick={() => handleResetPowerSound('charging')}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Low Battery Sound</span>
                        <span className="settings-item-row__sub">{powerSounds.lowName}</span>
                      </div>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="settings-chip"
                          onClick={() => playPowerSound('low-battery', powerSounds.lowUrl, false)}
                          title="Preview Low Battery Sound"
                        >
                          ▶
                        </button>
                        <button
                          type="button"
                          className="settings-chip"
                          onClick={() => handlePickPowerSound('low-battery')}
                        >
                          Upload
                        </button>
                        {powerSounds.lowUrl && (
                          <button
                            type="button"
                            className="settings-chip"
                            onClick={() => handleResetPowerSound('low-battery')}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 3B. STORAGE & CLEANER */}
              {activeCategory === 'storage' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Storage &amp; Cleaner</h2>
                  <p className="settings-pane__desc">
                    Visual drive &amp; RAM health, safe browser/shader cache cleanup, and large files spotlight.
                  </p>

                  <div className="settings-list-group" style={{ padding: 14 }}>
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
                        <>
                          <div className="settings-cleaner-hero">
                            <div className="settings-cleaner-gauges">
                              {mainDrive && (
                                <div className="settings-gauge-item">
                                  <svg width="46" height="46" viewBox="0 0 46 46" className="settings-gauge-svg">
                                    <circle cx="23" cy="23" r={r} className="settings-gauge-bg" />
                                    <circle
                                      cx="23"
                                      cy="23"
                                      r={r}
                                      className={`settings-gauge-fg${mainPct > 88 ? ' is-warn' : ''}`}
                                      strokeDasharray={circ}
                                      strokeDashoffset={circ * (1 - mainPct / 100)}
                                    />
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
                                    <circle
                                      cx="23"
                                      cy="23"
                                      r={r}
                                      className="settings-gauge-fg settings-gauge-fg--ram"
                                      strokeDasharray={circ}
                                      strokeDashoffset={circ * (1 - ramPct / 100)}
                                    />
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
                              <button
                                type="button"
                                className="settings-smart-clean-btn"
                                disabled={Boolean(cleanerBusyId)}
                                onClick={() => handleRunCleanup('smart_all')}
                              >
                                {cleanerBusyId === 'smart_all' ? 'Cleaning…' : 'Smart Clean'}
                              </button>
                              <button
                                type="button"
                                className="settings-chip"
                                onClick={runCleanerScan}
                                disabled={cleanerScan.loading}
                              >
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
                                  const cleanUsedBytes = Math.max(0, drv.usedBytes - junkBytes);
                                  const usedPct = (cleanUsedBytes / total) * 100;
                                  const junkPct = (junkBytes / total) * 100;
                                  const freeGb = (drv.freeBytes / (1024 ** 3)).toFixed(1);
                                  const totalGb = (drv.totalBytes / (1024 ** 3)).toFixed(0);
                                  return (
                                    <div key={drv.id} className="settings-drive-card">
                                      <div className="settings-drive-head">
                                        <span className="settings-drive-name">{drv.id} {drv.label}</span>
                                        <span className="settings-drive-pct">{freeGb} GB free / {totalGb} GB</span>
                                      </div>
                                      <div className="settings-drive-bar settings-drive-bar--seg">
                                        <div className="settings-drive-seg is-used" style={{ width: `${usedPct.toFixed(2)}%` }} />
                                        {junkPct > 0.1 && (
                                          <div className="settings-drive-seg is-junk" style={{ width: `${Math.max(1.2, junkPct).toFixed(2)}%` }} />
                                        )}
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
                        </>
                      );
                    })()}

                    <div className="settings-cleaner-list">
                      {[
                        { id: 'chrome_cache', title: 'Chrome Web Cache', cmd: 'Chrome\\Cache_Data', bytes: cleanerScan.caches?.chrome_cache },
                        { id: 'edge_cache', title: 'Edge Web Cache', cmd: 'Edge\\Cache_Data', bytes: cleanerScan.caches?.edge_cache },
                        { id: 'brave_cache', title: 'Brave Web Cache', cmd: 'Brave\\Cache_Data', bytes: cleanerScan.caches?.brave_cache },
                        { id: 'dx_cache', title: 'DirectX & GPU Shaders', cmd: 'D3DSCache + NVIDIA', bytes: cleanerScan.caches?.dx_cache },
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
                              <button
                                type="button"
                                className="settings-chip"
                                disabled={Boolean(cleanerBusyId)}
                                onClick={() => handleRunCleanup(act.id)}
                              >
                                {busy ? 'Running…' : 'Clean'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {cleanerScan.largeFiles?.length > 0 && (
                      <div className="settings-large-files">
                        <div className="settings-order-heading" style={{ marginTop: 10 }}>Large Files (&gt; 50 MB)</div>
                        {cleanerScan.largeFiles.map((lf) => (
                          <div key={lf.path} className="settings-cleaner-row">
                            <div className="settings-cleaner-info">
                              <span className="settings-cleaner-title">{lf.name}</span>
                              <code className="settings-cleaner-cmd">{lf.folder}</code>
                            </div>
                            <div className="settings-cleaner-acts">
                              <span className="settings-cleaner-size">{(lf.sizeBytes / (1024 * 1024)).toFixed(0)} MB</span>
                              <button
                                type="button"
                                className="settings-chip"
                                onClick={() => window.island?.cleaner?.reveal?.(lf.path)}
                              >
                                Show
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {cleanerMsg && (
                      <div className="settings-cleaner-msg">{cleanerMsg}</div>
                    )}
                  </div>
                </div>
              )}

              {/* 4. WINDOWS */}
              {activeCategory === 'windows' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Windows</h2>
                  <p className="settings-pane__desc">
                    Window geometry and display material properties.
                  </p>

                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Bounds Persistence</span>
                        <span className="settings-item-row__sub">Window sizes clamp to display work area.</span>
                      </div>
                      <span className="settings-tag is-active">Active</span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Hardware Backdrop</span>
                        <span className="settings-item-row__sub">Windows 11 DWM Acrylic blur.</span>
                      </div>
                      <span className="settings-tag is-active">Acrylic</span>
                    </div>
                  </div>
                </div>
              )}

              {/* 5. AI */}
              {activeCategory === 'ai' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">AI &amp; Models</h2>
                  <p className="settings-pane__desc">
                    Chat shortcut behavior, model routing, and .env API key status.
                  </p>

                  <h3 className="settings-subhead" style={{ marginTop: 4 }}>Shortcut (Ctrl+Shift+Space)</h3>
                  <div className="settings-list-group" style={{ marginBottom: 16 }}>
                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${aiShortcutTarget === 'notch' ? ' is-selected' : ''}`}
                      onClick={() => handleSetPref('island_ai_shortcut_target', setAiShortcutTarget, 'notch')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Island Notch Chat (Default)</span>
                        <span className="settings-item-row__sub">Opens fast Chat AI right inside the Island notch with mic &amp; image paste.</span>
                      </div>
                      {aiShortcutTarget === 'notch' && <span className="settings-tag">Active</span>}
                    </button>
                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${aiShortcutTarget === 'companion' ? ' is-selected' : ''}`}
                      onClick={() => handleSetPref('island_ai_shortcut_target', setAiShortcutTarget, 'companion')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Floating AI Companion (Ctrl+Alt+C)</span>
                        <span className="settings-item-row__sub">Draggable ghost-eyes overlay anywhere on screen; fades when idle &amp; syncs chats.</span>
                      </div>
                      {aiShortcutTarget === 'companion' && <span className="settings-tag">Active</span>}
                    </button>
                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${aiShortcutTarget === 'workspace' ? ' is-selected' : ''}`}
                      onClick={() => handleSetPref('island_ai_shortcut_target', setAiShortcutTarget, 'workspace')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Full AI Workspace</span>
                        <span className="settings-item-row__sub">Opens the standalone AI Workspace window directly.</span>
                      </div>
                      {aiShortcutTarget === 'workspace' && <span className="settings-tag">Active</span>}
                    </button>
                  </div>

                  <h3 className="settings-subhead">Chat Provider &amp; Models</h3>
                  <div className="settings-list-group" style={{ marginBottom: 16 }}>
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Chat AI Provider</span>
                        <span className="settings-item-row__sub">Image attachments auto-route to a vision-capable model.</span>
                      </div>
                      <AppleDropdown
                        value={chatProvider}
                        options={[
                          { id: 'groq', label: 'Groq (Fast)' },
                          { id: 'gemini', label: 'Gemini' },
                        ]}
                        onChange={(v) => handleSetPref('island_chat_provider', setChatProvider, v)}
                      />
                    </div>
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Groq Chat Model</span>
                        <span className="settings-item-row__sub">Used for fast text replies.</span>
                      </div>
                      <AppleDropdown
                        value={groqChatModel}
                        options={[
                          { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Fast)' },
                          { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
                          { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
                          { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B' },
                          { id: 'meta-llama/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout (Vision)' },
                        ]}
                        onChange={(v) => handleSetPref('island_groq_chat_model', setGroqChatModel, v)}
                      />
                    </div>
                  </div>

                  <h3 className="settings-subhead">API Keys (.env First)</h3>
                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">GEMINI_API_KEY</span>
                        <span className="settings-item-row__sub">Set in your root .env file for Gemini Chat, Vision &amp; Lyrics Translate.</span>
                      </div>
                      <span className={`settings-tag${aiStatus.gemini?.hasKey ? ' is-active' : ''}`}>
                        {aiStatus.gemini?.hasKey ? 'Loaded (.env)' : 'Not Set'}
                      </span>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">GROQ_API_KEY</span>
                        <span className="settings-item-row__sub">
                          {aiStatus.groq?.keySource === 'env'
                            ? `Active from .env (${aiStatus.groq?.keyMasked || '••••'})`
                            : aiStatus.groq?.hasKey
                              ? `Active from Settings (${aiStatus.groq?.keyMasked || '••••'})`
                              : 'Add GROQ_API_KEY to .env or paste below.'}
                        </span>
                      </div>
                      <span className={`settings-tag${aiStatus.groq?.hasKey ? ' is-active' : ''}`}>
                        {aiStatus.groq?.keySource === 'env' ? 'Loaded (.env)' : aiStatus.groq?.hasKey ? 'Saved' : 'Not Set'}
                      </span>
                    </div>

                    {aiStatus.groq?.keySource !== 'env' && (
                      <div className="settings-item-row" style={{ gap: 8 }}>
                        <input
                          type="password"
                          value={groqKeyInput}
                          onChange={(e) => setGroqKeyInput(e.target.value)}
                          placeholder="Optional: gsk_... (if not in .env)"
                          style={{
                            flex: 1,
                            background: 'rgba(255,255,255,0.06)',
                            border: '1px solid rgba(255,255,255,0.12)',
                            borderRadius: 8,
                            padding: '6px 10px',
                            color: '#fff',
                            fontSize: 12,
                          }}
                        />
                        <button type="button" className="settings-action-btn" onClick={handleSaveGroqKey}>
                          Save
                        </button>
                        {aiStatus.groq?.hasKey && (
                          <button type="button" className="settings-action-btn" onClick={handleClearGroqKey}>
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                    {groqKeyFeedback && (
                      <div className="settings-notice-banner" style={{ marginTop: 8 }}>{groqKeyFeedback}</div>
                    )}
                  </div>
                </div>
              )}

              {/* 6. VOICE */}
              {activeCategory === 'voice' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Voice &amp; Audio</h2>
                  <p className="settings-pane__desc">
                    Speech recognition (Whisper), voice engine, and local neural TTS.
                  </p>

                  <div className="settings-list-group" style={{ marginBottom: 16 }}>
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Voice Engine</span>
                        <span className="settings-item-row__sub">Used for live voice sessions &amp; spoken replies.</span>
                      </div>
                      <AppleDropdown
                        value={voiceEngine}
                        options={[
                          { id: 'gemini', label: 'Gemini Live' },
                          { id: 'groq', label: 'Groq + Whisper' },
                          { id: 'kokoro', label: 'Kokoro (Local)' },
                        ]}
                        onChange={(v) => handleSetPref('island_voice_engine', setVoiceEngine, v)}
                      />
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Whisper STT Model</span>
                        <span className="settings-item-row__sub">Transcribes mic voice messages in Chat AI.</span>
                      </div>
                      <AppleDropdown
                        value={groqWhisperModel}
                        options={[
                          { id: 'whisper-large-v3-turbo', label: 'Large v3 Turbo' },
                          { id: 'whisper-large-v3', label: 'Large v3 (Accurate)' },
                        ]}
                        onChange={(v) => handleSetPref('island_groq_whisper_model', setGroqWhisperModel, v)}
                      />
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Language</span>
                        <span className="settings-item-row__sub">Preferred transcription and reply language.</span>
                      </div>
                      <AppleDropdown
                        value={speechLanguage}
                        options={[
                          { id: 'en', label: 'English' },
                          { id: 'hi', label: 'Hindi / Hinglish' },
                        ]}
                        onChange={(v) => handleSetPref('island_speech_language', setSpeechLanguage, v)}
                      />
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Kokoro Local Voice</span>
                        <span className="settings-item-row__sub">Offline neural voice preset.</span>
                      </div>
                      <AppleDropdown
                        value={kokoroVoice}
                        options={[
                          { id: 'af_heart', label: 'Heart (Warm)' },
                          { id: 'af_bella', label: 'Bella' },
                          { id: 'af_nicole', label: 'Nicole' },
                          { id: 'am_adam', label: 'Adam' },
                          { id: 'am_michael', label: 'Michael' },
                        ]}
                        onChange={(v) => handleSetPref('island_kokoro_voice', setKokoroVoice, v)}
                      />
                    </div>

                    <button
                      type="button"
                      className="settings-item-row settings-item-row--selectable"
                      onClick={() => handleSetPref('island_voice_cloud_fallback', setAllowCloudFallback, !allowCloudFallback)}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Cloud TTS Fallback</span>
                        <span className="settings-item-row__sub">Fall back to cloud speech if local Kokoro is unavailable.</span>
                      </div>
                      <span className={`settings-tag${allowCloudFallback ? ' is-active' : ''}`}>
                        {allowCloudFallback ? 'On' : 'Off'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* 7. MUSIC & LYRICS */}
              {activeCategory === 'lyrics' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Music & Lyrics</h2>
                  <p className="settings-pane__desc">
                    Media source filtering, karaoke synchronization, and player preferences.
                  </p>

                  <h3 className="settings-subhead" style={{ marginTop: 4 }}>Now Playing Sources</h3>
                  <div className="settings-list-group" style={{ marginBottom: 18 }}>
                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${mediaSourceMode === 'smart' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectMediaSourceMode('smart')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Smart Music Priority</span>
                        <span className="settings-item-row__sub">Prioritizes Spotify &amp; music apps; hides short social reels &amp; clips.</span>
                      </div>
                      {mediaSourceMode === 'smart' && <span className="settings-tag">Active</span>}
                    </button>

                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${mediaSourceMode === 'music_only' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectMediaSourceMode('music_only')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Dedicated Music Apps Only</span>
                        <span className="settings-item-row__sub">Ignores browser videos like YouTube, Netflix, and Instagram completely.</span>
                      </div>
                      {mediaSourceMode === 'music_only' && <span className="settings-tag">Active</span>}
                    </button>

                    <button
                      type="button"
                      className={`settings-item-row settings-item-row--selectable${mediaSourceMode === 'all' ? ' is-selected' : ''}`}
                      onClick={() => handleSelectMediaSourceMode('all')}
                    >
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">All Media Sources</span>
                        <span className="settings-item-row__sub">Shows every browser tab and media player detected by Windows.</span>
                      </div>
                      {mediaSourceMode === 'all' && <span className="settings-tag">Active</span>}
                    </button>
                  </div>

                  <div className="settings-notice-banner">
                    Lyric typography styles (Classic, Kinetic, Ghost + Wave) are configured in the Island Player lyrics popover.
                  </div>
                </div>
              )}

              {/* 8. DESKTOP PET */}
              {activeCategory === 'pet' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Desktop Pet</h2>
                  <p className="settings-pane__desc">
                    Optional 3D kitten companion roaming your desktop.
                  </p>

                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Enable Desktop Pet</span>
                        <span className="settings-item-row__sub">
                          When off, the pet window and its WebGL rendering process are shut down to save resources.
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={petVisible}
                        className={`settings-switch${petVisible ? ' is-checked' : ''}`}
                        onClick={handleTogglePet}
                      >
                        <span className="settings-switch__thumb" />
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Process Status</span>
                        <span className="settings-item-row__sub">
                          {petVisible ? 'WebGL process active' : 'Zero CPU/GPU background overhead'}
                        </span>
                      </div>
                      <span className={`settings-tag${petVisible ? ' is-active' : ''}`}>
                        {petVisible ? 'Active' : 'Stopped'}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* 9. ADVANCED */}
              {activeCategory === 'advanced' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">Advanced</h2>
                  <p className="settings-pane__desc">
                    System diagnostics and crash reporting.
                  </p>

                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Export Diagnostics</span>
                        <span className="settings-item-row__sub">Copy runtime state for troubleshooting.</span>
                      </div>
                      <button
                        type="button"
                        className="settings-action-btn"
                        onClick={copyDiagnostics}
                      >
                        {copiedDiag ? 'Copied' : 'Copy'}
                      </button>
                    </div>

                    <div className="settings-item-row">
                      <div className="settings-item-row__text">
                        <span className="settings-item-row__label">Crash Log Directory</span>
                        <span className="settings-item-row__sub">%APPDATA%\island\Crashpad</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 10. ABOUT */}
              {activeCategory === 'about' && (
                <div className="settings-pane-inner">
                  <h2 className="settings-pane__title">About</h2>
                  <p className="settings-pane__desc">
                    Desktop companion architecture and version details.
                  </p>

                  <div className="settings-list-group">
                    <div className="settings-item-row">
                      <span className="settings-item-row__label">Island AI</span>
                      <span className="settings-tag">v0.1.0</span>
                    </div>
                    <div className="settings-item-row">
                      <span className="settings-item-row__label">Platform</span>
                      <span className="settings-text-val">Windows 11 (26H2)</span>
                    </div>
                    <div className="settings-item-row">
                      <span className="settings-item-row__label">Runtime</span>
                      <span className="settings-text-val">Electron 44.9.0 • Chromium 134</span>
                    </div>
                    <div className="settings-item-row">
                      <span className="settings-item-row__label">Backdrop</span>
                      <span className="settings-text-val">DWM Acrylic</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    );
  }
