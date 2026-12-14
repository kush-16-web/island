import { useEffect, useRef, useState, useCallback } from 'react';
import {
  sendChatMessageStream,
  speakText,
  stopSpeakingText,
  transcribeAudioBlob,
} from '../../lib/ai-chat-client';

const SILENCE_THRESHOLD = 0.018;
const SILENCE_MS_TO_SEND = 1150;
const MIN_SPEECH_MS = 320;
const MAX_TURN_MS = 25000;

export default function VoiceChatOverlay({
  assistantName = 'Jarvis',
  messages,
  onAddTurn,
  webSearchOn = false,
  onClose,
}) {
  const [phase, setPhase] = useState('listening'); // 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'muted'
  const [userCaption, setUserCaption] = useState('');
  const [aiCaption, setAiCaption] = useState('');
  const [errorText, setErrorText] = useState('');
  const [energy, setEnergy] = useState(0);
  const [muted, setMuted] = useState(false);

  const activeRef = useRef(true);
  const phaseRef = useRef('listening');
  const mutedRef = useRef(false);
  const messagesRef = useRef(messages);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const hasSpokenRef = useRef(false);
  const speechStartRef = useRef(0);
  const lastSoundRef = useRef(0);
  const turnStartRef = useRef(0);
  const sendGuardRef = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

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
    if (!blob || blob.size < 1200) {
      if (activeRef.current && !mutedRef.current) startListeningRef.current?.();
      return;
    }

    sendGuardRef.current = true;
    setPhase('transcribing');
    setEnergy(0.08);
    setErrorText('');

    try {
      const tr = await transcribeAudioBlob(blob);
      if (!activeRef.current) return;
      const text = tr?.ok ? String(tr.text || '').trim() : '';
      if (!text) {
        sendGuardRef.current = false;
        if (!mutedRef.current) startListeningRef.current?.();
        return;
      }

      setUserCaption(text);
      setAiCaption('');
      setPhase('thinking');

      const userMsgId = `vu_${Date.now()}`;
      const aiMsgId = `va_${Date.now() + 1}`;
      const historySnapshot = messagesRef.current || [];

      onAddTurn?.({
        userMsg: { id: userMsgId, role: 'user', text },
        aiMsg: { id: aiMsgId, role: 'assistant', text: '', streaming: true, steps: [] },
      });

      const res = await sendChatMessageStream({
        text,
        history: historySnapshot,
        webSearch: webSearchOn,
        voiceMode: true,
        onToken: (partial) => {
          if (!activeRef.current) return;
          setAiCaption(partial);
          onAddTurn?.({ updateId: aiMsgId, patch: { text: partial } });
        },
      });

      if (!activeRef.current) return;

      if (res?.ok && res.reply) {
        const msgSources = Array.isArray(res.sources) && res.sources.length > 0 ? res.sources : null;
        setAiCaption(res.reply);
        onAddTurn?.({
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
        onAddTurn?.({ removeId: aiMsgId });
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
  }, [onAddTurn, webSearchOn]);

  const startListening = useCallback(async () => {
    if (!activeRef.current || mutedRef.current) return;
    stopSpeakingText();
    stopAnalyserLoop();
    stopRecorderOnly();
    sendGuardRef.current = false;
    setErrorText('');
    setPhase('listening');

    try {
      if (!streamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!activeRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
      }

      const recorder = new MediaRecorder(streamRef.current);
      chunksRef.current = [];
      hasSpokenRef.current = false;
      speechStartRef.current = 0;
      lastSoundRef.current = performance.now();
      turnStartRef.current = performance.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const wasSpoken = hasSpokenRef.current;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (activeRef.current && !mutedRef.current && wasSpoken) {
          handleTurnBlob(blob);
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
        smoothed += (rms - smoothed) * 0.25;
        setEnergy(Math.min(1, smoothed * 6));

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

  useEffect(() => {
    activeRef.current = true;
    startListening();
    return () => {
      activeRef.current = false;
      cleanupMedia();
    };
  }, [startListening, cleanupMedia]);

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
    if (phase === 'listening') {
      if (hasSpokenRef.current) {
        stopAnalyserLoop();
        stopRecorderOnly();
      }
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

  const orbScale =
    phase === 'listening'
      ? 1 + energy * 0.28
      : phase === 'speaking'
        ? 1.08
        : 1;

  return (
    <div className={`ws-voice-overlay is-${phase}`} role="dialog" aria-label={`Voice chat with ${assistantName}`}>
      <div className="ws-voice-overlay__top">
        <span className="ws-voice-overlay__badge">
          <span className={`ws-voice-overlay__dot is-${phase}`} />
          Live Voice · {assistantName}
        </span>
        <button
          type="button"
          className="ws-voice-overlay__close"
          onClick={() => {
            activeRef.current = false;
            cleanupMedia();
            onClose?.();
          }}
          aria-label="Close voice chat"
          title="Close voice chat"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div className="ws-voice-overlay__center">
        <button
          type="button"
          className={`ws-voice-orb is-${phase}`}
          onClick={handleOrbTap}
          style={{ transform: `scale(${orbScale.toFixed(3)})` }}
          aria-label={statusLabel}
        >
          <span className="ws-voice-orb__ring" />
          <span className="ws-voice-orb__core" />
        </button>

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

      <div className="ws-voice-overlay__controls">
        <button
          type="button"
          className={`ws-voice-ctrl-btn${muted ? ' is-muted' : ''}`}
          onClick={handleToggleMute}
          title={muted ? 'Unmute microphone' : 'Mute microphone'}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="1" y1="1" x2="23" y2="23" />
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
              <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          ) : (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="ws-voice-ctrl-btn is-end"
          onClick={() => {
            activeRef.current = false;
            cleanupMedia();
            onClose?.();
          }}
          title="End voice chat"
          aria-label="End voice chat"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
