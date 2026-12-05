import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { getAssistantName } from '../../lib/assistant';
import StructuredResponseRenderer from '../structured/StructuredResponseRenderer';
import { readImageFileAsAttachment, sendChatMessage, transcribeAudioBlob } from '../../lib/ai-chat-client';

function sanitizeError(msg) {
  if (!msg || typeof msg !== 'string') return '';
  return msg
    .replace(/gsk_[A-Za-z0-9_-]{8,}/g, 'gsk_••••••••')
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, 'AIza••••••••');
}

/**
 * MinimalVoiceIndicator: Subtle 4-bar activity indicator.
 * - Replaces the oversized canvas waveform.
 * - Reacts to actual microphone amplitude during listening.
 * - Reacts to actual assistant audio playback during speaking.
 * - Gentle harmonic wave during thinking / transcribing.
 * - Calm static dots / bars when idle or muted.
 */
function MinimalVoiceIndicator({ status, audioLevel, isSpeaking }) {
  const boost = Math.min(1, Math.max(0, audioLevel || 0));
  const isListening = status === 'listening';
  const isThinking = status === 'thinking' || status === 'transcribing' || status === 'preparing_speech';
  const isActiveSpeaking = status === 'speaking' || isSpeaking;

  let h1 = 3;
  let h2 = 4;
  let h3 = 4;
  let h4 = 3;

  if (isListening) {
    h1 = Math.round(3 + boost * 9);
    h2 = Math.round(4 + boost * 13);
    h3 = Math.round(4 + boost * 11);
    h4 = Math.round(3 + boost * 7);
  } else if (isActiveSpeaking) {
    h1 = Math.round(3 + boost * 11);
    h2 = Math.round(5 + boost * 14);
    h3 = Math.round(4 + boost * 12);
    h4 = Math.round(3 + boost * 9);
  }

  return (
    <div
      className={`live-voice-indicator state--${status}${isActiveSpeaking ? ' is-speaking' : ''}`}
      aria-label={`Voice activity: ${status}`}
    >
      <span className="live-voice-bar bar--1" style={!isThinking ? { height: `${h1}px` } : undefined} />
      <span className="live-voice-bar bar--2" style={!isThinking ? { height: `${h2}px` } : undefined} />
      <span className="live-voice-bar bar--3" style={!isThinking ? { height: `${h3}px` } : undefined} />
      <span className="live-voice-bar bar--4" style={!isThinking ? { height: `${h4}px` } : undefined} />
    </div>
  );
}

/**
 * VoicePanel: Live Voice Assistant Surface (Pass 2.2.8.4).
 * - Priority: Latest meaningful result or response (Live Hero).
 * - Optional Conversation History view.
 * - No Pet in voice chat.
 * - No oversized waveform across the screen.
 * - Clean editorial layouts for Timers, Weather, Music, and Conversations.
 * - Dynamic music-artwork color system preserved.
 */
