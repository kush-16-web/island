import { useState, useRef, useEffect } from 'react';
import Titlebar from '../common/Titlebar';
import { useThemeMode } from '../common/useThemeMode';
import { useWindowState } from '../common/useWindowState';
import { Icon } from '../icons';
import islandIconHero from '../../assets/island-icon-64.png';
import WeatherCard from '../structured/WeatherCard';
import { copyTextReliable, parseFormattedChatLines, readImageFileAsAttachment, sendChatMessageStream, speakText, stopSpeakingText, transcribeAudioBlob } from '../../lib/ai-chat-client';
import '../common/quiet-glass.css';
import './workspace.css';

function renderFormattedText(text) {
  const lines = parseFormattedChatLines(text);
  if (lines.length === 0) return null;
  return lines.map((segments, lineIdx) => (
    <span key={lineIdx}>
      {segments.map((seg, segIdx) => {
        if (seg.type === 'bold') return <strong key={segIdx}>{seg.value}</strong>;
        if (seg.type === 'italic') return <em key={segIdx}>{seg.value}</em>;
        if (seg.type === 'code') return <code key={segIdx} style={{ background: 'rgba(255,255,255,0.1)', borderRadius: 5, padding: '1px 5px', fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>{seg.value}</code>;
        return seg.value;
      })}
      {lineIdx < lines.length - 1 ? '\n' : null}
    </span>
  ));
}

/**
 * WorkspaceApp: AI Desktop Companion (Phase 1A.4).
 * 
 * Dimensions: 680×520 default (min 600×440).
 * Features:
 * - Collapsible ChatGPT-style left sidebar (190px) with New Chat & history area
 * - Smooth collapse/expand transition with state persistence
 * - Dedicated sidebar toggle in titlebar when collapsed
 * - Clean, quiet conversation canvas with minimal empty state
 * - Refined single-surface composer (no double border, monochrome send button)
 * - Fluid, restrained maximize/restore layout adaptation (180–220ms)
 */
export default function WorkspaceApp() {
  const { accentColor, isDynamic, hasAlbumColor, windowStyle } = useThemeMode();
  const { isMaximized, isTransitioning, toggleMaximize } = useWindowState();
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState(() => {
    try {
      const raw = localStorage.getItem('island_handoff_chat');
      if (raw) {
        localStorage.removeItem('island_handoff_chat');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [attachedImage, setAttachedImage] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [speakingMsgId, setSpeakingMsgId] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('island_sidebar_collapsed') !== 'true';
    }
    return true;
  });

  const textareaRef = useRef(null);
  const scrollRef = useRef(null);
  const fileInputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);

  useEffect(() => {
    textareaRef.current?.focus();
    const onFocus = () => {
      try {
        const raw = localStorage.getItem('island_handoff_chat');
        if (raw) {
          localStorage.removeItem('island_handoff_chat');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setMessages(parsed);
          }
        }
      } catch {}
      textareaRef.current?.focus();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isBusy]);

  // Auto-resize textarea height smoothly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [inputText]);

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('island_sidebar_collapsed', String(!next));
      }
      return next;
    });
  };

  const handleNewChat = () => {
    setInputText('');
    setMessages([]);
    setAttachedImage(null);
    setChatError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.focus();
    }
  };

  const handleClear = () => {
    setInputText('');
    setAttachedImage(null);
    setChatError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.focus();
    }
  };

  const handleAttachImage = async (file) => {
    if (!file) return;
    setChatError(null);
    try {
      const att = await readImageFileAsAttachment(file);
      setAttachedImage(att);
    } catch (err) {
      setChatError(err?.message || 'Only images are supported.');
    }
  };

  const handlePaste = async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const f = item.getAsFile();
        if (f) await handleAttachImage(f);
        return;
      }
    }
  };

  const handleSend = async (overrideText = null) => {
    const textToSend = (overrideText !== null ? overrideText : inputText).trim();
    if ((!textToSend && !attachedImage) || isBusy) return;

    const pendingImg = attachedImage;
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
    if (overrideText === null) setInputText('');
    setAttachedImage(null);
    setChatError(null);
    setIsBusy(true);

    try {
      const res = await sendChatMessageStream({
        text: userMsg.text,
        history: messages,
        image: pendingImg,
        onToken: (fullText) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === streamMsgId ? { ...m, text: fullText } : m))
          );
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
        setChatError(res?.error || 'Could not get a response.');
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== streamMsgId));
      setChatError(err?.message || 'Chat request failed.');
    } finally {
      setIsBusy(false);
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
  };

  const handleTriggerVoice = async () => {
    if (isRecording) {
      try { mediaRecorderRef.current?.stop(); } catch {}
      setIsRecording(false);
      return;
    }
    setChatError(null);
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
        setIsBusy(true);
        try {
          const tr = await transcribeAudioBlob(blob);
          const spoken = (tr?.text || '').trim();
          if (spoken) {
            if (!inputText.trim() && !attachedImage) {
              setIsBusy(false);
              await handleSend(spoken);
              return;
            }
            setInputText((prev) => (prev ? `${prev} ${spoken}` : spoken));
          } else {
            setChatError(tr?.error || 'Did not catch any speech.');
          }
        } catch (err) {
          setChatError(err?.message || 'Transcription failed.');
        } finally {
          setIsBusy(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setChatError('Microphone permission denied.');
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const hasText = inputText.trim().length > 0 || Boolean(attachedImage);

  // Sidebar toggle icon for titlebar
  const titlebarToggle = (
    <button
      type="button"
      className="workspace-titlebar-toggle"
      onClick={toggleSidebar}
      title={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}
      aria-label={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <path d="M9 3v18" />
      </svg>
    </button>
  );

  return (
    <div
      className={`quiet-glass-window workspace-layout${hasAlbumColor ? ' is-dynamic' : ''}${isMaximized ? ' is-maximized' : ''}${isTransitioning ? ' is-transitioning' : ''}`}
      style={windowStyle}
    >
      <Titlebar
        title="Island AI"
        subtitle={hasAlbumColor ? 'Dynamic' : ''}
        accentColor={accentColor}
        isDynamic={hasAlbumColor}
        leftAction={!sidebarOpen ? titlebarToggle : null}
        isMaximized={isMaximized}
        onToggleMaximize={toggleMaximize}
      />

      <div className="workspace-main-row">
        {/* Collapsible Left Sidebar */}
        <aside
          className={`workspace-sidebar${sidebarOpen ? ' is-open' : ' is-collapsed'}`}
          aria-label="Conversation history"
          aria-hidden={!sidebarOpen}
        >
          <div className="workspace-sidebar__header">
            <button
              type="button"
              className="workspace-sidebar__new-chat-btn"
              onClick={handleNewChat}
              title="Start a new dialogue"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>New Chat</span>
            </button>

            <button
              type="button"
              className="workspace-sidebar__toggle-btn"
              onClick={toggleSidebar}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="18" height="18" x="3" y="3" rx="2" />
                <path d="M9 3v18" />
              </svg>
            </button>
          </div>

          <div className="workspace-sidebar__content">
            <div className="workspace-sidebar__empty">
              <span className="workspace-sidebar__empty-label">No conversations yet</span>
              <span className="workspace-sidebar__empty-sub">Saved chats will appear here</span>
            </div>
          </div>
        </aside>

        {/* Main Conversation Canvas */}
        <main
          className="workspace-canvas"
          role="main"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer?.files?.[0];
            if (f) handleAttachImage(f);
          }}
        >
          {messages.length === 0 ? (
            <div className="workspace-canvas__center">
              <div className="workspace-brand-hero" aria-hidden="true">
                <img
                  src={islandIconHero}
                  className={`workspace-brand-icon${hasAlbumColor ? ' is-dynamic' : ''}`}
                  alt=""
                  width={38}
                  height={38}
                />
              </div>
              <p className="workspace-canvas__prompt">
                How can I help you today?
              </p>
            </div>
          ) : (
            <div ref={scrollRef} className="workspace-thread">
              <div className="workspace-thread__inner">
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="workspace-msg-user">
                        {msg.imageDataUrl && (
                          <img src={msg.imageDataUrl} alt="Attached" className="workspace-msg-user__img" />
                        )}
                        {msg.text}
                      </div>
                    );
                  }
                  return (
                    <div key={msg.id} className="workspace-msg-ai">
                      {msg.weather && (
                        <div style={{ width: '100%', maxWidth: 340 }}>
                          <WeatherCard weather={msg.weather} />
                        </div>
                      )}
                      <div className="workspace-msg-ai__body">
                        {msg.streaming && !msg.text ? (
                          <div className="ask-typing-dots" aria-label="Thinking">
                            <span />
                            <span />
                            <span />
                          </div>
                        ) : (
                          renderFormattedText(msg.text)
                        )}
                      </div>
                      {!msg.streaming && msg.text && (
                        <div className="workspace-msg-ai__actions">
                          <button
                            type="button"
                            className={`workspace-msg-ai__action-btn${copiedMsgId === msg.id ? ' is-active' : ''}`}
                            onClick={async () => {
                              const ok = await copyTextReliable(msg.text);
                              if (ok) {
                                setCopiedMsgId(msg.id);
                                setTimeout(() => setCopiedMsgId(null), 1500);
                              }
                            }}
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
                            className={`workspace-msg-ai__action-btn${speakingMsgId === msg.id ? ' is-active' : ''}`}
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
            </div>
          )}

          {/* Bottom Message Composer */}
          <div className="workspace-composer-container">
            {chatError && (
              <div style={{ fontSize: 12, color: '#fca5a5', marginBottom: 6, paddingLeft: 6 }}>{chatError}</div>
            )}
            <div className="workspace-composer">
              {attachedImage && (
                <div className="workspace-preview">
                  <img src={attachedImage.dataUrl} alt="Preview" className="workspace-preview__img" />
                  <button
                    type="button"
                    className="workspace-preview__remove"
                    onClick={() => setAttachedImage(null)}
                    title="Remove image"
                    aria-label="Remove image"
                  >
                    <Icon.Close width={10} height={10} />
                  </button>
                </div>
              )}

              <div className="workspace-composer__row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleAttachImage(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="workspace-composer__action-btn"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach image (PNG, JPG, WebP)"
                  aria-label="Attach image"
                  style={{ marginRight: 4 }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                    <circle cx="8.5" cy="8.5" r="1.5" />
                    <polyline points="21 15 16 10 5 21" />
                  </svg>
                </button>

                <textarea
                  ref={textareaRef}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask anything or paste an image (Ctrl+V)..."
                  className="workspace-composer__input"
                  rows={1}
                  aria-label="Message Island AI"
                  spellCheck={false}
                />

                <button
                  type="button"
                  className="workspace-composer__action-btn"
                  onClick={handleTriggerVoice}
                  title={isRecording ? 'Stop & send voice' : 'Voice message (Whisper)'}
                  aria-label="Voice message"
                  style={isRecording ? { color: '#f87171' } : undefined}
                >
                  <Icon.Mic width={15} height={15} />
                </button>

                <button
                  type="button"
                  className={`workspace-composer__action-btn workspace-composer__send-btn${hasText ? ' is-active' : ''}`}
                  disabled={!hasText || isBusy}
                  onClick={() => handleSend()}
                  title={hasText ? 'Send message' : 'Type a message'}
                  aria-label="Send message"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="12" y1="19" x2="12" y2="5" />
                    <polyline points="5 12 12 5 19 12" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
