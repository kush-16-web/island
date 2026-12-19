import { useEffect, useRef, useState, useCallback } from 'react';
import {
  sendChatMessageStream,
  speakText,
  stopSpeakingText,
  transcribeAudioBlob,
} from '../../lib/ai-chat-client';
import SignalOrb from '../micro/SignalOrb';

const SILENCE_THRESHOLD = 0.011;
const MIN_PEAK_RMS = 0.016;
const SILENCE_MS_TO_SEND = 650;
const MIN_SPEECH_MS = 220;
const MAX_TURN_MS = 25000;

function stripMarkdownForCaption(text) {
  return String(text || '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

const DEFAULT_ORB_COLOR = '#2852f5';
const DEFAULT_ORB_HIGHLIGHT = '#7ec9ff';

function toHexColor(cssColor) {
  const s = String(cssColor || '').trim();
  if (!s) return null;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) {
    if (s.length === 4) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
    }
    return s;
  }
  const rgbMatch = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const r = Math.max(0, Math.min(255, parseInt(rgbMatch[1], 10)));
    const g = Math.max(0, Math.min(255, parseInt(rgbMatch[2], 10)));
    const b = Math.max(0, Math.min(255, parseInt(rgbMatch[3], 10)));
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }
  const hslMatch = s.match(/hsla?\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%/i);
  if (hslMatch) {
    const h = (((parseFloat(hslMatch[1]) % 360) + 360) % 360) / 360;
    const sat = Math.max(0, Math.min(1, parseFloat(hslMatch[2]) / 100));
    const l = Math.max(0, Math.min(1, parseFloat(hslMatch[3]) / 100));
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    const r = Math.round(hue2rgb(h + 1 / 3) * 255);
    const g = Math.round(hue2rgb(h) * 255);
    const b = Math.round(hue2rgb(h - 1 / 3) * 255);
    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  }
  return null;
}

function lightenHex(hex, amount = 0.45) {
  const cleanHex = toHexColor(hex);
  if (!cleanHex) return DEFAULT_ORB_HIGHLIGHT;
  const n = parseInt(cleanHex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) + (255 - ((n >> 16) & 255)) * amount));
  const g = Math.min(255, Math.round(((n >> 8) & 255) + (255 - ((n >> 8) & 255)) * amount));
  const b = Math.min(255, Math.round((n & 255) + (255 - (n & 255)) * amount));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