export default function VoicePanel({
  voice,
  onClose,
  onOpenSettings,
  accentColor,
}) {
  const {
    status,
    errorMessage,
    isMuted,
    transcript = [],
    audioLevel = 0,
    cooldownSeconds = 0,
    startSession,
    stopSession,
    endSession,
    interrupt,
    toggleMute,
    dismissCooldown,
    clearError,
  } = voice;

  const [assistantName, setAssistantNameState] = useState(() => getAssistantName());
  const [viewMode, setViewMode] = useState(() => (status === 'idle' ? 'chat' : 'live')); // 'chat' | 'live' | 'history'
  const [isErrorExpanded, setIsErrorExpanded] = useState(false);
  const [copiedError, setCopiedError] = useState(false);
  const userName = localStorage.getItem('island_user_name') || 'You';
  const historyScrollRef = useRef(null);

  // Fast Notch Chat state
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatImage, setChatImage] = useState(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const chatInputRef = useRef(null);
  const chatScrollRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);

  useEffect(() => {
    if (status !== 'idle' && viewMode === 'chat') {
      setViewMode('live');
    }
  }, [status]);

  useEffect(() => {
    if (viewMode === 'chat') {
      setTimeout(() => chatInputRef.current?.focus(), 40);
    }
  }, [viewMode]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages, chatBusy]);

  const handleAttachImageFile = async (file) => {
    if (!file) return;
    setChatError(null);
    try {
      const att = await readImageFileAsAttachment(file);
      setChatImage(att);
    } catch (err) {
      setChatError(err?.message || 'Only images are supported.');
    }
  };

  const handleChatPaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) await handleAttachImageFile(file);
        return;
      }
    }
  };

  const handleSendChat = async (overrideText = null) => {
    const textToSend = (overrideText !== null ? overrideText : chatInput).trim();
    if ((!textToSend && !chatImage) || chatBusy) return;

    const pendingImage = chatImage;
    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: textToSend || (pendingImage ? 'Analyze this image' : ''),
      imageDataUrl: pendingImage?.dataUrl || null,
    };

    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    if (overrideText === null) setChatInput('');
    setChatImage(null);
    setChatError(null);
    setChatBusy(true);

    try {
      const res = await sendChatMessage({
        text: userMsg.text,
        history: chatMessages,
        image: pendingImage,
      });
      if (res?.ok && res.reply) {
        setChatMessages((prev) => [
          ...prev,
          { id: `a_${Date.now()}`, role: 'assistant', text: res.reply, model: res.model },
        ]);
      } else {
        setChatError(res?.error || 'Could not get a response.');
      }
    } catch (err) {
      setChatError(err?.message || 'Chat request failed.');
    } finally {
      setChatBusy(false);
      setTimeout(() => chatInputRef.current?.focus(), 30);
    }
  };

  const handleToggleMicRecord = async () => {
    if (isRecordingMic) {
      try {
        mediaRecorderRef.current?.stop();
      } catch {}
      setIsRecordingMic(false);
      return;
    }
    setChatError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data?.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setChatBusy(true);
        try {
          const tr = await transcribeAudioBlob(blob);
          const spoken = (tr?.text || '').trim();
          if (spoken) {
            if (!chatInput.trim() && !chatImage) {
              setChatBusy(false);
              await handleSendChat(spoken);
              return;
            }
            setChatInput((prev) => (prev ? `${prev} ${spoken}` : spoken));
          } else {
            setChatError(tr?.error || 'Did not catch any speech.');
          }
        } catch (err) {
          setChatError(err?.message || 'Transcription failed.');
        } finally {
          setChatBusy(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingMic(true);
    } catch {
      setChatError('Microphone permission denied.');
    }
  };

  const handleCopyError = (e) => {
    e?.stopPropagation?.();
    const clean = sanitizeError(errorMessage);
    if (clean && navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(clean);
      setCopiedError(true);
      setTimeout(() => setCopiedError(false), 2000);
    }
  };

  useEffect(() => {
    const handleNameChange = () => setAssistantNameState(getAssistantName());
    window.addEventListener('island:assistant-changed', handleNameChange);
    return () => window.removeEventListener('island:assistant-changed', handleNameChange);
  }, []);

  // Determine single clear status
  let currentStatus = 'listening';
  let statusLabel = 'Listening…';

  if (status === 'error' || status === 'failed') {
    currentStatus = 'error';
    statusLabel = status === 'failed' ? 'Failed' : 'Notice';
  } else if (status === 'cooldown') {
    currentStatus = 'cooldown';
    statusLabel = cooldownSeconds > 0 ? `Resting (${cooldownSeconds}s)` : 'Cooling Down';
  } else if (isMuted) {
    currentStatus = 'muted';
    statusLabel = 'Muted';
  } else if (status === 'connecting') {
    currentStatus = 'connecting';
    statusLabel = 'Connecting…';
  } else if (status === 'transcribing') {
    currentStatus = 'transcribing';
    statusLabel = 'Understanding…';
  } else if (status === 'understanding' || status === 'thinking' || status === 'processing') {
    currentStatus = 'thinking';
    statusLabel = 'Thinking…';
  } else if (status === 'preparing_speech') {
    currentStatus = 'preparing_speech';
    statusLabel = 'Preparing…';
  } else if (status === 'acknowledging') {
    currentStatus = 'thinking';
    statusLabel = 'Opening…';
  } else if (status === 'executing' || status === 'awaiting_result') {
    currentStatus = 'thinking';
    statusLabel = 'Connecting…';
  } else if (status === 'completed') {
    currentStatus = 'completed';
    statusLabel = 'Ready';
  } else if (status === 'needs_user_action') {
    currentStatus = 'cooldown';
    statusLabel = 'Action Needed';
  } else if (status === 'speaking') {
    currentStatus = 'speaking';
    statusLabel = 'Speaking';
  }

  // Find latest interaction items
  const latestAssistantTurn = [...transcript].reverse().find((t) => t.role === 'assistant');
  const latestUserTurn = [...transcript].reverse().find((t) => t.role === 'user');

  // Track if a new request is actively being processed
  const isTurnInFlight = ['transcribing', 'thinking', 'preparing_speech'].includes(currentStatus);

  // Dynamic theme accent color
  const dynamicAccent = accentColor || 'var(--music-accent, var(--accent, #a855f7))';

  const handleEndSession = () => {
    if (typeof endSession === 'function') endSession();
    else stopSession?.();
    onClose?.();
  };

  if (viewMode === 'chat') {
    const canSend = !chatBusy && (Boolean(chatInput.trim()) || Boolean(chatImage));
    return (
      <div
        className="live-assistant-panel"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer?.files?.[0];
          if (f) handleAttachImageFile(f);
        }}
      >
        {/* Messages */}
        <div ref={chatScrollRef} className="notch-chat__messages">
          {chatMessages.length === 0 ? (
            <div className="notch-chat__empty">
              Ask anything, paste an image (Ctrl+V), or tap Mic.
            </div>
          ) : (
            chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`notch-chat__bubble ${msg.role === 'user' ? 'notch-chat__bubble--user' : 'notch-chat__bubble--assistant'}`}
              >
                {msg.imageDataUrl && (
                  <img
                    src={msg.imageDataUrl}
                    alt="Attached"
                    className="notch-chat__bubble-img"
                  />
                )}
                {msg.text}
              </div>
            ))
          )}
          {chatBusy && (
            <div className="notch-chat__bubble notch-chat__bubble--assistant" style={{ opacity: 0.72 }}>
              {isRecordingMic ? 'Listening…' : 'Thinking…'}
            </div>
          )}
        </div>

        {chatError && (
          <div style={{ fontSize: 11.5, color: '#fca5a5', padding: '0 4px' }}>
            {chatError}
          </div>
        )}

        {/* Image Preview Chip */}
        {chatImage && (
          <div className="notch-chat__attachment">
            <img src={chatImage.dataUrl} alt="Preview" className="notch-chat__attachment-thumb" />
            <span className="notch-chat__attachment-name">{chatImage.name}</span>
            <button
              type="button"
              className="notch-chat__tool-btn"
              onClick={() => setChatImage(null)}
              title="Remove image"
              aria-label="Remove image"
            >
              <Icon.Close width={12} height={12} />
            </button>
          </div>
        )}

        {/* Liquid Glass Floating Pill Composer */}
        <div className="notch-chat__composer">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAttachImageFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="notch-chat__tool-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Attach image (PNG, JPG, WebP)"
            aria-label="Attach image"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
          </button>

          <input
            ref={chatInputRef}
            type="text"
            className="notch-chat__input"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            onPaste={handleChatPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendChat();
              }
            }}
            placeholder="Ask anything or paste image…"
          />

          <button
            type="button"
            className={`notch-chat__tool-btn${isRecordingMic ? ' is-recording' : ''}`}
            onClick={handleToggleMicRecord}
            title={isRecordingMic ? 'Stop & send voice' : 'Voice message (Whisper)'}
            aria-label="Voice message"
          >
            <Icon.Mic width={14} height={14} />
          </button>

          <button
            type="button"
            className={`notch-chat__tool-btn`}
            onClick={() => {
              setViewMode('live');
              if (status === 'idle' || status === 'error') startSession?.();
            }}
            title="Live Voice mode"
            aria-label="Live Voice mode"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 12h2" />
              <path d="M6 8v8" />
              <path d="M10 5v14" />
              <path d="M14 8v8" />
              <path d="M18 10v4" />
              <path d="M22 12h0" />
            </svg>
          </button>

          <button
            type="button"
            className={`notch-chat__send-btn${canSend ? ' is-ready' : ''}`}
            disabled={!canSend}
            onClick={() => handleSendChat()}
            title="Send"
            aria-label="Send message"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="19" x2="12" y2="5" />
              <polyline points="5 12 12 5 19 12" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="live-assistant-panel" style={{ '--voice-accent': dynamicAccent }}>
      {/* 1. Assistant Activity Header */}
      <div className="live-assistant__header">
        <div className="live-assistant__status-group">
          <MinimalVoiceIndicator
            status={currentStatus}
            audioLevel={audioLevel}
            isSpeaking={currentStatus === 'speaking'}
          />
          <div className="live-assistant__status-meta">
            <span className="live-assistant__status-label">{statusLabel}</span>
            {isTurnInFlight && latestUserTurn?.text && (
              <span className="live-assistant__query-preview" title={latestUserTurn.text}>
                "{latestUserTurn.text}"
              </span>
            )}
          </div>
        </div>

        <div className="live-assistant__header-actions">
          <button
            type="button"
            className="live-assistant__icon-btn"
            onClick={() => onClose?.()}
            title="Minimize to Island pill"
            aria-label="Minimize assistant"
          >
            <Icon.Close width={14} height={14} />
          </button>
        </div>
      </div>

      {/* 2. Non-blocking Rate Limit Cooldown Banner */}
      {status === 'cooldown' && (
        <div className="live-assistant__banner live-assistant__banner--cooldown">
          <div className="live-assistant__banner-text">
            <Icon.Hourglass width={13} height={13} />
            <span>{assistantName} is catching breath ({cooldownSeconds}s)</span>
          </div>
          <button
            type="button"
            className="live-assistant__banner-btn"
            onClick={() => (dismissCooldown ? dismissCooldown() : stopSession())}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 3. Non-blocking Error Banner */}
      {status === 'error' && errorMessage && (
        <div className={`live-assistant__banner live-assistant__banner--error ${isErrorExpanded ? 'is-expanded' : ''}`}>
          <div
            className="live-assistant__banner-text"
            onClick={() => setIsErrorExpanded((prev) => !prev)}
            title="Click to toggle full error message"
            style={{ cursor: 'pointer' }}
          >
            <Icon.Alert width={13} height={13} style={{ flexShrink: 0 }} />
            <span>{sanitizeError(errorMessage)}</span>
          </div>
          <div className="live-assistant__banner-actions">
            <button
              type="button"
              className="live-assistant__banner-link"
              onClick={handleCopyError}
            >
              {copiedError ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              className="live-assistant__banner-link"
              onClick={() => onOpenSettings?.()}
            >
              Settings
            </button>
            <button
              type="button"
              className="live-assistant__banner-btn"
              onClick={() => (clearError ? clearError() : stopSession())}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* 4. Main Surface: Live Hero Result vs History View */}
      {viewMode === 'live' ? (
        <div className="live-assistant__surface">
          {!latestAssistantTurn ? (
            <div className="live-assistant__empty-state">
              <span className="live-assistant__empty-text">
                Ask anything or speak naturally with {assistantName}…
              </span>
            </div>
          ) : (
            <div className="live-assistant__hero-slot">
              {/* If user query is present and turn is not in-flight, display subtle query subtitle */}
              {!isTurnInFlight && latestUserTurn?.text && (
                <div className="live-assistant__query-tag" title={latestUserTurn.text}>
                  <span className="live-assistant__query-user">{userName}:</span>
                  <span className="live-assistant__query-val">"{latestUserTurn.text}"</span>
                </div>
              )}

              {/* Authoritative Structured or Conversational Result */}
              <StructuredResponseRenderer
                item={latestAssistantTurn}
                isAssistant
                isSpeaking={currentStatus === 'speaking'}
              />
            </div>
          )}
        </div>
      ) : (
        /* Conversation History View */
        <div className="live-assistant__history-view" ref={historyScrollRef}>
          <div className="live-assistant__history-header">
            <span className="live-assistant__history-title">Session History</span>
            <button
              type="button"
              className="live-assistant__history-back-btn"
              onClick={() => setViewMode('live')}
            >
              <span>← Back to Live</span>
            </button>
          </div>

          <div className="live-assistant__history-list">
            {transcript.length === 0 ? (
              <div className="live-assistant__history-empty">No conversation history yet.</div>
            ) : (
              transcript.map((item, idx) => {
                const isAssistant = item.role === 'assistant';
                return (
                  <div
                    key={item.id || idx}
                    className={`live-history-row live-history-row--${item.role}`}
                  >
                    <div className="live-history-row__meta">
                      <span className="live-history-row__speaker">
                        {isAssistant ? assistantName : userName}
                      </span>
                    </div>
                    <div className="live-history-row__body">
                      {item.text || item.displayText || item.spokenText}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 5. Fixed Bottom Controls */}
      <div className="live-assistant__controls">
        <button
          type="button"
          className="live-ctl-btn"
          onClick={() => {
            if (typeof endSession === 'function') endSession();
            else stopSession?.();
            setViewMode('chat');
          }}
          title="Switch to fast text & image chat"
        >
          <span>Chat</span>
        </button>

        <button
          type="button"
          className={`live-ctl-btn ${viewMode === 'history' ? 'is-active' : ''}`}
          onClick={() => setViewMode((m) => (m === 'history' ? 'live' : 'history'))}
          title={viewMode === 'history' ? 'Return to live response' : 'View session conversation history'}
          aria-label={viewMode === 'history' ? 'Return to live response' : 'View session history'}
        >
          <Icon.History width={13} height={13} />
          <span>{viewMode === 'history' ? 'Live' : 'History'}</span>
        </button>

        {status !== 'error' && status !== 'cooldown' && (
          <button
            type="button"
            className={`live-ctl-btn live-ctl-btn--mute ${isMuted ? 'is-muted' : ''}`}
            onClick={toggleMute}
            title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {isMuted ? <Icon.MicOff width={13} height={13} /> : <Icon.Mic width={13} height={13} />}
            <span>{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>
        )}

        {status === 'speaking' && (
          <button
            type="button"
            className="live-ctl-btn live-ctl-btn--interrupt"
            onClick={interrupt}
            title="Interrupt assistant speaking"
            aria-label="Interrupt"
          >
            <Icon.Pause width={12} height={12} />
            <span>Interrupt</span>
          </button>
        )}

        {status === 'error' || status === 'cooldown' ? (
          <button
            type="button"
            className={`live-ctl-btn live-ctl-btn--retry ${cooldownSeconds > 0 ? 'is-disabled' : ''}`}
            onClick={cooldownSeconds > 0 ? undefined : startSession}
            disabled={cooldownSeconds > 0}
            title={cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s before retrying` : 'Retry voice session'}
          >
            <span>{cooldownSeconds > 0 ? `Wait (${cooldownSeconds}s)` : 'Retry'}</span>
          </button>
        ) : (
          <button
            type="button"
            className="live-ctl-btn live-ctl-btn--end"
            onClick={handleEndSession}
            title="End conversation session"
            aria-label="End session"
          >
            <span>End Session</span>
          </button>
        )}
      </div>
    </div>
  );
}
