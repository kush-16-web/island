import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsland } from '../hooks/useIsland';
import { useNow } from '../hooks/useNow';
import { useLyrics } from '../hooks/useLyrics';
import { startChime, stopChime } from '../lib/chime';
import { extractCoverColor } from '../lib/colorExtract';
import { formatAlarmTime, formatClock, formatRemaining, hueFrom } from '../lib/format';
import {
  NOTCH_STATES,
  NOTCH_EVENTS,
  HUB_W,
  transitionNotchState,
  evaluateNotchVisibility,
  computeNotchDimensions,
} from '../lib/notch-state';
import { MOTION, getMotionTransition } from '../lib/motion';
import { getIdleNotchPrefs, resolveIdleDisplayFlags } from '../lib/idle-prefs';
import { useThemeMode } from './common/useThemeMode';
import { Art, Avatar, Equalizer, Ring, kindColor } from './bits';
import CompanionEyes from './CompanionEyes';
import AudioOutputIcon, { useAudioOutputDevice } from './AudioOutputIcon';
import MusicVolumeControl from './MusicVolumeControl';
import PrecisionLyricLine from './PrecisionLyricLine';
import Hub from './Hub';
import { Icon } from './icons';
import IOSWeatherIcon from './weather/IOSWeatherIcon';
import IdleWidget from './IdleWidget';
import { getTaskStats } from '../lib/tasks';
import AmbientLiquidMetaballs from './AmbientLiquidMetaballs';
import { useVideoAmbient, isVideoMedia } from '../hooks/useVideoAmbient';
import { useRealtimeVoice } from '../hooks/useRealtimeVoice';
import { getAssistantName } from '../lib/assistant';
import { ENABLE_AI_V2 } from '../lib/featureFlags';
import {
  useShelfJobs,
  shelfActions,
  getClipboardLayoutMeta,
  getCompactLiveActivity,
  getShelfCompanionMood,
} from '../lib/shelf-jobs';
import { playPowerSound } from '../lib/audio/power-chime';

const SIZE = {
  idle: { w: 200, h: 36 },
  voice: { w: 220, h: 38 },
  timer: { w: 196, h: 38 },
  media: { w: 220, h: 38 },
  both: { w: 260, h: 38 },
  toast: { w: 384, h: 66 },
  ring: { w: 414, h: 54 },
};

const NOTCH_TRANSITION = MOTION.notch;

function View({ w, h, className = '', children }) {
  return (
    <div className={`view ${className}`} style={{ width: w, height: h }}>
      {children}
    </div>
  );
}

function CompactView({ mode, media, nextTimer, now, musicColor, playing, width }) {
  const showMedia = mode === 'media' || mode === 'both';
  const showTimer = mode === 'timer';
  const remaining = nextTimer ? nextTimer.fireAt - now : 0;
  const fraction = nextTimer ? remaining / nextTimer.durationMs : 0;
  const middle = showMedia ? media.title : nextTimer && nextTimer.label;
  return (
    <View w={width} h={SIZE[mode].h} className="compact">
      {showMedia ? (
        <Art src={media.art} seed={`${media.title}${media.artist}`} size={26} radius={8} />
      ) : (
        <Ring fraction={fraction} size={22} color="var(--c-timer)" />
      )}
      <span className="compact__title">{middle}</span>
      {showTimer ? (
        <span className="compact__time">{formatRemaining(remaining)}</span>
      ) : (
        <Equalizer color={musicColor} playing={playing} />
      )}
    </View>
  );
}

function CompactActivityView({ activity, width }) {
  return (
    <View w={width} h={38} className="compact compact--activity">
      {activity.progress != null ? (
        <Ring fraction={activity.progress / 100} size={22} color="#ffffff" />
      ) : (
        <span className="notch-activity-pulse" aria-hidden="true" />
      )}
      <span className="compact__title">{activity.label}</span>
      {activity.kind === 'done' ? (
        <span className="notch-activity-badge is-done">✓</span>
      ) : activity.progress != null ? (
        <span className="compact__time compact__time--activity">{activity.progress}%</span>
      ) : null}
    </View>
  );
}

function CompactVoiceView({ voice, width }) {
  const assistantName = getAssistantName();
  let dotClass = 'is-listening';
  let stateLabel = 'Listening';

  if (voice.status === 'understanding' || voice.status === 'thinking' || voice.status === 'processing') {
    dotClass = 'is-thinking';
    stateLabel = 'Understanding';
  } else if (voice.status === 'acknowledging') {
    dotClass = 'is-speaking';
    stateLabel = 'Opening';
  } else if (voice.status === 'executing' || voice.status === 'awaiting_result') {
    dotClass = 'is-thinking';
    stateLabel = 'Connecting player';
  } else if (voice.status === 'completed') {
    dotClass = 'is-speaking';
    stateLabel = 'Playing';
  } else if (voice.status === 'needs_user_action') {
    dotClass = 'is-cooldown';
    stateLabel = 'Action needed';
  } else if (voice.status === 'failed' || voice.status === 'error') {
    dotClass = 'is-error';
    stateLabel = 'Failed';
  } else if (voice.status === 'speaking') {
    dotClass = 'is-speaking';
    stateLabel = 'Speaking';
  } else if (voice.status === 'preparing_speech') {
    dotClass = 'is-thinking';
    stateLabel = 'Preparing';
  } else if (voice.status === 'connecting') {
    dotClass = 'is-connecting';
    stateLabel = 'Connecting';
  } else if (voice.status === 'cooldown') {
    dotClass = 'is-cooldown';
    stateLabel = 'Resting';
  }

  return (
    <View w={width} h={SIZE.voice.h} className="compact compact--voice">
      <span className={`compact-voice-dot ${dotClass}`} />
      <div className="compact-voice-bars">
        {Array.from({ length: 6 }).map((_, i) => (
          <span
            key={i}
            className={`compact-voice-bar ${dotClass}`}
            style={{
              height: `${Math.max(4, Math.round((voice.waveformData?.[i * 2] || 0.1) * 22))}px`,
            }}
          />
        ))}
      </div>
      <span className="compact__title">{assistantName}: {stateLabel}</span>
    </View>
  );
}

function IosBatteryCapsule({ percent = 100, color = '#30D158', trackColor = 'rgba(48, 209, 88, 0.28)', charging = false, size = 'lg', animateFromZero = false }) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  const isSm = size === 'sm';
  const w = isSm ? 18 : 28;
  const h = isSm ? 9 : 13;
  const rx = isSm ? 2.5 : 4;
  const nubW = isSm ? 1.5 : 2;
  const nubH = isSm ? 4 : 5;
  const clipId = `ios-bat-clip-${size}-${charging ? 'c' : 'b'}`;
  const targetW = (w * pct) / 100;

  return (
    <span className={`ios-bat-cap${isSm ? ' is-sm' : ''}`} style={{ width: w + nubW + 2, height: h }}>
      <svg width={w + nubW + 2} height={h} viewBox={`0 0 ${w + nubW + 2} ${h}`} style={{ display: 'block' }}>
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width={w} height={h} rx={rx} />
          </clipPath>
        </defs>
        <rect x="0" y="0" width={w} height={h} rx={rx} fill={trackColor} />
        <g clipPath={`url(#${clipId})`}>
          <motion.rect
            x="0"
            y="0"
            height={h}
            fill={color}
            initial={animateFromZero ? { width: 0 } : false}
            animate={{ width: targetW }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          />
        </g>
        <rect
          x={w + 1}
          y={(h - nubH) / 2}
          width={nubW}
          height={nubH}
          rx={0.8}
          fill={trackColor}
        />
      </svg>
      {charging && isSm && (
        <span className="ios-bat-bolt-wrap" aria-hidden="true">
          <motion.svg
            width={7}
            height={7}
            viewBox="0 0 24 24"
            fill="#ffffff"
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: [0.4, 1.15, 1], opacity: 1 }}
            transition={{ duration: 0.38 }}
          >
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
          </motion.svg>
        </span>
      )}
    </span>
  );
}

