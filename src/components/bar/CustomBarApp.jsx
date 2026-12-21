import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import islandIconImg from '../../assets/island-icon-64.png';
import './bar.css';

const BAR_CC_PREFS_KEY = 'island_bar_cc_prefs_v1';
const TINT_SWATCHES = [
  { id: 'clear', color: '#ffffff', label: 'Clear' },
  { id: 'blue', color: '#3b82f6', label: 'Blue' },
  { id: 'cyan', color: '#06b6d4', label: 'Cyan' },
  { id: 'purple', color: '#a855f7', label: 'Purple' },
  { id: 'orange', color: '#f97316', label: 'Orange' },
  { id: 'green', color: '#22c55e', label: 'Green' },
  { id: 'pink', color: '#ec4899', label: 'Pink' },
];

function loadBarPrefs() {
  try {
    const raw = localStorage.getItem(BAR_CC_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        opacity: typeof p.opacity === 'number' ? Math.max(0.2, Math.min(0.95, p.opacity)) : 0.62,
        tint: typeof p.tint === 'string' ? p.tint : '#ffffff',
      };
    }
  } catch {}
  return { opacity: 0.62, tint: '#ffffff' };
}

export default function CustomBarApp({ mode = 'bar' }) {
  const [ccOpen, setCcOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [prefs, setPrefs] = useState(loadBarPrefs);
  const [now, setNow] = useState(() => new Date());
  const [media, setMedia] = useState({ active: false, title: '', artist: '', art: '', status: 'paused' });
  const [sysStatus, setSysStatus] = useState({
    wifiOn: true,
    wifiSsid: '',
    btOn: false,
    brightness: 85,
    brightnessSupported: true,
    volume: 75,
    muted: false,
  });
  const [dockItems, setDockItems] = useState([]);
  const [busy, setBusy] = useState('');
  const briRef = useRef(null);
  const volRef = useRef(null);

  const updatePrefs = useCallback((patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(BAR_CC_PREFS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  const refreshSys = useCallback(() => {
    window.island?.systemControls?.getStatus?.().then((res) => {
      if (res?.ok) setSysStatus((prev) => ({ ...prev, ...res }));
    }).catch(() => {});
  }, []);

  const refreshDock = useCallback(() => {
    window.island?.taskbar?.getDockItems?.().then((items) => {
      if (Array.isArray(items)) setDockItems(items);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    document.body.classList.add('custom-bar-body');
    const clockId = setInterval(() => setNow(new Date()), 15000);
    const dockId = setInterval(refreshDock, 2500);
    refreshSys();
    refreshDock();
    const unsubMedia = window.island?.on?.('media', (m) => {
      if (m) setMedia(m);
    });
    const unsubVol = window.island?.on?.('media:volume-changed', (d) => {
      if (typeof d?.volume === 'number' || typeof d?.muted === 'boolean') {
        setSysStatus((prev) => ({
          ...prev,
          ...(typeof d.volume === 'number' ? { volume: d.volume } : {}),
          ...(typeof d.muted === 'boolean' ? { muted: d.muted } : {}),
        }));
      }
    });
    const unsubCc = window.island?.on?.('taskbar:cc-state', (d) => {
      if (typeof d?.open === 'boolean') setCcOpen(d.open);
    });
    return () => {
      document.body.classList.remove('custom-bar-body');
      clearInterval(clockId);
      clearInterval(dockId);
      unsubMedia?.();
      unsubVol?.();
      unsubCc?.();
    };
  }, [refreshSys, refreshDock]);

  const toggleCc = useCallback((nextState) => {
    const target = typeof nextState === 'boolean' ? nextState : !ccOpen;
    setCcOpen(target);
    if (!target) setEditMode(false);
    else refreshSys();
    window.island?.taskbar?.setControlCenterOpen?.(target);
  }, [ccOpen, refreshSys]);

  const handleToggleWifi = async () => {
    if (busy) return;
    setBusy('wifi');
    setSysStatus((p) => ({ ...p, wifiOn: !p.wifiOn }));
    try {
      const r = await window.island?.systemControls?.toggleWifi?.();
      if (r?.ok) setSysStatus((p) => ({ ...p, wifiOn: r.wifiOn, wifiSsid: r.wifiSsid || '' }));
    } finally {
      setBusy('');
    }
  };

  const handleToggleBt = async () => {
    if (busy) return;
    setBusy('bt');
    setSysStatus((p) => ({ ...p, btOn: !p.btOn }));
    try {
      const r = await window.island?.systemControls?.toggleBluetooth?.();
      if (r?.ok) setSysStatus((p) => ({ ...p, btOn: r.btOn }));
    } finally {
      setBusy('');
    }
  };

  const handleLaunch = (target) => {
    if (target === '__studio__') {
      window.island?.openWorkspace?.();
      return;
    }
    window.island?.taskbar?.launchApp?.(target);
  };

  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const isPlaying = media?.active && media?.status === 'playing';

  if (mode === 'cc') {
    return (
      <div
        className="lg-cc-window-root"
        style={{
          '--lg-alpha': prefs.opacity,
          '--lg-tint': prefs.tint,
        }}
      >
        <div className="lg-cc-popover is-standalone">
          <div className="lg-cc-top">
            <div className="lg-cc-card lg-cc-music">
              {media?.active ? (
                <>
                  <div className="lg-cc-music__row">
                    {media.art ? (
                      <img src={media.art} alt="" className="lg-cc-music__art" />
                    ) : (
                      <div className="lg-cc-music__art lg-cc-music__art--empty">
                        <Icon.Music width={16} height={16} />
                      </div>
                    )}
                    <div className="lg-cc-music__meta">
                      <div className="lg-cc-music__title">{media.title || 'Now Playing'}</div>
                      <div className="lg-cc-music__artist">{media.artist || media.app || 'Media'}</div>
                    </div>
                  </div>
                  <div className="lg-cc-music__controls">
                    <button type="button" onClick={() => window.island?.media?.control?.('previous')} aria-label="Previous">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" /></svg>
                    </button>
                    <button type="button" className="is-main" onClick={() => window.island?.media?.control?.('playPause')} aria-label="Play/Pause">
                      {isPlaying ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                      )}
                    </button>
                    <button type="button" onClick={() => window.island?.media?.control?.('next')} aria-label="Next">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" /></svg>
                    </button>
                  </div>
                </>
              ) : (
                <div className="lg-cc-music__idle">
                  <Icon.Music width={18} height={18} />
                  <span>Nothing Playing</span>
                </div>
              )}
            </div>

            <div className="lg-cc-pills">
              <button
                type="button"
                className={`lg-cc-card lg-cc-pill${sysStatus.wifiOn ? ' is-on' : ''}`}
                onClick={handleToggleWifi}
                onContextMenu={(e) => {
                  e.preventDefault();
                  window.island?.systemControls?.openQuickSettings?.();
                }}
                title="Click to toggle Wi-Fi · Right-click for Windows Quick Settings"
              >
                <span className="lg-cc-pill__icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                    <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                    <line x1="12" y1="20" x2="12.01" y2="20" />
                  </svg>
                </span>
                <span className="lg-cc-pill__text">
                  <strong>Wi-Fi</strong>
                  <small>{sysStatus.wifiOn ? (sysStatus.wifiSsid || 'Connected') : 'Off'}</small>
                </span>
              </button>

              <button
                type="button"
                className={`lg-cc-card lg-cc-pill${sysStatus.btOn ? ' is-on' : ''}`}
                onClick={handleToggleBt}
                onContextMenu={(e) => {
                  e.preventDefault();
                  window.island?.systemControls?.openQuickSettings?.();
                }}
                title="Click to toggle Bluetooth · Right-click for Windows Quick Settings"
              >
                <span className="lg-cc-pill__icon">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5" />
                  </svg>
                </span>
                <span className="lg-cc-pill__text">
                  <strong>Bluetooth</strong>
                  <small>{sysStatus.btOn ? 'On' : 'Off'}</small>
                </span>
              </button>
            </div>
          </div>

          <div
            ref={briRef}
            className="lg-cc-card lg-cc-slider-card"
            onPointerDown={(e) => {
              const rect = briRef.current?.getBoundingClientRect();
              if (!rect) return;
              const pct = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
              setSysStatus((p) => ({ ...p, brightness: pct }));
              window.island?.systemControls?.setBrightness?.(pct);
            }}
          >
            <div className="lg-cc-slider-fill" style={{ width: `${sysStatus.brightness}%` }} />
            <span className="lg-cc-slider-label">Display · {sysStatus.brightness}%</span>
          </div>

          <div
            ref={volRef}
            className="lg-cc-card lg-cc-slider-card"
            onPointerDown={(e) => {
              const rect = volRef.current?.getBoundingClientRect();
              if (!rect) return;
              const pct = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
              setSysStatus((p) => ({ ...p, volume: pct, muted: false }));
              window.island?.systemControls?.setVolume?.(pct);
            }}
          >
            <div className="lg-cc-slider-fill" style={{ width: `${sysStatus.muted ? 0 : sysStatus.volume}%` }} />
            <span className="lg-cc-slider-label">Sound · {sysStatus.muted ? 'Muted' : `${sysStatus.volume}%`}</span>
          </div>

          <div className="lg-cc-actions-row">
            <button type="button" className="lg-cc-card lg-cc-mini-btn" onClick={() => window.island?.systemControls?.openQuickSettings?.()}>
              Win Quick Settings
            </button>
            <button type="button" className="lg-cc-card lg-cc-mini-btn" onClick={() => window.island?.openWorkspace?.()}>
              Island Studio
            </button>
            <button type="button" className="lg-cc-card lg-cc-mini-btn" onClick={() => window.island?.openSettings?.()}>
              Settings
            </button>
          </div>

          {!editMode ? (
            <button type="button" className="lg-cc-edit-pill" onClick={() => setEditMode(true)}>
              Edit Controls…
            </button>
          ) : (
            <div className="lg-cc-card lg-cc-editor">
              <div className="lg-cc-editor__row">
                <span>Transparency</span>
                <input
                  type="range"
                  min={20}
                  max={95}
                  value={Math.round(prefs.opacity * 100)}
                  onChange={(e) => updatePrefs({ opacity: Number(e.target.value) / 100 })}
                />
                <span>{Math.round(prefs.opacity * 100)}%</span>
              </div>
              <div className="lg-cc-editor__row">
                <div className="lg-cc-swatches">
                  {TINT_SWATCHES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`lg-cc-swatch${prefs.tint === s.color ? ' is-selected' : ''}`}
                      style={{ background: s.color }}
                      onClick={() => updatePrefs({ tint: s.color })}
                      title={s.label}
                    />
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="lg-cc-edit-pill" onClick={() => updatePrefs({ opacity: 0.62, tint: '#ffffff' })}>
                    Reset
                  </button>
                  <button type="button" className="lg-cc-edit-pill is-done" onClick={() => setEditMode(false)}>
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="lg-bar-root"
      style={{
        '--lg-alpha': prefs.opacity,
        '--lg-tint': prefs.tint,
      }}
    >
      {/* Solid-Hitbox Bottom Liquid Glass Taskbar */}
      <div className="lg-dock-bar">
        <div className="lg-dock-left">
          <button
            type="button"
            className="lg-dock-app-btn lg-dock-start"
            onClick={() => window.island?.openSettings?.()}
            title="Island Settings"
          >
            <img src={islandIconImg} alt="Island" className="lg-dock-app-icon" />
          </button>
          <button
            type="button"
            className="lg-dock-app-btn"
            onClick={() => window.island?.openWorkspace?.()}
            title="Island Studio"
          >
            <Icon.Sparkles width={17} height={17} />
          </button>
          <span className="lg-dock-sep" aria-hidden="true" />
          {dockItems.slice(0, 14).map((item) => (
            <button
              key={item.id}
              type="button"
              className={`lg-dock-app-btn${item.isRunning ? ' is-running' : ''}${item.isFocused ? ' is-focused' : ''}`}
              onClick={() => {
                window.island?.taskbar?.focusOrLaunch?.(item);
                setTimeout(refreshDock, 350);
              }}
              title={item.label}
            >
              {item.icon ? (
                <img src={item.icon} alt="" className="lg-dock-app-icon" />
              ) : (
                <span className="lg-dock-app-fallback">{(item.label || '?')[0].toUpperCase()}</span>
              )}
              {item.isRunning && <span className="lg-dock-run-dot" />}
            </button>
          ))}
        </div>

        <div className="lg-dock-center">
          {media?.active ? (
            <button
              type="button"
              className="lg-dock-media-pill"
              onClick={() => window.island?.media?.control?.('playPause')}
              title={`${media.title || 'Media'} — Click to ${isPlaying ? 'Pause' : 'Play'}`}
            >
              {media.art && <img src={media.art} alt="" className="lg-dock-media-pill__art" />}
              <span className="lg-dock-media-pill__txt">{media.title || 'Playing'}</span>
            </button>
          ) : null}
        </div>

        <div className="lg-dock-right">
          <button
            type="button"
            className="lg-dock-tray-pill"
            onClick={() => toggleCc()}
            title="Open Liquid Glass Control Center"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.55a11 11 0 0 1 14.08 0" />
              <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
              <line x1="12" y1="20" x2="12.01" y2="20" />
            </svg>
            <span>{sysStatus.muted ? '0%' : `${sysStatus.volume}%`}</span>
            <span className="lg-dock-clock">{dateStr} · {timeStr}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
