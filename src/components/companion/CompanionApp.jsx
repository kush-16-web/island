import { useEffect, useRef, useState } from 'react';
import CompanionEyes from '../CompanionEyes';
import WeatherCard from '../structured/WeatherCard';
import ThoughtLine from '../micro/ThoughtLine';
import { useThemeMode } from '../common/useThemeMode';
import { Icon } from '../icons';
import { getAssistantName } from '../../lib/assistant';
import {
  copyTextReliable,
  generateChatTitle,
  parseFormattedChatLines,
  readImageFileAsAttachment,
  sendChatMessageStream,
  speakText,
  stopSpeakingText,
  transcribeAudioBlob,
} from '../../lib/ai-chat-client';
import './companion.css';

const WORKSPACE_CHATS_KEY = 'island_workspace_chats';

function renderFormatted(text) {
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

export default function CompanionApp() {
  const { accentColor, hasAlbumColor } = useThemeMode();
  const [awake, setAwake] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [assistantName, setAssistantName] = useState(() => getAssistantName());
  const [chatId, setChatId] = useState(() => `chat_${Date.now()}`);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [speakingId, setSpeakingId] = useState(null);

  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const fileRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const dragRef = useRef({ active: false, moved: false, lastX: 0, lastY: 0 });
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;

  useEffect(() => {
    const onName = () => setAssistantName(getAssistantName());
    window.addEventListener('island:assistant-changed', onName);
    return () => window.removeEventListener('island:assistant-changed', onName);
  }, []);

  useEffect(() => {
    if (!window.island?.on) return undefined;
    const unsubAwake = window.island.on('companion:awake-changed', (data) => {
      const next = Boolean(data?.awake);
      setAwake(next);
      if (next) setTimeout(() => inputRef.current?.focus(), 60);
    });
    const unsubBlur = window.island.on('companion:blur', () => {
      if (!pinnedRef.current) {
        window.island?.setCompanionAwake?.(false);
      }
    });
    return () => {
      unsubAwake?.();
      unsubBlur?.();
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  // Save conversation to shared Workspace history (island_workspace_chats)
  useEffect(() => {
    const clean = messages.filter((m) => !m.streaming && m.text);
    if (clean.length === 0) return;
    const firstUser = clean.find((m) => m.role === 'user');
    const firstAssistant = clean.find((m) => m.role === 'assistant');
    const fallbackTitle = (firstUser?.text || 'Floating Chat').slice(0, 42);
    let shouldTitle = false;

    try {
      const raw = localStorage.getItem(WORKSPACE_CHATS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(list) ? list : [];
      const existing = arr.find((c) => c.id === chatId);
      const prevLen = existing?.messages?.length || 0;
      if (existing && clean.length <= prevLen) return;
      const hasAiTitle = Boolean(existing?.aiTitled);
      shouldTitle = !hasAiTitle && Boolean(firstUser?.text && firstAssistant?.text);
      const title = hasAiTitle ? existing.title : fallbackTitle;
      const updated = existing
        ? arr.map((c) => (c.id === chatId ? { ...c, title, aiTitled: hasAiTitle, messages: clean.slice(-30), updatedAt: Date.now() } : c))
        : [{ id: chatId, title, aiTitled: hasAiTitle, messages: clean.slice(-30), updatedAt: Date.now() }, ...arr].slice(0, 30);
      localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(updated));
    } catch {}

    if (shouldTitle && firstUser?.text && firstAssistant?.text) {
      const targetId = chatId;
      generateChatTitle(firstUser.text, firstAssistant.text).then((aiTitle) => {
        if (!aiTitle) return;
        try {
          const raw = localStorage.getItem(WORKSPACE_CHATS_KEY);
          const arr = raw ? JSON.parse(raw) : [];
          if (!Array.isArray(arr)) return;
          const updated = arr.map((c) => (c.id === targetId ? { ...c, title: aiTitle, aiTitled: true } : c));
          localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(updated));
        } catch {}
      }).catch(() => {});
    }
  }, [messages, chatId]);

  const startDrag = (e, onClickNoDrag) => {
    if (e.button !== 0) return;
    if (e.target.closest('button')) return;
    dragRef.current = { active: true, moved: false, lastX: e.screenX, lastY: e.screenY };

    const onMove = (ev) => {
      if (!dragRef.current.active) return;
      const dx = ev.screenX - dragRef.current.lastX;
      const dy = ev.screenY - dragRef.current.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragRef.current.moved = true;
      dragRef.current.lastX = ev.screenX;
      dragRef.current.lastY = ev.screenY;
      if (dx !== 0 || dy !== 0) window.island?.moveCompanionBy?.(dx, dy);
    };

    const onUp = () => {
      const wasMoved = dragRef.current.moved;
      dragRef.current.active = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (!wasMoved) onClickNoDrag?.();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleAttach = async (file) => {
    if (!file) return;
    setError(null);
    try {
      setImage(await readImageFileAsAttachment(file));
    } catch (err) {
      setError(err?.message || 'Only images are supported.');
    }
  };

  const handlePaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const f = item.getAsFile();
        if (f) await handleAttach(f);
        return;
      }
    }
  };

  const handleSend = async (overrideText = null) => {
    const textToSend = (overrideText !== null ? overrideText : input).trim();
    if ((!textToSend && !image) || busy) return;

    const pendingImg = image;
    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: textToSend || (pendingImg ? 'Analyze this image' : ''),
      imageDataUrl: pendingImg?.dataUrl || null,
    };
    const streamMsgId = `a_${Date.now() + 1}`;

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: streamMsgId, role: 'assistant', text: '', streaming: true },
    ]);
    if (overrideText === null) setInput('');
    setImage(null);
    setError(null);
    setBusy(true);

    try {
      const res = await sendChatMessageStream({
        text: userMsg.text,
        history: messages,
        image: pendingImg,
        onToken: (fullText) => {
          setMessages((prev) => prev.map((m) => (m.id === streamMsgId ? { ...m, text: fullText } : m)));
        },
      });
      if (res?.ok && res.reply) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId
              ? { ...m, text: res.reply, model: res.model, weather: res.weather || null, streaming: false }
              : m
          )
        );
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
        setError(res?.error || 'Could not get a response.');
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
      setError(err?.message || 'Request failed.');
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  };

  const handleToggleMic = async () => {
    if (isRecording) {
      try { recorderRef.current?.stop(); } catch {}
      setIsRecording(false);
      return;
    }
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data?.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setBusy(true);
        try {
          const tr = await transcribeAudioBlob(blob);
          const spoken = (tr?.text || '').trim();
          if (spoken) {
            if (!input.trim() && !image) {
              setBusy(false);
              await handleSend(spoken);
              return;
            }
            setInput((prev) => (prev ? `${prev} ${spoken}` : spoken));
          } else {
            setError(tr?.error || 'Did not catch any speech.');
          }
        } catch (err) {
          setError(err?.message || 'Transcription failed.');
        } finally {
          setBusy(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setError('Microphone permission denied.');
    }
  };

  if (!awake) {
    return (
      <div className="companion-shell">
        <div
          className="companion-ghost-pill"
          onMouseDown={(e) => startDrag(e, () => window.island?.setCompanionAwake?.(true))}
          title={`Click to chat with ${assistantName} • Drag to move`}
        >
          <CompanionEyes size="sm" mood={busy ? 'thinking' : 'idle'} />
        </div>
      </div>
    );
  }

  return (
    <div
      className="companion-shell"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer?.files?.[0];
        if (f) handleAttach(f);
      }}
    >
      <div
        className={`companion-card${hasAlbumColor ? ' is-dynamic' : ''}`}
        style={{ '--cmp-accent': accentColor || '#ffffff' }}
      >
        <div className="companion-head" onMouseDown={(e) => startDrag(e)}>
          <div className="companion-head__left">
            <CompanionEyes size="sm" mood={busy ? 'thinking' : 'idle'} />
            <span className="companion-head__name">{assistantName}</span>
          </div>

          <div className="companion-head__actions">
            <button
              type="button"
              className={`companion-icon-btn${pinned ? ' is-active' : ''}`}
              onClick={() => setPinned((p) => !p)}
              title={pinned ? 'Pinned awake — click to auto-fade on blur' : 'Pin open'}
            >
              <Icon.Pin width={11} height={11} filled={pinned} />
            </button>
            <button
              type="button"
              className="companion-icon-btn"
              onClick={() => {
                if (messages.length > 0) {
                  try { localStorage.setItem('island_handoff_chat', JSON.stringify(messages.filter((m) => !m.streaming).slice(-20))); } catch {}
                }
                window.island?.openWorkspace?.();
                window.island?.setCompanionAwake?.(false);
              }}
              title="Open in Full AI Workspace"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
            <button
              type="button"
              className="companion-icon-btn"
              onClick={() => window.island?.setCompanionAwake?.(false)}
              title="Fade to Ghost Eyes"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
            <button
              type="button"
              className="companion-icon-btn"
              onClick={() => window.island?.closeCompanion?.()}
              title="Close Floating Companion"
            >
              <Icon.Close width={12} height={12} />
            </button>
          </div>
        </div>

        <div ref={scrollRef} className="companion-messages">
          {messages.length === 0 ? (
            <div className="companion-empty">
              Drag anywhere • Click away to fade • Chats sync to Workspace
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="notch-chat__bubble notch-chat__bubble--user">
                    {msg.imageDataUrl && <img src={msg.imageDataUrl} alt="Attached" className="notch-chat__bubble-img" />}
                    {msg.text}
                  </div>
                );
              }
              return (
                <div key={msg.id} className="ask-msg-wrap">
                  {msg.weather && (
                    <div style={{ width: '100%' }}>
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
                    {msg.text ? renderFormatted(msg.text) : null}
                  </div>
                  {!msg.streaming && msg.text && (
                    <div className="ask-msg-actions">
                      <button
                        type="button"
                        className={`ask-msg-action-btn${copiedId === msg.id ? ' is-active' : ''}`}
                        onClick={async () => {
                          if (await copyTextReliable(msg.text)) {
                            setCopiedId(msg.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }
                        }}
                        title="Copy answer"
                      >
                        {copiedId === msg.id ? (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                          </svg>
                        )}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        className={`ask-msg-action-btn${speakingId === msg.id ? ' is-active' : ''}`}
                        onClick={() => {
                          if (speakingId === msg.id) {
                            stopSpeakingText();
                            setSpeakingId(null);
                          } else {
                            setSpeakingId(msg.id);
                            speakText(msg.text, { onEnd: () => setSpeakingId((c) => (c === msg.id ? null : c)) });
                          }
                        }}
                        title={speakingId === msg.id ? 'Stop speaking' : 'Read aloud'}
                      >
                        {speakingId === msg.id ? (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                            <rect x="6" y="6" width="12" height="12" rx="2" />
                          </svg>
                        ) : (
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                          </svg>
                        )}
                        <span>{speakingId === msg.id ? 'Stop' : 'Speak'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {error && <div style={{ fontSize: 11, color: '#fca5a5', padding: '0 4px 4px' }}>{error}</div>}

        <div className="utility-assistant-composer">
          {image && (
            <div className="utility-assistant-preview">
              <img src={image.dataUrl} alt="Preview" className="utility-assistant-preview__img" />
              <button type="button" className="utility-assistant-preview__remove" onClick={() => setImage(null)}>
                <Icon.Close width={10} height={10} />
              </button>
            </div>
          )}
          <div className="utility-assistant-composer__row">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleAttach(f);
                e.target.value = '';
              }}
            />
            <button type="button" className="utility-assistant-btn" onClick={() => fileRef.current?.click()} title="Attach image">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            </button>
            <input
              ref={inputRef}
              type="text"
              className="utility-assistant-input"
              placeholder={`Ask ${assistantName}…`}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
            />
            <button
              type="button"
              className="utility-assistant-btn"
              onClick={handleToggleMic}
              title={isRecording ? 'Stop & send voice' : 'Voice message'}
              style={isRecording ? { color: '#f87171' } : undefined}
            >
              <Icon.Mic width={13} height={13} />
            </button>
            <button
              type="button"
              className="utility-assistant-btn utility-assistant-btn--send"
              disabled={busy || (!input.trim() && !image)}
              onClick={() => handleSend()}
              style={(input.trim() || image) && !busy ? { background: '#fff', color: '#0b0b0e' } : { opacity: 0.4 }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="19" x2="12" y2="5" />
                <polyline points="5 12 12 5 19 12" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