function PowerPillView({ power, width }) {
  if (!power) return null;
  const isCharging = power.type === 'charging';
  const pct = Math.max(0, Math.min(100, Math.round(Number(power.percent) || 0)));
  const lowColor = power.level === 'critical' || pct <= 10 ? '#FF453A' : '#FF5A4E';
  const lowTrack = 'rgba(255, 69, 58, 0.3)';

  if (isCharging) {
    return (
      <View w={width} h={36} className="power-pill">
        <div className="power-pill__inner">
          <span className="power-pill__label">Charging</span>
          <div className="power-pill__right">
            <span className="power-pill__pct" style={{ color: '#30D158' }}>
              {pct}%
            </span>
            <IosBatteryCapsule
              percent={pct}
              color="#30D158"
              trackColor="rgba(48, 209, 88, 0.28)"
              size="lg"
              animateFromZero
            />
          </div>
        </div>
      </View>
    );
  }

  return (
    <View w={width} h={50} className="power-pill power-pill--low">
      <motion.div
        key={`power-${power.seq}`}
        className="power-pill__inner"
        animate={{ x: [0, -4, 4, -2, 2, 0] }}
        transition={{ duration: 0.36, ease: 'easeOut' }}
      >
        <div className="power-pill__low-text">
          <span className="power-pill__label">{pct}% Battery</span>
          <span className="power-pill__sub">Plug in charger</span>
        </div>
        <div className="power-pill__low-halo">
          <motion.span
            className="power-pill__low-ring"
            animate={{ scale: [0.85, 1.15, 0.85], opacity: [0.45, 0.12, 0.45] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
          />
          <IosBatteryCapsule
            percent={pct}
            color={lowColor}
            trackColor={lowTrack}
            size="lg"
          />
        </div>
      </motion.div>
    </View>
  );
}

function OsdPillView({ osd, width, showPercent, onUserChange, onToggleMute }) {
  const [kick, setKick] = useState(0); // -1 left, 0 rest, 1 right
  const trackRef = useRef(null);
  const draggingRef = useRef(false);
  const lastSendTsRef = useRef(0);

  useEffect(() => {
    if (!osd) return;
    const d = Number(osd.delta) || 0;
    const v = Math.round(Number(osd.value) || 0);
    if ((v >= 100 && d > 0) || (v <= 0 && d < 0)) {
      setKick(d > 0 ? 1 : -1);
      const t = setTimeout(() => setKick(0), 110);
      return () => clearTimeout(t);
    }
  }, [osd?.seq]);

  if (!osd) return null;
  const isBri = osd.type === 'brightness';
  const muted = Boolean(osd.muted) && !isBri;
  const pct = muted ? 0 : Math.max(0, Math.min(100, Math.round(Number(osd.value) || 0)));
  const trackH = osd.thin ? 5 : 14;

  const applyPointer = (clientX, forceSend = false) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextPct = Math.round(ratio * 100);
    const nowTs = Date.now();
    onUserChange?.(osd.type, nextPct, forceSend || nowTs - lastSendTsRef.current > 45);
    if (forceSend || nowTs - lastSendTsRef.current > 45) {
      lastSendTsRef.current = nowTs;
    }
  };

  return (
    <View w={width} h={36} className="osd-pill">
      <motion.div
        className="osd-pill__inner"
        initial={{ opacity: 0, scale: 0.92, y: -3 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: -2 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      >
        <motion.button
          type="button"
          layout
          transition={{ type: 'spring', stiffness: 500, damping: 32 }}
          className="osd-pill__ico-btn"
          onClick={(e) => {
            e.stopPropagation();
            if (!isBri) onToggleMute?.();
          }}
          title={isBri ? `Brightness ${pct}%` : (muted ? 'Unmute' : 'Mute')}
          aria-label={isBri ? 'Brightness' : (muted ? 'Unmute' : 'Mute')}
        >
          {isBri ? (
            <motion.svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              animate={{ rotate: pct * 1.8, scale: 0.92 + (pct / 100) * 0.14 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </motion.svg>
          ) : muted || pct === 0 ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              {pct > 0 && <path d="M14.5 9.2a3.8 3.8 0 0 1 0 5.6" />}
              {pct > 33 && <path d="M17.2 7a7 7 0 0 1 0 10" />}
              {pct > 66 && <path d="M19.8 4.8a10.2 10.2 0 0 1 0 14.4" />}
            </svg>
          )}
        </motion.button>
        <motion.div
          ref={trackRef}
          className="osd-pill__track is-interactive"
          onPointerDown={(e) => {
            e.stopPropagation();
            draggingRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            applyPointer(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            e.stopPropagation();
            applyPointer(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!draggingRef.current) return;
            e.stopPropagation();
            draggingRef.current = false;
            applyPointer(e.clientX, true);
          }}
          onClick={(e) => e.stopPropagation()}
          animate={{
            height: trackH,
            x: kick === 1 ? 5 : kick === -1 ? -5 : 0,
            scaleX: kick !== 0 ? 1.05 : 1,
            scaleY: kick !== 0 ? 0.82 : 1,
          }}
          transition={
            kick !== 0
              ? { type: 'spring', stiffness: 700, damping: 22 }
              : { type: 'spring', stiffness: 450, damping: 32 }
          }
        >
          <motion.div
            className="osd-pill__fill"
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={{ type: 'spring', stiffness: 320, damping: 34, mass: 0.6 }}
          />
        </motion.div>
        {showPercent && (
          <span className="osd-pill__val">{muted ? '0%' : `${pct}%`}</span>
        )}
      </motion.div>
    </View>
  );
}

function ToastView({ toast }) {
  return (
    <View w={SIZE.toast.w} h={SIZE.toast.h} className="toast">
      <Avatar app={toast.app} kind={toast.kind} size={40} />
      <div className="toast__text">
        <div className="toast__title">{toast.title}</div>
        {toast.body && <div className="toast__body">{toast.body}</div>}
      </div>
    </View>
  );
}

function RingView({ ring, actions }) {
  const { item, kind } = ring;
  const isAlarm = kind === 'alarm';
  const timeText = isAlarm ? formatAlarmTime(item.time) : "Time's up";
  const labelText = item.label || (isAlarm ? 'Wake up' : 'Timer');

  return (
    <View w={SIZE.ring.w} h={SIZE.ring.h} className="ringing ios-ringing-island ios-ringing-island--horizontal">
      <div className="ios-ringing-left">
        <div className="ringing-eyes-wrapper">
          <span className="ringing-tick ringing-tick--left-top" />
          <span className="ringing-tick ringing-tick--left-mid" />
          <CompanionEyes size="sm" mood="idle" animationsEnabled />
          <span className="ringing-tick ringing-tick--right-top" />
          <span className="ringing-tick ringing-tick--right-mid" />
        </div>
      </div>

      <div className="ios-ringing-center">
        <span className="ringing__time">{timeText}</span>
        <span className="ringing__sub">{labelText}</span>
      </div>

      <div className="ringing__actions ios-ringing-actions">
        <button
          type="button"
          className="btn btn--soft ios-ringing-btn ios-ringing-btn--snooze"
          onClick={() => actions.snoozeRing(ring)}
        >
          {isAlarm ? 'Snooze' : '+1 min'}
        </button>
        <button
          type="button"
          className="btn btn--hot ios-ringing-btn ios-ringing-btn--stop"
          onClick={() => actions.dismissRing(ring.key)}
        >
          Stop
        </button>
      </div>
    </View>
  );
}

function HoverPreviewView({
  mode,
  media,
  playing,
  nextTimer,
  now,
  voice,
  liveActivity = null,
  musicColor,
  isDynamicMode,
  actions,
  onOpenHub,
  width,
  height,
  hoverPosMs = 0,
  activeLine,
  nextLine,
  volume,
  muted,
  volumeSupported,
  volumeUnavailableReason,
  onVolumeChange,
  onToggleMute,
  reducedMotion,
}) {
  const seekTrackRef = useRef(null);
  const audioOutput = useAudioOutputDevice();
  const [draggingSeek, setDraggingSeek] = useState(false);
  const [optimisticSeekMs, setOptimisticSeekMs] = useState(null);
  const seekClearTimerRef = useRef(null);
  const lastSeekSentAtRef = useRef(0);

  const commitSeek = useCallback((clientX, force = false) => {
    const rect = seekTrackRef.current?.getBoundingClientRect();
    const dur = media?.durationMs || 0;
    if (!rect || rect.width <= 0 || dur <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextMs = Math.round(ratio * dur);
    setOptimisticSeekMs(nextMs);
    if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
    seekClearTimerRef.current = setTimeout(() => setOptimisticSeekMs(null), 1100);
    const ts = Date.now();
    if (force || ts - lastSeekSentAtRef.current >= 90) {
      lastSeekSentAtRef.current = ts;
      if (actions.mediaSeek) {
        actions.mediaSeek(nextMs / 1000);
      } else {
        window.island?.media?.seek?.(nextMs / 1000);
      }
    }
  }, [media?.durationMs, actions]);

  useEffect(() => {
    if (!draggingSeek) return undefined;
    const onMove = (e) => commitSeek(e.clientX, false);
    const onUp = (e) => {
      commitSeek(e.clientX, true);
      setDraggingSeek(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingSeek, commitSeek]);

  useEffect(() => () => {
    if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
  }, []);

  if (mode === 'media' || mode === 'both') {
    const durationMs = Math.max(0, media?.durationMs || 0);
    const effectivePosMs = optimisticSeekMs !== null
      ? optimisticSeekMs
      : Math.min(durationMs || hoverPosMs, Math.max(0, hoverPosMs));
    const progressPct = durationMs > 0 ? Math.min(100, (effectivePosMs / durationMs) * 100) : 0;

    return (
      <View w={width} h={height} className="hover-preview hover-preview--media hover-preview-ios">
        {/* ROW 1: Album Art + Title/Artist + Equalizer */}
        <div className="hover-preview-ios__top">
          <button
            type="button"
            className="hover-preview-ios__meta-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenHub('launcher');
            }}
            title="Open Island Hub"
          >
            <Art src={media.art} seed={`${media.title}${media.artist}`} size={48} radius={12} />
            <div className="hover-preview-ios__meta">
              <div className="hover-preview-ios__title">{media.title || 'Now Playing'}</div>
              <div className="hover-preview-ios__artist">{media.artist || 'Unknown artist'}</div>
            </div>
          </button>
          <div className="hover-preview-ios__eq" aria-hidden="true">
            <Equalizer color={musicColor || 'rgba(255, 255, 255, 0.58)'} playing={playing} />
          </div>
        </div>

        {/* ROW 2: Elapsed + Thick Capsule Seek Bar + Remaining */}
        <div className="hover-preview-ios__progress">
          <span className="hover-preview-ios__time">{formatRemaining(effectivePosMs)}</span>
          <div
            ref={seekTrackRef}
            className={`hover-preview-ios__track${draggingSeek ? ' is-dragging' : ''}`}
            role="slider"
            aria-label="Seek track"
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={effectivePosMs}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              commitSeek(e.clientX, true);
              setDraggingSeek(true);
            }}
          >
            <div
            className="hover-preview-ios__fill"
            style={{ width: `${progressPct}%` }}
          />
          </div>
          <span className="hover-preview-ios__time hover-preview-ios__time--rem">
            {durationMs > 0 ? `-${formatRemaining(Math.max(0, durationMs - effectivePosMs))}` : '-0:00'}
          </span>
        </div>

        {/* ROW 3: Centered Rewind / Play-Pause / Forward + Right Output Icon */}
        <div className="hover-preview-ios__controls">
          <span className="hover-preview-ios__spacer" aria-hidden="true" />
          <div className="hover-preview-ios__transport">
            {isVideoMedia(media, Boolean(activeLine || nextLine)) ? (
              <button
                type="button"
                className="hover-preview-ios__btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const nextSec = Math.max(0, (effectivePosMs - 10000) / 1000);
                  setOptimisticSeekMs(nextSec * 1000);
                  window.island?.media?.seek?.(nextSec);
                }}
                aria-label="Rewind 10 seconds"
                title="Rewind 10s"
              >
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '-0.02em' }}>-10s</span>
              </button>
            ) : (
              <button
                type="button"
                className="hover-preview-ios__btn"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.mediaControl('previous');
                }}
                aria-label="Previous track"
                title="Previous"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M11.5 12L20 17.5v-11L11.5 12zm-9 0L11 17.5v-11L2.5 12z" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="hover-preview-ios__btn hover-preview-ios__btn--play"
              onClick={(e) => {
                e.stopPropagation();
                actions.mediaControl('playPause');
              }}
              aria-label={playing ? 'Pause' : 'Play'}
              title={playing ? 'Pause' : 'Play'}
            >
              {playing ? (
                <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="4.5" width="4.4" height="15" rx="1.4" />
                  <rect x="13.6" y="4.5" width="4.4" height="15" rx="1.4" />
                </svg>
              ) : (
                <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M7.5 4.8a1 1 0 0 1 1.52-.85l10.2 6.2a1 1 0 0 1 0 1.7l-10.2 6.2a1 1 0 0 1-1.52-.85V4.8z" />
                </svg>
              )}
            </button>
            {isVideoMedia(media, Boolean(activeLine || nextLine)) ? (
              <button
                type="button"
                className="hover-preview-ios__btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const maxSec = durationMs > 0 ? durationMs / 1000 : Infinity;
                  const nextSec = Math.min(maxSec, (effectivePosMs + 10000) / 1000);
                  setOptimisticSeekMs(nextSec * 1000);
                  window.island?.media?.seek?.(nextSec);
                }}
                aria-label="Forward 10 seconds"
                title="Forward 10s"
              >
                <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '-0.02em' }}>+10s</span>
              </button>
            ) : (
              <button
                type="button"
                className="hover-preview-ios__btn"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.mediaControl('next');
                }}
                aria-label="Next track"
                title="Next"
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.5 12L4 6.5v11l8.5-5.5zm9 0L13 6.5v11l8.5-5.5z" />
                </svg>
              </button>
            )}
          </div>
          <button
            type="button"
            className="hover-preview-ios__output"
            onClick={(e) => {
              e.stopPropagation();
              onOpenHub('playing');
            }}
            aria-label={isVideoMedia(media, Boolean(activeLine || nextLine)) ? 'Open Now Watching' : 'Open expanded lyrics'}
            title={
              isVideoMedia(media, Boolean(activeLine || nextLine))
                ? `${audioOutput.label ? `${audioOutput.label} · ` : ''}Now Watching`
                : (audioOutput.label ? `${audioOutput.label} · Open Lyrics` : 'Open Lyrics & Player')
            }
          >
            <AudioOutputIcon kind={audioOutput.kind} size={20} />
          </button>
        </div>
      </View>
    );
  }

  if (mode === 'voice') {
    const assistantName = getAssistantName();
    return (
      <View w={width} h={height} className="hover-preview hover-preview--voice">
        <div className="hover-preview__row">
          <div className="hover-preview__meta">
            <div className="hover-preview__title">{assistantName} Voice</div>
            <div className="hover-preview__sub">{voice.status === 'speaking' ? 'Speaking…' : 'Listening…'}</div>
          </div>
          <button
            type="button"
            className="hover-preview__pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              voice.stopSession?.();
            }}
          >
            End
          </button>
        </div>
      </View>
    );
  }

  if (mode === 'timer' && nextTimer) {
    const remaining = nextTimer.fireAt - now;
    const fraction = nextTimer ? remaining / nextTimer.durationMs : 0;
    return (
      <View w={width} h={height} className="hover-preview hover-preview--timer">
        <div className="hover-preview__row">
          <div className="hover-preview__timer-left">
            <Ring fraction={fraction} size={28} color="var(--c-timer)" />
            <div className="hover-preview__meta">
              <div className="hover-preview__title">{nextTimer.label || 'Timer'}</div>
              <div className="hover-preview__sub">{formatRemaining(remaining)} remaining</div>
            </div>
          </div>
          <button
            type="button"
            className="hover-preview__pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenHub('clock');
            }}
          >
            Open
          </button>
        </div>
      </View>
    );
  }

  // Idle Hover Preview: if background Live Activity active, show compact status card
  if (mode === 'activity' && liveActivity) {
    return (
      <View w={width} h={height} className="hover-preview hover-preview--timer">
        <div className="hover-preview__row">
          <div className="hover-preview__timer-left">
            {liveActivity.progress != null ? (
              <Ring fraction={liveActivity.progress / 100} size={28} color="#ffffff" />
            ) : (
              <span className="notch-activity-pulse" aria-hidden="true" />
            )}
            <div className="hover-preview__meta">
              <div className="hover-preview__title">{liveActivity.label}</div>
              <div className="hover-preview__sub">
                {liveActivity.progress != null ? `${liveActivity.progress}% complete` : 'Running in background'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="hover-preview__pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              shelfActions.setSubTab(liveActivity.subTab || 'clips');
              onOpenHub('launcher', 'clipboard');
            }}
          >
            Open
          </button>
        </div>
      </View>
    );
  }

  // Idle Hover Preview: restrained monochrome quick actions
  return (
    <View w={width} h={height} className="hover-preview hover-preview--idle">
      <div className="hover-preview__row">
        <div className="hover-preview__clock-block">
          <span className="hover-preview__clock">{formatClock(now)}</span>
        </div>
        <div className="hover-preview__quick-actions">
          {ENABLE_AI_V2 && (
            <button
              type="button"
              className="hover-preview__pill-btn"
              onClick={(e) => {
                e.stopPropagation();
                voice.startSession();
                onOpenHub('voice');
              }}
              title="Talk to Island (Ctrl+Shift+Space)"
            >
              <Icon.Mic width={12} height={12} />
              <span>Voice</span>
            </button>
          )}
          <button
            type="button"
            className="hover-preview__pill-btn"
            onClick={(e) => {
              e.stopPropagation();
              window.island?.openWorkspace?.();
            }}
            title={ENABLE_AI_V2 ? 'Open AI Workspace' : 'Open Island Studio'}
          >
            <Icon.Sparkles width={12} height={12} />
            <span>{ENABLE_AI_V2 ? 'AI' : 'Studio'}</span>
          </button>
          <button
            type="button"
            className="hover-preview__ctrl-btn"
            onClick={(e) => {
              e.stopPropagation();
              window.island?.openSettings?.();
            }}
            title="Open Settings"
            aria-label="Open Settings"
          >
            <Icon.Sliders width={13} height={13} />
          </button>
        </div>
      </div>
    </View>
  );
}