export default function VoiceChatOverlay({
  assistantName = 'Jarvis',
  messages,
  onAddTurn,
  webSearchOn = false,
  accentColor = null,
  hasAlbumColor = false,
  onClose,
}) {
  const [phase, setPhase] = useState('listening'); // 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'muted'
  const [userCaption, setUserCaption] = useState('');
  const [aiCaption, setAiCaption] = useState('');
  const [errorText, setErrorText] = useState('');
  const [energy, setEnergy] = useState(0);
  const [muted, setMuted] = useState(false);
  const [orbMode, setOrbMode] = useState(() => {
    try { return localStorage.getItem('island_voice_orb_mode') || 'dynamic'; } catch { return 'dynamic'; }
  });

  const activeRef = useRef(true);
  const phaseRef = useRef('listening');
  const mutedRef = useRef(false);
  const messagesRef = useRef(messages);
  const onAddTurnRef = useRef(onAddTurn);
  const webSearchRef = useRef(webSearchOn);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const hasSpokenRef = useRef(false);
  const peakRmsRef = useRef(0);
  const speechStartRef = useRef(0);
  const lastSoundRef = useRef(0);
  const turnStartRef = useRef(0);
  const sendGuardRef = useRef(false);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { onAddTurnRef.current = onAddTurn; }, [onAddTurn]);
  useEffect(() => { webSearchRef.current = webSearchOn; }, [webSearchOn]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  useEffect(() => {
    const onModeChange = (e) => {
      if (e?.detail) setOrbMode(e.detail);
      else {
        try { setOrbMode(localStorage.getItem('island_voice_orb_mode') || 'dynamic'); } catch {}
      }
    };
    window.addEventListener('island:voice-orb-mode-changed', onModeChange);
    return () => window.removeEventListener('island:voice-orb-mode-changed', onModeChange);
  }, []);

  const stopAnalyserLoop = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopRecorderOnly = useCallback(() => {
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch {}
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    stopAnalyserLoop();
    stopRecorderOnly();
    stopSpeakingText();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      try { audioCtxRef.current.close(); } catch {}
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  }, [stopAnalyserLoop, stopRecorderOnly]);

  const startListeningRef = useRef(null);

  const handleTurnBlob = useCallback(async (blob) => {
    if (!activeRef.current || sendGuardRef.current) return;
    if (!blob || blob.size < 900) {
      if (activeRef.current && !mutedRef.current) startListeningRef.current?.();
      return;
    }

    sendGuardRef.current = true;
    setPhase('transcribing');
    setEnergy(0.12);
    setErrorText('');

    try {
      const tr = await transcribeAudioBlob(blob);
      if (!activeRef.current) return;
      const text = tr?.ok ? String(tr.text || '').trim() : '';
      if (!text) {
        if (tr && tr.ok === false && tr.error) setErrorText(tr.error);
        sendGuardRef.current = false;
        if (!mutedRef.current) {
          setTimeout(() => {
            if (activeRef.current && !mutedRef.current) startListeningRef.current?.();
          }, 500);
        }
        return;
      }

      setUserCaption(text);
      setAiCaption('');
      setPhase('thinking');

      const userMsgId = `vu_${Date.now()}`;
      const aiMsgId = `va_${Date.now() + 1}`;
      const historySnapshot = messagesRef.current || [];

      onAddTurnRef.current?.({
        userMsg: { id: userMsgId, role: 'user', text },
        aiMsg: { id: aiMsgId, role: 'assistant', text: '', streaming: true, steps: [] },
      });

      const res = await sendChatMessageStream({
        text,
        history: historySnapshot,
        webSearch: webSearchRef.current,
        voiceMode: true,
        onToken: (partial) => {
          if (!activeRef.current) return;
          setAiCaption(stripMarkdownForCaption(partial));
          onAddTurnRef.current?.({ updateId: aiMsgId, patch: { text: partial } });
        },
      });

      if (!activeRef.current) return;

      if (res?.ok && res.reply) {
        const msgSources = Array.isArray(res.sources) && res.sources.length > 0 ? res.sources : null;
        setAiCaption(stripMarkdownForCaption(res.reply));
        onAddTurnRef.current?.({
          updateId: aiMsgId,
          patch: {
            text: res.reply,
            model: res.model,
            weather: res.weather || null,
            sources: msgSources,
            streaming: false,
          },
        });

        setPhase('speaking');
        sendGuardRef.current = false;
        speakText(res.reply, {
          onEnd: () => {
            if (!activeRef.current) return;
            if (!mutedRef.current && phaseRef.current === 'speaking') {
              startListeningRef.current?.();
            }
          },
        });
      } else {
        onAddTurnRef.current?.({ removeId: aiMsgId });
        setErrorText(res?.error || 'Could not get a reply.');
        sendGuardRef.current = false;
        if (!mutedRef.current) {
          setTimeout(() => {
            if (activeRef.current && !mutedRef.current) startListeningRef.current?.();
          }, 900);
        }
      }
    } catch (err) {
      if (!activeRef.current) return;
      setErrorText(err?.message || 'Voice chat error.');
      sendGuardRef.current = false;
      if (!mutedRef.current) {
        setTimeout(() => {
          if (activeRef.current && !mutedRef.current) startListeningRef.current?.();
        }, 900);
      }
    }
  }, []);

  const startListening = useCallback(async () => {
    if (!activeRef.current || mutedRef.current) return;
    stopSpeakingText();
    stopAnalyserLoop();
    stopRecorderOnly();
    sendGuardRef.current = false;
    setErrorText('');
    setPhase('listening');
    phaseRef.current = 'listening';

    try {
      if (!streamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!activeRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
      } else if (audioCtxRef.current?.state === 'suspended') {
        await audioCtxRef.current.resume().catch(() => {});
      }

      const recorder = new MediaRecorder(streamRef.current);
      chunksRef.current = [];
      hasSpokenRef.current = false;
      peakRmsRef.current = 0;
      speechStartRef.current = 0;
      lastSoundRef.current = performance.now();
      turnStartRef.current = performance.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const wasSpoken = hasSpokenRef.current && peakRmsRef.current >= MIN_PEAK_RMS;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (activeRef.current && !mutedRef.current) {
          if (wasSpoken) {
            handleTurnBlob(blob);
          } else {
            startListeningRef.current?.();
          }
        }
      };

      recorderRef.current = recorder;
      recorder.start(150);

      const analyser = analyserRef.current;
      const data = new Uint8Array(analyser.fftSize);
      let smoothed = 0;

      const tick = () => {
        if (!activeRef.current || phaseRef.current !== 'listening' || mutedRef.current) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        if (rms > peakRmsRef.current) peakRmsRef.current = rms;
        smoothed += (rms - smoothed) * 0.25;
        setEnergy(Math.min(1, smoothed * 9));

        const now = performance.now();
        if (rms > SILENCE_THRESHOLD) {
          if (!hasSpokenRef.current) {
            hasSpokenRef.current = true;
            speechStartRef.current = now;
          }
          lastSoundRef.current = now;
        }

        const spokeLongEnough = hasSpokenRef.current && now - speechStartRef.current >= MIN_SPEECH_MS;
        const silenceElapsed = now - lastSoundRef.current >= SILENCE_MS_TO_SEND;
        const timedOut = hasSpokenRef.current && now - turnStartRef.current >= MAX_TURN_MS;

        if ((spokeLongEnough && silenceElapsed) || timedOut) {
          stopAnalyserLoop();
          stopRecorderOnly();
          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setErrorText('Microphone permission denied.');
      setPhase('muted');
      setMuted(true);
    }
  }, [handleTurnBlob, stopAnalyserLoop, stopRecorderOnly]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Run only on mount / unmount so WorkspaceApp re-renders never reset the mic stream
  useEffect(() => {
    activeRef.current = true;
    // Preload Kokoro ONNX model in the background so first spoken reply has zero cold-start lag
    try {
      const voiceEngine = localStorage.getItem('island_voice_engine') || 'kokoro';
      if (voiceEngine !== 'browser') {
        window.island?.kokoro?.loadModel?.().catch?.(() => {});
      }
    } catch {}
    startListeningRef.current?.();
    return () => {
      activeRef.current = false;
      cleanupMedia();
    };
  }, [cleanupMedia]);

  const handleToggleMute = () => {
    if (muted) {
      setMuted(false);
      mutedRef.current = false;
      startListening();
    } else {
      setMuted(true);
      mutedRef.current = true;
      stopSpeakingText();
      stopAnalyserLoop();
      hasSpokenRef.current = false;
      stopRecorderOnly();
      setEnergy(0);
      setPhase('muted');
    }
  };

  const handleOrbTap = () => {
    if (phase === 'speaking') {
      stopSpeakingText();
      if (!mutedRef.current) startListening();
      return;
    }
    if (phase === 'listening' && hasSpokenRef.current) {
      stopAnalyserLoop();
      stopRecorderOnly();
      return;
    }
    if (phase === 'muted') {
      handleToggleMute();
    }
  };

  const statusLabel =
    phase === 'listening'
      ? hasSpokenRef.current
        ? 'Listening…'
        : `Speak to ${assistantName}`
      : phase === 'transcribing'
        ? 'Understanding…'
        : phase === 'thinking'
          ? 'Thinking…'
          : phase === 'speaking'
            ? 'Tap orb to interrupt'
            : 'Microphone paused';

  const orbState =
    phase === 'transcribing' || phase === 'thinking'
      ? 'thinking'
      : phase === 'speaking'
        ? 'speaking'
        : phase === 'listening'
          ? 'listening'
          : 'idle';

  const resolvedDynamicHex = hasAlbumColor && accentColor ? toHexColor(accentColor) : null;
  const useDynamicColor = orbMode === 'dynamic' && Boolean(resolvedDynamicHex);
  const orbColor = useDynamicColor ? resolvedDynamicHex : DEFAULT_ORB_COLOR;
  const orbHighlight = useDynamicColor ? lightenHex(resolvedDynamicHex, 0.5) : DEFAULT_ORB_HIGHLIGHT;

  return (
    <div className={`ws-voice-overlay is-${phase}`} role="region" aria-label={`Voice chat with ${assistantName}`}>
      <div className="ws-voice-overlay__center">
        <SignalOrb
          state={orbState}
          level={phase === 'listening' ? energy : undefined}
          color={orbColor}
          highlight={orbHighlight}
          size={212}
          followPointer
          paused={phase === 'muted'}
          onClick={handleOrbTap}
          ariaLabel={statusLabel}
        />

        <div className="ws-voice-overlay__status">{statusLabel}</div>

        {errorText && <div className="ws-voice-overlay__error">{errorText}</div>}

        {(userCaption || aiCaption) && (
          <div className="ws-voice-overlay__captions">
            {userCaption && <div className="ws-voice-caption is-user">“{userCaption}”</div>}
            {aiCaption && (
              <div className="ws-voice-caption is-ai">
                {aiCaption.length > 260 ? `${aiCaption.slice(0, 260)}…` : aiCaption}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ws-voice-dock">
        <button
          type="button"
          className={`ws-voice-dock__btn${muted ? ' is-muted' : ''}`}
          onClick={handleToggleMute}
          title={muted ? 'Unmute microphone' : 'Mute microphone'}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="1" y1="1" x2="23" y2="23" />
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
              <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          )}
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        <span className="ws-voice-dock__sep" aria-hidden="true" />

        <button
          type="button"
          className="ws-voice-dock__btn is-end"
          onClick={() => {
            activeRef.current = false;
            cleanupMedia();
            onClose?.();
          }}
          title="Back to chat"
          aria-label="End voice chat"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
          <span>End</span>
        </button>
      </div>
    </div>
  );
}