const measureTextWidth = (text, font = '500 12.5px Geist, -apple-system, sans-serif') => {
  if (!text || typeof document === 'undefined') return 60;
  if (!measureTextWidth.canvas) {
    measureTextWidth.canvas = document.createElement('canvas');
  }
  const context = measureTextWidth.canvas.getContext('2d');
  context.font = font;
  return context.measureText(text).width;
};

export default function Island() {
  const { state: s, actions } = useIsland();
  const voice = useRealtimeVoice({ media: s.media, onControl: actions.mediaControl, schedule: s.schedule });
  const shelfJobs = useShelfJobs();
  const liveActivity = useMemo(() => getCompactLiveActivity(shelfJobs), [shelfJobs]);
  const shelfMood = useMemo(() => getShelfCompanionMood(shelfJobs), [shelfJobs]);
  const clipboardMeta = useMemo(() => getClipboardLayoutMeta(shelfJobs), [shelfJobs]);
  const now = useNow(1000);
  const prefersReducedMotion = useReducedMotion();
  const { appearanceMode, isDynamic: isDynamicMode } = useThemeMode();

  const [notchState, setNotchState] = useState(NOTCH_STATES.COMPACT);
  const hubOpen = notchState === NOTCH_STATES.EXPANDED;
  const setHubOpen = useCallback((openOrFn) => {
    setNotchState((prev) => {
      const wantOpen = typeof openOrFn === 'function' ? openOrFn(prev === NOTCH_STATES.EXPANDED) : Boolean(openOrFn);
      return transitionNotchState(prev, wantOpen ? NOTCH_EVENTS.CLICK : NOTCH_EVENTS.COLLAPSE);
    });
  }, []);

  const [tab, setTab] = useState(s.media?.active ? 'playing' : 'launcher');
  const [hovered, setHovered] = useState(false);
  const [typing, setTyping] = useState(false);
  const [isLyricsFull, setIsLyricsFull] = useState(false);
  const [dock, setDock] = useState({ edge: 'top', preset: 'center', align: 'center' });
  const [visibilityMode, setVisibilityMode] = useState('always');
  const [activeLauncherUtility, setActiveLauncherUtility] = useState(null);
  const [hubPage, setHubPage] = useState(0);
  const [measuredHubHeight, setMeasuredHubHeight] = useState(null);
  const [calClockMode, setCalClockMode] = useState('overview');
  const [osdState, setOsdState] = useState(null);
  const osdTimerRef = useRef(null);
  const osdLastTsRef = useRef(0);
  const osdSeqRef = useRef(0);
  const [powerHud, setPowerHud] = useState(null);
  const powerTimerRef = useRef(null);
  const powerSeqRef = useRef(0);
  const [powerStatus, setPowerStatus] = useState({ isCharging: false, percent: 100 });
  const lastChargingTriggerRef = useRef(0);
  const [showOsdPercent, setShowOsdPercent] = useState(() => {
    try { return localStorage.getItem('island:show-osd-percent') === 'true'; } catch { return false; }
  });

  useEffect(() => {
    let batRef = null;
    const resolvePct = (rawPct) => {
      if (typeof rawPct === 'number' && Number.isFinite(rawPct)) return rawPct;
      if (batRef && typeof batRef.level === 'number') return Math.round(batRef.level * 100);
      if (typeof battery?.level === 'number') return Math.round(battery.level);
      return 100;
    };

    const triggerPowerHud = (evt) => {
      if (!evt) return;
      const pct = resolvePct(evt.percent);
      if (typeof evt.isCharging === 'boolean') {
        setPowerStatus({ isCharging: evt.isCharging, percent: pct });
      } else if (evt.type === 'charging') {
        setPowerStatus({ isCharging: true, percent: pct });
      } else if (evt.type === 'low-battery') {
        setPowerStatus({ isCharging: false, percent: pct });
      }
      if (evt.type !== 'charging' && evt.type !== 'low-battery') return;
      if (evt.type === 'charging') {
        const nowTs = Date.now();
        if (nowTs - lastChargingTriggerRef.current < 2500) return;
        lastChargingTriggerRef.current = nowTs;
      }
      powerSeqRef.current += 1;
      setPowerHud({ ...evt, percent: pct, seq: powerSeqRef.current });
      try {
        const muted = localStorage.getItem('island:power-sound-muted') === 'true';
        const customUrl = evt.type === 'charging'
          ? (localStorage.getItem('island:power-sound-charging-url') || '')
          : (localStorage.getItem('island:power-sound-low-url') || '');
        playPowerSound(evt.type, customUrl, muted);
      } catch {}
      if (powerTimerRef.current) clearTimeout(powerTimerRef.current);
      powerTimerRef.current = setTimeout(() => {
        setPowerHud(null);
      }, evt.type === 'charging' ? 2500 : 3500);
    };

    const onOsdPref = () => {
      try { setShowOsdPercent(localStorage.getItem('island:show-osd-percent') === 'true'); } catch {}
    };
    window.addEventListener('island:osd-prefs-changed', onOsdPref);
    window.addEventListener('storage', onOsdPref);

    let hasBattery = false;
    window.island?.power?.getStatus?.().then((st) => {
      if (st && typeof st.isCharging === 'boolean') {
        hasBattery = true;
        setPowerStatus({ isCharging: st.isCharging, percent: st.percent ?? resolvePct(null) });
      }
    }).catch(() => {});

    // Instant in-process Chromium Battery API listener (guarded so Desktop PCs with no battery never trigger)
    const onBatChargingChange = () => {
      if (!batRef || !hasBattery) return;
      const pct = Math.round((batRef.level ?? 1) * 100);
      if (batRef.charging) {
        triggerPowerHud({ type: 'charging', percent: pct, isCharging: true });
      } else {
        setPowerStatus({ isCharging: false, percent: pct });
      }
    };
    if (typeof navigator !== 'undefined' && navigator.getBattery) {
      navigator.getBattery().then((b) => {
        batRef = b;
        b.addEventListener('chargingchange', onBatChargingChange);
      }).catch(() => {});
    }

    const unsub = window.island?.power?.onEvent?.(triggerPowerHud);
    return () => {
      window.removeEventListener('island:osd-prefs-changed', onOsdPref);
      window.removeEventListener('storage', onOsdPref);
      if (batRef) batRef.removeEventListener('chargingchange', onBatChargingChange);
      if (typeof unsub === 'function') unsub();
      if (powerTimerRef.current) clearTimeout(powerTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const unsub = window.island?.osd?.onUpdate?.((payload) => {
      if (!payload || (payload.type !== 'volume' && payload.type !== 'brightness')) return;
      const nowTs = Date.now();
      const thin = nowTs - osdLastTsRef.current < 900;
      osdLastTsRef.current = nowTs;
      osdSeqRef.current += 1;
      setOsdState({ ...payload, thin, seq: osdSeqRef.current });
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  // Auto-dismiss OSD after 1.4s when not hovered
  useEffect(() => {
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    if (!osdState || hovered) return undefined;
    osdTimerRef.current = setTimeout(() => {
      setOsdState(null);
    }, 1400);
    return () => {
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    };
  }, [osdState, hovered]);
  const [schedRightTab, setSchedRightTab] = useState('alarms');
  const [droppedClipboardItem, setDroppedClipboardItem] = useState(null);
  const [isDragOverNotch, setIsDragOverNotch] = useState(false);
  const lastNotchDragTsRef = useRef(0);
  const openedByHoverRef = useRef(false);

  useEffect(() => {
    const onUtilChange = (e) => {
      if (e.detail?.activeUtility !== undefined) {
        setActiveLauncherUtility(e.detail.activeUtility || null);
      }
      if (e.detail?.droppedItem) {
        setDroppedClipboardItem(e.detail.droppedItem);
      }
    };
    const onHubPageChange = (e) => {
      if (typeof e.detail?.hubPage === 'number') {
        setHubPage(e.detail.hubPage);
      }
    };
    const onHubHeightChange = (e) => {
      if (typeof e.detail?.height === 'number') {
        setMeasuredHubHeight(e.detail.height);
      }
    };
    const onCalClockMode = (e) => {
      if (typeof e.detail?.mode === 'string') {
        setCalClockMode(e.detail.mode);
      }
      if (typeof e.detail?.rightTab === 'string') {
        setSchedRightTab(e.detail.rightTab);
      }
    };
    window.addEventListener('island:utility-change', onUtilChange);
    window.addEventListener('island:hub-page-change', onHubPageChange);
    window.addEventListener('island:hub-content-height', onHubHeightChange);
    window.addEventListener('island:cal-clock-mode', onCalClockMode);
    return () => {
      window.removeEventListener('island:utility-change', onUtilChange);
      window.removeEventListener('island:hub-page-change', onHubPageChange);
      window.removeEventListener('island:hub-content-height', onHubHeightChange);
      window.removeEventListener('island:cal-clock-mode', onCalClockMode);
    };
  }, []);

  // Bulletproof watchdog: clears drop-hover immediately if cursor leaves notch or drag cancels outside
  useEffect(() => {
    if (!isDragOverNotch) return undefined;
    const clearDropHover = () => setIsDragOverNotch(false);
    const onDocLeave = (e) => {
      if (!e.relatedTarget) setIsDragOverNotch(false);
    };
    const timer = setInterval(() => {
      if (Date.now() - lastNotchDragTsRef.current > 130) {
        setIsDragOverNotch(false);
      }
    }, 55);
    window.addEventListener('dragend', clearDropHover);
    window.addEventListener('drop', clearDropHover);
    window.addEventListener('blur', clearDropHover);
    document.addEventListener('dragleave', onDocLeave);
    return () => {
      clearInterval(timer);
      window.removeEventListener('dragend', clearDropHover);
      window.removeEventListener('drop', clearDropHover);
      window.removeEventListener('blur', clearDropHover);
      document.removeEventListener('dragleave', onDocLeave);
    };
  }, [isDragOverNotch]);

  useEffect(() => {
    if (notchState !== NOTCH_STATES.EXPANDED || tab !== 'launcher') {
      setActiveLauncherUtility(null);
      if (notchState !== NOTCH_STATES.EXPANDED) {
        setDroppedClipboardItem(null);
      }
    }
  }, [notchState, tab]);
  const [idlePrefs, setIdlePrefs] = useState(getIdleNotchPrefs);
  const [battery, setBattery] = useState({ level: 85, charging: false });
  const [cpuPercent, setCpuPercent] = useState(14);
  const [taskStats, setTaskStats] = useState(getTaskStats);
  const [volume, setVolume] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = Number(localStorage.getItem('island_music_volume'));
      return Number.isFinite(saved) && saved > 0 && saved <= 100 ? saved : 75;
    }
    return 75;
  });
  const [muted, setMuted] = useState(false);
  const [volumeSupported, setVolumeSupported] = useState(true);
  const [volumeUnavailableReason, setVolumeUnavailableReason] = useState('');
  const lastKnownVolumeRef = useRef(volume > 0 ? volume : 75);

  const handleVolumeChange = useCallback((nextVal, meta = {}) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(nextVal))));
    if (!Number.isFinite(clamped)) return;
    const prevKnown = lastKnownVolumeRef.current;
    setVolume(clamped);
    if (clamped > 0) {
      setMuted(false);
      lastKnownVolumeRef.current = clamped;
      if (typeof window !== 'undefined' && meta?.phase !== 'move') {
        localStorage.setItem('island_music_volume', String(clamped));
      }
    }
    if (window.island?.media?.setVolume) {
      window.island.media.setVolume(clamped).then((res) => {
        if (!res) return;
        if (res.coalesced) return;
        if (res.ok === false || res.supported === false) {
          setVolumeSupported(false);
          setVolumeUnavailableReason(res.reason || 'Volume control unavailable for this source');
          setVolume(prevKnown);
          return;
        }
        setVolumeSupported(true);
        setVolumeUnavailableReason('');
      }).catch(() => {});
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      const restoreVol = lastKnownVolumeRef.current > 0 ? lastKnownVolumeRef.current : 75;
      if (!next) {
        setVolume(restoreVol);
      }
      window.island?.media?.setMute?.(next)?.then((res) => {
        if (!res) return;
        if (res.ok === false || res.supported === false) {
          setVolumeSupported(false);
          setVolumeUnavailableReason(res.reason || 'Mute unavailable for this source');
          return;
        }
        setVolumeSupported(true);
        setVolumeUnavailableReason('');
      })?.catch?.(() => {});
      return next;
    });
  }, []);

  // Sync real per-app volume from Windows audio session / companion when media becomes active
  useEffect(() => {
    if (!s.media?.active) return undefined;
    let cancelled = false;
    const syncExternalVolume = () => {
      window.island?.media?.getVolume?.().then((res) => {
        if (cancelled || !res) return;
        if (res.supported === false) {
          setVolumeSupported(false);
          setVolumeUnavailableReason(res.reason || 'Volume control unavailable for this source');
          return;
        }
        setVolumeSupported(true);
        setVolumeUnavailableReason('');
        if (Number.isFinite(res.volume)) {
          if (res.volume > 0) lastKnownVolumeRef.current = res.volume;
          setVolume(res.volume);
        }
        if (typeof res.muted === 'boolean') setMuted(res.muted);
      }).catch(() => {});
    };
    syncExternalVolume();
    const unsubVol = window.island?.on?.('media:volume-changed', (data) => {
      if (Number.isFinite(data?.volume)) {
        if (data.volume > 0) lastKnownVolumeRef.current = data.volume;
        setVolume(data.volume);
      }
      if (typeof data?.muted === 'boolean') setMuted(data.muted);
    });
    return () => {
      cancelled = true;
      unsubVol?.();
    };
  }, [s.media?.active, s.media?.app, notchState]);

  useEffect(() => {
    const onIdlePrefsChanged = (e) => {
      if (e?.detail) setIdlePrefs(e.detail);
      else setIdlePrefs(getIdleNotchPrefs());
    };
    window.addEventListener('island:idle-prefs-changed', onIdlePrefsChanged);

    let bc = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('island_idle_prefs_channel');
        bc.onmessage = (event) => {
          if (event.data) {
            setIdlePrefs(event.data);
          }
        };
      } catch {}
    }

    const onStorage = (e) => {
      if (e.key === 'island_idle_notch_prefs') {
        setIdlePrefs(getIdleNotchPrefs());
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      window.removeEventListener('island:idle-prefs-changed', onIdlePrefsChanged);
      window.removeEventListener('storage', onStorage);
      if (bc) bc.close();
    };
  }, []);

  useEffect(() => {
    // Battery API
    if (typeof navigator !== 'undefined' && navigator.getBattery) {
      navigator.getBattery().then((b) => {
        setBattery({ level: Math.round(b.level * 100), charging: b.charging });
        const onLevel = () => setBattery({ level: Math.round(b.level * 100), charging: b.charging });
        b.addEventListener('levelchange', onLevel);
        b.addEventListener('chargingchange', onLevel);
      }).catch(() => {});
    }

    // Tasks listener
    const onTasksChanged = () => {
      setTaskStats(getTaskStats());
    };
    window.addEventListener('island:tasks-changed', onTasksChanged);

    // CPU telemetry sampling
    let cpuTimer = null;
    if (window.island?.getSystemDiagnostics) {
      const pollCpu = () => {
        window.island.getSystemDiagnostics().then((res) => {
          if (res?.ok && res.cpu) {
            if (res.cpuPercent != null) setCpuPercent(res.cpuPercent);
            else if (res.cpu.user != null) {
              // Lightweight user CPU sampling approximation
              const pct = Math.min(100, Math.max(5, Math.round((res.cpu.user / 1000000) % 25 + 8)));
              setCpuPercent(pct);
            }
          }
        }).catch(() => {});
      };
      pollCpu();
      cpuTimer = setInterval(pollCpu, 5000);
    }

    return () => {
      window.removeEventListener('island:tasks-changed', onTasksChanged);
      if (cpuTimer) clearInterval(cpuTimer);
    };
  }, []);

  const hoverEnterTimerRef = useRef(null);
  const hoverLeaveTimerRef = useRef(null);

  const clearHoverTimers = useCallback(() => {
    if (hoverEnterTimerRef.current) {
      clearTimeout(hoverEnterTimerRef.current);
      hoverEnterTimerRef.current = null;
    }
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoverTimers(), [clearHoverTimers]);

  // Sync dock position and notch visibility mode from Electron
  useEffect(() => {
    if (window.island?.getWindowDock) {
      window.island.getWindowDock().then((d) => {
        if (d && d.edge) setDock(d);
      }).catch(() => {});
    }
    if (window.island?.getNotchVisibilityMode) {
      window.island.getNotchVisibilityMode().then((m) => {
        if (m) setVisibilityMode(m);
      }).catch(() => {});
    }
    if (!window.island?.on) return undefined;

    const unsubDock = window.island.on('window:dock-changed', (d) => {
      if (d && d.edge) setDock(d);
    });
    const unsubVis = window.island.on('notch:visibility-changed', (data) => {
      if (data?.mode) setVisibilityMode(data.mode);
    });
    return () => {
      unsubDock?.();
      unsubVis?.();
    };
  }, []);

  const { schedule = [], inbox = [], media = { active: false }, toast, rings = [] } = s || {};
  const ring = rings[0] || null;
  const nextTimer = useMemo(
    () => (schedule || []).filter((i) => i.kind === 'timer').sort((a, b) => a.fireAt - b.fireAt)[0] || null,
    [schedule],
  );
  const playing = media.active && media.status === 'playing';
  const unread = (inbox || []).filter((n) => !n.read).length;

  // Companion mood reactions to meaningful events
  const [musicArriving, setMusicArriving] = useState(false);
  const prevMediaActiveRef = useRef(Boolean(media.active));
  useEffect(() => {
    if (media.active && !prevMediaActiveRef.current) {
      setMusicArriving(true);
      const t = setTimeout(() => setMusicArriving(false), 750);
      prevMediaActiveRef.current = true;
      return () => clearTimeout(t);
    }
    prevMediaActiveRef.current = Boolean(media.active);
    return undefined;
  }, [media.active]);

  let companionMood = 'idle';
  if (ring) companionMood = 'timer_complete';
  else if (voice.status !== 'idle') companionMood = 'voice';
  else if (toast) companionMood = 'notification';
  else if (shelfMood) companionMood = shelfMood;
  else if (musicArriving) companionMood = 'music_arriving';

  // Live position interpolation & cached lyrics for Hover Preview
  const [hoverTickNow, setHoverTickNow] = useState(Date.now);
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => setHoverTickNow(Date.now()), 50);
    return () => clearInterval(id);
  }, [playing]);

  const hoverPosMs = media.active
    ? Math.max(0, (media.positionMs || (media.positionSec || 0) * 1000) + (playing && media.updatedAt ? Math.max(0, hoverTickNow - media.updatedAt) : 0))
    : 0;
  const { lyricsData, activeLineIndex } = useLyrics(media, hoverPosMs);
  const activeHoverLine = lyricsData?.lines && activeLineIndex >= 0 ? lyricsData.lines[activeLineIndex] : null;
  const nextHoverLine = lyricsData?.lines && activeLineIndex >= 0 ? (lyricsData.lines[activeLineIndex + 1] || null) : null;

  let mode = 'idle';
  if (ring) mode = 'ring';
  else if (hubOpen) mode = 'hub';
  else if (ENABLE_AI_V2 && voice.status !== 'idle') mode = 'voice';
  else if (toast) mode = 'toast';
  else if (powerHud && notchState !== NOTCH_STATES.EXPANDED && !hubOpen) mode = 'power';
  else if (osdState && notchState !== NOTCH_STATES.EXPANDED && !hubOpen) mode = 'osd';
  else if (liveActivity && (liveActivity.kind === 'download' || liveActivity.kind === 'convert' || liveActivity.kind === 'p2p' || liveActivity.kind === 'done')) mode = 'activity';
  else if (nextTimer && media.active) mode = 'both';
  else if (nextTimer) mode = 'timer';
  else if (media.active) mode = 'media';
  else if (liveActivity) mode = 'activity';

  const { isHidden, isPeeking } = evaluateNotchVisibility({
    visibilityMode,
    notchState,
    hasActiveMedia: Boolean(media.active || media.title),
    hasActiveTimer: Boolean(nextTimer || liveActivity),
    hasActiveVoice: voice.status !== 'idle',
    hasUrgentAlert: Boolean(ring || toast || osdState || powerHud),
    hovered,
  });

  const getDynamicHubHeight = () => {
    switch (tab) {
      case 'launcher':
        return 166;
      case 'voice':
        return 340;
      case 'playing':
        if (isLyricsFull === 'favorites') return 380;
        if (isLyricsFull === 'lyrics' || isLyricsFull === true) return 390;
        if (isLyricsFull === 'cinema') return 315;
        if (!media.active) return 240;
        return 276;
      case 'clock': {
        const count = schedule.length;
        if (count === 0) return 214;
        return Math.min(384, 214 + count * 56);
      }
      case 'inbox': {
        const count = inbox.length;
        if (count === 0) return 175;
        return Math.min(340, 105 + count * 58);
      }
      case 'pet':
        return 410;
      case 'settings':
        return 355;
      default:
        return 280;
    }
  };

  const { width, height: calcHeight, bottomRadius } = computeNotchDimensions({
    notchState,
    mode,
    isPeeking,
    mediaTitle: media?.title || '',
    timerLabel: mode === 'power' ? (powerHud?.type || 'charging') : (nextTimer?.label || ''),
    activityLabel: liveActivity?.label || '',
    tab,
    isLyricsFull,
    hasActiveMedia: media.active,
    scheduleCount: schedule.length,
    alarmCount: schedule.filter((i) => i.kind === 'alarm').length,
    inboxCount: inbox.length,
    idlePrefs,
    measureTextFn: measureTextWidth,
    activeUtility: activeLauncherUtility,
    clipboardMeta,
    isDropTarget: isDragOverNotch,
    hubPage,
    shelfSubTab: shelfJobs.subTab,
    hasConvFile: Boolean(shelfJobs.convFile),
    convCropOpen: Boolean(shelfJobs.convCropOpen),
    measuredHubHeight,
    calClockMode,
    schedRightTab,
  });

  // Dynamic Liquid Metaballs user preference (dynamic/white/off)
  const [metaballsMode, setMetaballsMode] = useState(() => {
    try {
      return localStorage.getItem('island_metaballs_mode') || 'dynamic';
    } catch {
      return 'dynamic';
    }
  });

  useEffect(() => {
    const handleMetaballsChange = (e) => {
      if (e.detail) setMetaballsMode(e.detail);
    };
    window.addEventListener('island:metaballs-mode-changed', handleMetaballsChange);

    let unsub;
    if (window.island?.on) {
      unsub = window.island.on('aura:settings-changed', (s) => {
        if (s?.mode) setMetaballsMode(s.mode);
      });
    }
    return () => {
      window.removeEventListener('island:metaballs-mode-changed', handleMetaballsChange);
      unsub?.();
    };
  }, []);

  const height = (notchState === NOTCH_STATES.EXPANDED || mode === 'hub') && mode !== 'ring' && mode !== 'toast'
    ? (tab === 'playing' && !isLyricsFull && media.active ? 252 : calcHeight)
    : calcHeight;

  const handleNotchPointerEnter = useCallback(() => {
    setHovered(true);
    clearHoverTimers();
    hoverEnterTimerRef.current = setTimeout(() => {
      hoverEnterTimerRef.current = null;
      if (mode === 'idle' && notchState === NOTCH_STATES.COMPACT) {
        openedByHoverRef.current = true;
        if (!s.media?.active && tab === 'playing') setTab('launcher');
        setIsLyricsFull(false);
        setNotchState((prev) => transitionNotchState(prev, NOTCH_EVENTS.CLICK));
        return;
      }
      setNotchState((prev) => transitionNotchState(prev, NOTCH_EVENTS.POINTER_ENTER_READY));
    }, 140);
  }, [clearHoverTimers, mode, notchState, s.media?.active, tab]);

  const handleNotchPointerLeave = useCallback(() => {
    setHovered(false);
    clearHoverTimers();
    hoverLeaveTimerRef.current = setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      if (openedByHoverRef.current && !pinnedRef.current) {
        openedByHoverRef.current = false;
        setNotchState((prev) => transitionNotchState(prev, NOTCH_EVENTS.COLLAPSE));
        return;
      }
      setNotchState((prev) => transitionNotchState(prev, NOTCH_EVENTS.POINTER_LEAVE_READY));
    }, 220);
  }, [clearHoverTimers]);

  const dragRef = useRef({
    active: false,
    startX: 0,
    lastX: 0,
    hasMoved: false,
    pointerId: null,
  });

  const openHub = useCallback((nextTab, nextUtility = undefined) => {
    clearHoverTimers();
    openedByHoverRef.current = false;
    if (nextUtility !== undefined) setActiveLauncherUtility(nextUtility);
    if (nextTab) setTab(nextTab);
    else if (!s.media?.active && tab === 'playing') setTab('launcher');
    setIsLyricsFull(false);
    setNotchState((prev) => transitionNotchState(prev, NOTCH_EVENTS.CLICK));
  }, [s.media?.active, tab, clearHoverTimers]);

  const isPinnedOpen = hubOpen && tab === 'launcher' && (activeLauncherUtility === 'clipboard' || activeLauncherUtility === 'assistant') && shelfJobs.pinned;
  const pinnedRef = useRef(isPinnedOpen);
  pinnedRef.current = isPinnedOpen;

  const expandedAtRef = useRef(0);
  const prevHubOpenRef = useRef(hubOpen);

  // Sync expanded state with Electron window focus
  useEffect(() => {
    if (hubOpen) {
      expandedAtRef.current = Date.now();
    }
    window.island?.setIslandExpanded?.(hubOpen);
  }, [hubOpen]);

  // When the expanded hub collapses, reset Full Lyrics full-height state to ensure
  // next expansion/reopening recovers clean compact player bounds.
  // The active voice session (Speaking / Thinking / Listening) persists seamlessly in the background!
  useEffect(() => {
    if (!hubOpen) {
      setIsLyricsFull(false);
      if (shelfJobs.pinned) shelfActions.setPinned(false);
    }
    if (prevHubOpenRef.current && !hubOpen) {
      window.island?.logLifecycle?.('hub:dismissed_session_preserved', {
        voiceStatus: voice.status,
      });
    }
    prevHubOpenRef.current = hubOpen;
  }, [hubOpen, voice.status, shelfJobs.pinned]);

  // Click-outside dismissal: when the OS window blurs (user clicked Chrome, desktop, taskbar)
  useEffect(() => {
    if (!window.island?.on) return undefined;
    return window.island.on('window:blur', () => {
      if (pinnedRef.current) return;
      // Grace period: ignore blur events that arrive right as the window is expanding (within 450ms)
      if (Date.now() - expandedAtRef.current < 450) {
        window.island?.logLifecycle?.('window:blur:ignored_grace_period', {
          deltaMs: Date.now() - expandedAtRef.current,
        });
        return;
      }
      window.island?.logLifecycle?.('window:blur:dismiss_hub');
      setHubOpen(false);
    });
  }, []);

  // Click-outside inside the overlay window and Escape key dismissal
  useEffect(() => {
    if (!hubOpen) return undefined;
    const onWindowPointerDown = (e) => {
      if (pinnedRef.current) return;
      const el = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (!el || (!el.closest('.island') && !el.closest('.pet-container') && !el.closest('.lyrics-settings-popover') && !el.closest('.np__lyrics-popover') && !el.closest('[data-hit]'))) {
        window.island?.logLifecycle?.('hub:dismiss_pointerdown_outside');
        setHubOpen(false);
      }
    };
    const onWindowKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (document.querySelector('.lyrics-settings-popover')) {
          return;
        }
        window.island?.logLifecycle?.('hub:dismiss_escape_key');
        setHubOpen(false);
      }
    };
    window.addEventListener('pointerdown', onWindowPointerDown);
    window.addEventListener('keydown', onWindowKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown);
      window.removeEventListener('keydown', onWindowKeyDown);
    };
  }, [hubOpen]);

  // Listen for navigation events (e.g. from voice music handoff to 'playing')
  useEffect(() => {
    const handleNav = (e) => {
      if (e.detail?.tab) {
        setTab(e.detail.tab);
        // Only open the hub if explicitly requested; if already dismissed, stay in compact mode
        if (e.detail.openHub && !hubOpen) {
          setHubOpen(true);
        }
      }
    };
    const handleDismissVoice = () => {
      setHubOpen(false);
    };
    window.addEventListener('island:navigate', handleNav);
    window.addEventListener('island:dismiss-voice', handleDismissVoice);
    return () => {
      window.removeEventListener('island:navigate', handleNav);
      window.removeEventListener('island:dismiss-voice', handleDismissVoice);
    };
  }, [hubOpen]);

  // Hotkey / tray / second launch listeners (supports both hub:toggle and hub:open)
  useEffect(() => {
    if (!window.island?.on) return undefined;

    const unregToggle = window.island.on('hub:toggle', () => {
      window.island?.logLifecycle?.('hub:toggle:received', { hubOpen });
      setHubOpen((open) => !open);
    });

    const unregOpen = window.island.on('hub:open', (preferredTab) => {
      window.island?.logLifecycle?.('hub:open:received', { preferredTab, hubOpen });
      openHub(typeof preferredTab === 'string' ? preferredTab : undefined);
    });

    return () => {
      unregToggle?.();
      unregOpen?.();
    };
  }, [openHub, hubOpen]);

  // Global AI shortcut listener (Ctrl+Shift+Space)
  useEffect(() => {
    if (!window.island?.on) return undefined;
    return window.island.on('voice:toggle', () => {
      window.island?.logLifecycle?.('voice:toggle:received', {
        hubOpen,
        tab,
        voiceStatus: voice.status,
      });
      const target = localStorage.getItem('island_ai_shortcut_target') || 'notch';
      if (target === 'workspace') {
        window.island?.openWorkspace?.();
        return;
      }
      if (target === 'companion') {
        window.island?.openCompanion?.({ wake: true });
        return;
      }
      if (!hubOpen) {
        openHub('launcher', 'assistant');
      } else if (tab === 'launcher' && activeLauncherUtility === 'assistant') {
        setHubOpen(false);
      } else {
        openHub('launcher', 'assistant');
      }
    });
  }, [hubOpen, tab, activeLauncherUtility, voice, openHub]);

  // Toasts: auto-dismiss (paused while hovered); skip them while the hub is already open.
  useEffect(() => {
    if (!toast) return undefined;
    if (hubOpen) {
      actions.dropToast();
      return undefined;
    }
    if (hovered) return undefined;
    const id = setTimeout(() => actions.clearToast(toast.id), toast.timeoutMs || 5000);
    return () => clearTimeout(id);
  }, [toast, hovered, hubOpen, actions]);

  const ringing = Boolean(ring);
  const preDuckVolumeRef = useRef(null);
  const currentVolumeRef = useRef(volume);
  const mediaActiveRef = useRef(Boolean(media?.active));
  const volumeFadeTimerRef = useRef(null);
  const handleVolumeChangeRef = useRef(handleVolumeChange);

  useEffect(() => {
    currentVolumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    mediaActiveRef.current = Boolean(media?.active);
  }, [media?.active]);

  useEffect(() => {
    handleVolumeChangeRef.current = handleVolumeChange;
  }, [handleVolumeChange]);

  const stopVolumeFade = () => {
    if (volumeFadeTimerRef.current) {
      clearInterval(volumeFadeTimerRef.current);
      volumeFadeTimerRef.current = null;
    }
  };

  const runVolumeFade = (fromVol, toVol, durationMs, stepMs, easingFn) => {
    stopVolumeFade();
    const start = Math.max(0, Math.min(100, Math.round(fromVol)));
    const end = Math.max(0, Math.min(100, Math.round(toVol)));
    if (start === end) return;
    const totalSteps = Math.max(2, Math.round(durationMs / stepMs));
    let step = 0;
    let lastSent = start;
    volumeFadeTimerRef.current = setInterval(() => {
      step += 1;
      const t = Math.min(1, step / totalSteps);
      const eased = easingFn(t);
      const nextVol = Math.round(start + (end - start) * eased);
      if (nextVol !== lastSent || step >= totalSteps) {
        lastSent = nextVol;
        handleVolumeChangeRef.current?.(nextVol);
      }
      if (step >= totalSteps) {
        stopVolumeFade();
      }
    }, stepMs);
  };

  useEffect(() => {
    if (ringing) {
      const res = startChime(ring?.sound || 'Soft chime');
      if (res && res.ok === false) {
        console.warn('[Island] Audio chime could not play:', res.error);
      }
      // Smooth iOS-style audio ducking: ease down over ~720ms (avoiding overly fast PowerShell floods)
      const curVol = currentVolumeRef.current;
      if (mediaActiveRef.current && curVol > 20) {
        if (preDuckVolumeRef.current == null) {
          preDuckVolumeRef.current = curVol;
        }
        const ducked = Math.max(15, Math.round(preDuckVolumeRef.current * 0.25));
        const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
        runVolumeFade(curVol, ducked, 720, 90, easeOutCubic);
      }
    } else {
      stopChime();
      // Smooth iOS-style audio restore: ease back up over ~1400ms
      if (preDuckVolumeRef.current != null) {
        const targetVol = preDuckVolumeRef.current;
        preDuckVolumeRef.current = null;
        const startVol = currentVolumeRef.current;
        const easeInOutCubic = (t) =>
          t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        runVolumeFade(startVol, targetVol, 1400, 100, easeInOutCubic);
      }
    }
    return () => {
      stopChime();
      stopVolumeFade();
    };
  }, [ringing]);

  const [dynamicColor, setDynamicColor] = useState(null);
  const colorArtRef = useRef(null);

  useEffect(() => {
    if (!media.active) {
      setDynamicColor(null);
      colorArtRef.current = null;
      return;
    }
    if (!media.art) {
      // Temporary gap: preserve current extracted color briefly, avoid harsh flash
      return;
    }
    if (colorArtRef.current === media.art) return;
    colorArtRef.current = media.art;
    let cancelled = false;
    extractCoverColor(media.art, (extracted) => {
      if (!cancelled && extracted) {
        setDynamicColor(extracted);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [media.active, media.art]);

  const isVideo = isVideoMedia(media);
  const { ambientColor: videoAmbientColor, stream: videoStream, streamActive: videoStreamActive, youtubeId } = useVideoAmbient(media, playing);

  const defaultThemeColor = 'rgba(226, 232, 240, 0.88)';
  const fallbackMusicColor = (media.active && !media.art)
    ? `hsl(${hueFrom(`${media.title}${media.artist}`)} 62% 68%)`
    : defaultThemeColor;
  const musicColor = !isDynamicMode
    ? defaultThemeColor
    : (isVideo && videoAmbientColor)
      ? videoAmbientColor
      : (dynamicColor || fallbackMusicColor);

  // Sync Windows system accent color to CSS root variables for external references if needed
  useEffect(() => {
    if (s.systemAccent) {
      document.documentElement.style.setProperty('--c-info', s.systemAccent);
      document.documentElement.style.setProperty('--windows-accent', s.systemAccent);
    }
  }, [s.systemAccent]);

  let accent = defaultThemeColor;
  if (ring) accent = ring.kind === 'alarm' ? 'var(--c-alarm)' : 'var(--c-timer)';
  else if (mode === 'toast') accent = kindColor(toast.kind);
  else if (mode === 'timer') accent = 'var(--c-timer)';
  else if (isDynamicMode && (mode === 'media' || mode === 'both' || (mode === 'hub' && media.active))) accent = musicColor;

  const onIslandPointerDown = (e) => {
    if (e.button !== 0) return;
    openedByHoverRef.current = false;
    if (e.target.closest('button, input, textarea, a, [role="button"], [role="tab"], .interactive, .mini-lyrics, .precision-lyric-container, .full-lyrics__scroller, .lyrics-settings-popover, .np__scrubber, .seek-bar, .cinema-hud, .full-lyrics__body')) {
      return;
    }

    // Simple click inside an already open hub should not re-trigger mode changes
    if (notchState === NOTCH_STATES.EXPANDED || mode === 'hub') return;

    // Expand into corresponding Hub control center tab
    if (mode === 'activity') {
      if (liveActivity?.subTab) shelfActions.setSubTab(liveActivity.subTab);
      openHub('launcher', 'clipboard');
    } else if (mode === 'idle') openHub('launcher');
    else if (mode === 'voice') openHub('voice');
    else if (mode === 'media' || mode === 'both') openHub('launcher');
    else if (mode === 'timer') openHub('clock');
    else if (mode === 'toast') {
      openHub('inbox');
      actions.clearToast(toast.id);
    }
  };

  const idleFlags = resolveIdleDisplayFlags(idlePrefs);
  const isIdleBlack = mode === 'idle' && !media.active;
  const isPitchBlack = !media.active;

  let cachedWeather = null;
  const needsWeather = idleFlags.showWeather || idleFlags.leftWidget === 'weather' || idleFlags.rightWidget === 'weather';
  if (needsWeather && typeof window !== 'undefined') {
    try {
      const rawW = localStorage.getItem('island_weather_cache');
      if (rawW) cachedWeather = JSON.parse(rawW);
    } catch {}
  }

  let view;
  if (isDragOverNotch && notchState !== NOTCH_STATES.EXPANDED && mode !== 'hub') {
    view = (
      <View w={width} h={height} className="notch-drop-zone notch-drop-zone--reactive">
        <div className="notch-drop-zone__eyes">
          <CompanionEyes
            mood="music_arriving"
            size="sm"
            animationsEnabled={idleFlags.companionAnimations}
          />
        </div>
        <div className="notch-drop-zone__tray">
          <Icon.Download width={13} height={13} />
          <span className="notch-drop-zone__tray-label">Drop to Stash · Convert · Share</span>
        </div>
      </View>
    );
  } else if (isPeeking && notchState === NOTCH_STATES.COMPACT && mode !== 'ring' && mode !== 'toast') {
    view = <div className="notch-peek-lip" aria-label="Reveal Island" />;
  } else if (mode === 'ring') {
    view = <RingView ring={ring} actions={actions} />;
  } else if (mode === 'toast') {
    view = <ToastView toast={toast} />;
  } else if (notchState === NOTCH_STATES.EXPANDED || mode === 'hub') {
    view = (
      <View w={width} h={height}>
        <Hub
          tab={tab}
          setTab={setTab}
          onClose={() => setHubOpen(false)}
          s={s}
          actions={actions}
          now={now}
          setTyping={setTyping}
          accentColor={media.active ? musicColor : null}
          onLyricsViewChange={setIsLyricsFull}
          activeLine={activeHoverLine}
          videoStream={videoStream}
          videoStreamActive={videoStreamActive}
          youtubeId={youtubeId}
          voice={voice}
          volume={volume}
          muted={muted}
          volumeSupported={volumeSupported}
          volumeUnavailableReason={volumeUnavailableReason}
          onVolumeChange={handleVolumeChange}
          onToggleMute={handleToggleMute}
          isDynamicMode={isDynamicMode}
          companionMood={companionMood}
          companionAnimations={idleFlags.companionAnimations}
          initialUtility={activeLauncherUtility}
          initialDroppedItem={droppedClipboardItem}
        />
      </View>
    );
  } else if (mode === 'power') {
    view = <PowerPillView power={powerHud} width={width} />;
  } else if (mode === 'osd') {
    view = (
      <OsdPillView
        osd={osdState}
        width={width}
        showPercent={showOsdPercent}
        onUserChange={(kind, nextPct, shouldSend) => {
          setOsdState((prev) => (prev ? { ...prev, type: kind, value: nextPct, muted: false, thin: true } : prev));
          if (shouldSend) {
            if (kind === 'brightness') window.island?.systemControls?.setBrightness?.(nextPct);
            else window.island?.systemControls?.setVolume?.(nextPct);
          }
        }}
        onToggleMute={() => window.island?.systemControls?.toggleMute?.()}
      />
    );
  } else if (notchState === NOTCH_STATES.HOVER_PREVIEW) {
    view = (
      <HoverPreviewView
        mode={mode}
        media={media}
        playing={playing}
        nextTimer={nextTimer}
        now={now}
        voice={voice}
        liveActivity={liveActivity}
        musicColor={musicColor}
        isDynamicMode={isDynamicMode}
        actions={actions}
        onOpenHub={openHub}
        width={width}
        height={height}
        hoverPosMs={hoverPosMs}
        activeLine={activeHoverLine}
        nextLine={nextHoverLine}
        volume={volume}
        muted={muted}
        volumeSupported={volumeSupported}
        volumeUnavailableReason={volumeUnavailableReason}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
        reducedMotion={prefersReducedMotion}
      />
    );
  } else if (mode === 'voice') {
    view = <CompactVoiceView voice={voice} width={width} />;
  } else if (mode === 'activity' && liveActivity) {
    view = <CompactActivityView activity={liveActivity} width={width} />;
  } else if (mode === 'idle') {
    view = (
      <View w="100%" h={height} className={`idle idle--notch${idleFlags.showEyes ? ' has-centered-eyes' : ''}`}>
        <div className="idle__slot idle__slot--left">
          <IdleWidget
            type={idleFlags.leftWidget}
            now={now}
            weather={cachedWeather}
            battery={battery}
            cpuPercent={cpuPercent}
            taskStats={taskStats}
            activeTimer={nextTimer}
          />
        </div>

        {idleFlags.showEyes && (
          <div className="idle__center-eyes">
            <CompanionEyes
              mood={companionMood}
              size="md"
              animationsEnabled={idleFlags.companionAnimations}
            />
          </div>
        )}

        <div className="idle__slot idle__slot--right">
          {/* Configurable idle__weather & widget slot */}
          <IdleWidget
            type={idleFlags.rightWidget}
            now={now}
            weather={cachedWeather}
            battery={battery}
            cpuPercent={cpuPercent}
            taskStats={taskStats}
            activeTimer={nextTimer}
          />
          <AnimatePresence>
            {powerStatus.isCharging && idleFlags.rightWidget !== 'battery' && idleFlags.leftWidget !== 'battery' && (
              <motion.span
                key="idle-mini-bat"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                className="idle-mini-bat"
                title={`Charging (${powerStatus.percent}%)`}
              >
                <IosBatteryCapsule percent={powerStatus.percent} color="#30D158" charging size="sm" />
              </motion.span>
            )}
          </AnimatePresence>
          {unread > 0 && <span className="idle__dot" />}
        </div>
      </View>
    );
  } else {
    view = <CompactView mode={mode} media={media} nextTimer={nextTimer} now={now} musicColor={musicColor} playing={playing} width={width} />;
  }

  const contentKey = isDragOverNotch && notchState !== NOTCH_STATES.EXPANDED && mode !== 'hub'
    ? 'drop-target'
    : isPeeking && notchState === NOTCH_STATES.COMPACT
      ? 'peek'
      : mode === 'toast'
        ? `toast-${toast.id}`
        : mode === 'ring'
          ? `ring-${ring.key}`
          : `${notchState}-${mode}`;

  const motionTransition = getMotionTransition(NOTCH_TRANSITION, prefersReducedMotion);
  const contentTransition = getMotionTransition(MOTION.content, prefersReducedMotion);

  return (
    <div className="stage" data-dock={dock.edge || 'top'} data-align={dock.align || 'center'} data-valign={dock.vAlign || 'top'}>
      <motion.div
        className={`island island--notch${isHidden ? ' is-hidden' : ''}${isPeeking ? ' is-peeking' : ''}${isPitchBlack ? ' is-pitch-black is-idle-black' : ''}${isDragOverNotch ? ' is-drag-target' : ''}`}
        data-hit={isHidden ? undefined : true}
        data-mode={isDragOverNotch ? 'drop' : mode}
        data-notch-state={notchState}
        data-appearance={appearanceMode}
        data-idle-black={isPitchBlack ? 'true' : undefined}
        data-pitch-black={isPitchBlack ? 'true' : undefined}
        data-dock={dock.edge || 'top'}
        data-align={dock.align || 'center'}
        data-valign={dock.vAlign || 'top'}
        style={{
          '--accent': media.active ? accent : 'transparent',
          '--music-accent': media.active ? musicColor : 'transparent',
          pointerEvents: isHidden ? 'none' : 'auto',
        }}
        initial={false}
        animate={{
          width,
          height,
          opacity: isHidden ? 0 : 1,
          borderTopLeftRadius: 0,
          borderTopRightRadius: 0,
          borderBottomLeftRadius: bottomRadius,
          borderBottomRightRadius: bottomRadius,
        }}
        transition={motionTransition}
        onPointerEnter={handleNotchPointerEnter}
        onPointerLeave={handleNotchPointerLeave}
        onPointerDown={onIslandPointerDown}
        onDragEnter={(e) => {
          e.preventDefault();
          lastNotchDragTsRef.current = Date.now();
          setIsDragOverNotch(true);
          clearHoverTimers();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          lastNotchDragTsRef.current = Date.now();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          if (!isDragOverNotch) setIsDragOverNotch(true);
          clearHoverTimers();
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget)) {
            setIsDragOverNotch(false);
          }
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setIsDragOverNotch(false);
          const files = Array.from(e.dataTransfer?.files || []);
          let lastAdded = null;
          for (const f of files) {
            const fp = window.island?.shelf?.getFilePath?.(f) || f.path;
            if (fp && window.island?.shelf?.addFile) {
              const res = await window.island.shelf.addFile(fp);
              if (res) lastAdded = res;
            }
          }
          if (!lastAdded) {
            const txt = e.dataTransfer?.getData('text/plain');
            if (txt && window.island?.shelf?.addText) {
              lastAdded = await window.island.shelf.addText(txt);
            }
          }
          if (lastAdded) {
            setDroppedClipboardItem(lastAdded);
            setActiveLauncherUtility('clipboard');
            openHub('launcher');
          }
        }}
      >
        {/* Dynamic Frosted Album Art Diffusion (retained when media is active/paused, pitch black when idle) */}
        {!isIdleBlack && isDynamicMode && media.active && isVideo && videoAmbientColor ? (
          <div className="island__ambient-art" aria-hidden="true">
            <div
              className="island__video-ambient-glow"
              style={{
                background: `radial-gradient(circle at 50% 25%, color-mix(in srgb, ${videoAmbientColor} 45%, transparent) 0%, color-mix(in srgb, ${videoAmbientColor} 14%, rgba(12, 13, 18, 0.94)) 60%, rgba(12, 13, 18, 0.96) 100%)`,
              }}
            />
          </div>
        ) : !isIdleBlack && isDynamicMode && media.active && media.art ? (
          <div className="island__ambient-art" aria-hidden="true">
            <img src={media.art} alt="" className="island__ambient-art-img" />
            <div className="island__ambient-art-overlay" />
          </div>
        ) : null}

        {/* React Bits Beat-Reactive Liquid Metaballs (Option 1: Ambient Island Backdrop) */}
        {media.active && (notchState === NOTCH_STATES.EXPANDED || mode === 'hub') && tab === 'playing' && (
          <AmbientLiquidMetaballs
            mode={metaballsMode}
            accentColor={metaballsMode === 'dynamic' ? (dynamicColor || fallbackMusicColor || musicColor) : (musicColor || accent)}
            isPlaying={playing}
          />
        )}

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={contentKey}
            className="content"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: prefersReducedMotion ? 0 : 0.1 } }}
            transition={contentTransition}
          >
            {view}
          </motion.div>
        </AnimatePresence>
      </motion.div>

      {/* Detached iOS Live Activities Minimal Bubble (absolute so main island center never shifts; click-only) */}
      <AnimatePresence>
        {mode === 'both' && notchState === NOTCH_STATES.COMPACT && !isHidden && !isPeeking && !isDragOverNotch && nextTimer && (
          <motion.button
            key="minimal-timer-bubble"
            type="button"
            className={`minimal-bubble${isPitchBlack ? ' is-pitch-black' : ''}`}
            data-hit={true}
            style={{
              left: `calc(50% + ${Math.round(width / 2) + 8}px)`,
              '--accent': media.active ? accent : '#ffffff',
              '--music-accent': media.active ? musicColor : '#ffffff',
            }}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.14 }}
            onClick={() => {
              window.dispatchEvent(new CustomEvent('island:open-sched-tab', { detail: { tab: 'timers' } }));
              openHub('launcher', 'clock');
            }}
            title={`${nextTimer.label || 'Timer'} · ${formatRemaining(Math.max(0, nextTimer.fireAt - now))}`}
            aria-label={`Active timer ${formatRemaining(Math.max(0, nextTimer.fireAt - now))}`}
          >
            <Ring
              fraction={Math.max(0, (nextTimer.fireAt - now) / (nextTimer.durationMs || 1))}
              size={18}
              color={media.active ? (musicColor || '#ffffff') : '#ffffff'}
            />
            <span className="minimal-bubble__time">
              {formatRemaining(Math.max(0, nextTimer.fireAt - now))}
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
