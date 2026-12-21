import { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import Titlebar from '../common/Titlebar';
import { useThemeMode } from '../common/useThemeMode';
import { useWindowState } from '../common/useWindowState';
import { Icon } from '../icons';
import islandIconHero from '../../assets/island-icon-64.png';
import WeatherCard from '../structured/WeatherCard';
import { getAssistantName } from '../../lib/assistant';
import { ENABLE_AI_V2 } from '../../lib/featureFlags';
import { copyTextReliable, generateChatTitle, isAllowedDocumentFile, openExternalUrl, parseFormattedChatLines, readDocumentFileAsAttachment, readImageFileAsAttachment, sendChatMessageStream, speakText, stopSpeakingText, transcribeAudioBlob } from '../../lib/ai-chat-client';
import WorkspaceToolPanel from './WorkspaceToolPanel';
import VoiceChatOverlay from './VoiceChatOverlay';
import ThoughtLine from '../micro/ThoughtLine';
import '../common/quiet-glass.css';
import './workspace.css';

const WORKSPACE_CHATS_KEY = 'island_workspace_chats';

function loadSavedChats() {
  try {
    const raw = localStorage.getItem(WORKSPACE_CHATS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function renderInlineSegments(text) {
  const linkSplit = String(text || '').split(/(\[[^\]]+\]\(https?:\/\/[^)]+\))/g);
  return linkSplit.map((chunk, idx) => {
    const m = chunk.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (m) {
      return (
        <a
          key={idx}
          href={m[2]}
          className="ws-md-link"
          onClick={(e) => {
            e.preventDefault();
            openExternalUrl(m[2]);
          }}
        >
          {m[1]}
        </a>
      );
    }
    const lines = parseFormattedChatLines(chunk);
    return lines.map((segments, lineIdx) => (
      <span key={`${idx}-${lineIdx}`}>
        {segments.map((seg, segIdx) => {
          if (seg.type === 'bold') return <strong key={segIdx}>{seg.value}</strong>;
          if (seg.type === 'italic') return <em key={segIdx}>{seg.value}</em>;
          if (seg.type === 'code') return <code key={segIdx} style={{ background: 'rgba(255,255,255,0.1)', borderRadius: 5, padding: '1px 5px', fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>{seg.value}</code>;
          return seg.value;
        })}
        {lineIdx < lines.length - 1 ? '\n' : null}
      </span>
    ));
  });
}

const GHOST_PHRASES = [
  ['who are', ' you'],
  ['what is', ' the weather today?'],
  ['what is the', ' current weather?'],
  ['tell me', ' about '],
  ['tell me about', ' the song '],
  ['can you', ' help me '],
  ['can u', ' search on web for '],
  ['set a', ' timer for '],
  ['set an', ' alarm for '],
  ['mark ', 'my task as done'],
  ['add a', ' task for today'],
  ['show my', ' current tasks'],
  ['find ', 'full stack jobs in India'],
  ['search ', 'for '],
  ['play ', 'some chill music'],
  ['review my', ' resume'],
  ['how do i', ' '],
  ['write a', ' '],
];

function getGhostSuggestion(val) {
  const s = String(val || '');
  if (!s || s.length < 3 || s.includes('\n')) return '';
  const low = s.toLowerCase();
  for (const [prefix, rest] of GHOST_PHRASES) {
    if (low === prefix || (low.startsWith(prefix) && rest.toLowerCase().startsWith(low.slice(prefix.length)) && low.length < prefix.length + rest.length)) {
      const full = prefix + rest;
      return full.slice(s.length);
    }
  }
  return '';
}

function CodeBlock({ lang, code }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ws-md-codewrap">
      <div className="ws-md-codehead">
        <span className="ws-md-codelang">{lang || 'code'}</span>
        <button
          type="button"
          className={`ws-md-codecopy${copied ? ' is-copied' : ''}`}
          onClick={async () => {
            const ok = await copyTextReliable(code);
            if (ok) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="ws-md-codeblock">{code}</pre>
    </div>
  );
}

function renderRichMarkdown(text) {
  if (!text) return null;
  const blocks = String(text).split(/(```[\s\S]*?```)/g);
  const elements = [];

  blocks.forEach((block, bIdx) => {
    if (block.startsWith('```') && block.endsWith('```')) {
      const raw = block.slice(3, -3);
      const langMatch = raw.match(/^([a-zA-Z0-9_+-]+)\n/);
      const lang = langMatch ? langMatch[1] : '';
      const inner = langMatch ? raw.slice(langMatch[0].length) : raw.replace(/^\n/, '');
      elements.push(
        <CodeBlock key={`code-${bIdx}`} lang={lang} code={inner.trimEnd()} />
      );
      return;
    }

    const lines = block.split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      // Detect Markdown table (header row + separator row)
      if (
        line.trim().startsWith('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        elements.push(
          <div key={`tbl-${bIdx}-${i}`} className="ws-md-table-wrap">
            <table className="ws-md-table">
              <thead>
                <tr>{headers.map((h, hi) => <th key={hi}>{renderInlineSegments(h)}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{renderInlineSegments(cell)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Headings (### / ## / #)
      const hMatch = line.match(/^\s*#{1,3}\s+(.+)$/);
      if (hMatch) {
        elements.push(<div key={`h-${bIdx}-${i}`} className="ws-md-h">{renderInlineSegments(hMatch[1])}</div>);
        i += 1;
        continue;
      }

      // Accumulate normal text lines
      const paraLines = [];
      while (
        i < lines.length &&
        !lines[i].match(/^\s*#{1,3}\s+/) &&
        !(lines[i].trim().startsWith('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1]))
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      const joined = paraLines.join('\n').trim();
      if (joined) {
        elements.push(<div key={`p-${bIdx}-${i}`}>{renderInlineSegments(joined)}</div>);
      }
    }
  });

  return elements;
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
  const { accentColor, isDynamic, hasAlbumColor, coverArtUrl, windowStyle } = useThemeMode();
  const { isMaximized, isTransitioning, toggleMaximize } = useWindowState();
  const [assistantName, setAssistantName] = useState(() => getAssistantName());
  const [savedChats, setSavedChats] = useState(loadSavedChats);
  const [activeChatId, setActiveChatId] = useState(() => `chat_${Date.now()}`);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [playingTrack, setPlayingTrack] = useState(null);
  const [webSearchOn, setWebSearchOn] = useState(false);
  const [activeSources, setActiveSources] = useState(null);
  const [inputText, setInputText] = useState('');
  const [activeTool, setActiveTool] = useState(ENABLE_AI_V2 ? null : 'media'); // null | 'image' | 'media' | 'tasks'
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
  const [attachedDoc, setAttachedDoc] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [chatError, setChatError] = useState(null);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [speakingMsgId, setSpeakingMsgId] = useState(null);

  useEffect(() => {
    const onNameChange = () => setAssistantName(getAssistantName());
    const onStorage = (e) => {
      if (e.key === WORKSPACE_CHATS_KEY) {
        setSavedChats(loadSavedChats());
      }
    };
    window.addEventListener('island:assistant-changed', onNameChange);
    window.addEventListener('storage', onStorage);
    window.island?.getState?.().then((s) => {
      if (s?.media?.active && s.media?.title) setPlayingTrack(s.media);
    }).catch(() => {});
    const unsubMedia = window.island?.on?.('media', (m) => {
      setPlayingTrack(m?.active && m?.title ? m : null);
    });
    return () => {
      window.removeEventListener('island:assistant-changed', onNameChange);
      window.removeEventListener('storage', onStorage);
      unsubMedia?.();
    };
  }, []);

  // Persist current chat into sidebar history whenever a turn finishes
  useEffect(() => {
    const clean = messages.filter((m) => !m.streaming && m.text);
    if (clean.length === 0) return;
    const firstUser = clean.find((m) => m.role === 'user');
    const firstAssistant = clean.find((m) => m.role === 'assistant');
    const fallbackTitle = (firstUser?.text || 'New Chat').slice(0, 42);
    let shouldGenerateTitle = false;

    setSavedChats((prev) => {
      const existing = prev.find((c) => c.id === activeChatId);
      const prevLen = existing?.messages?.length || 0;
      // Keep sidebar order stable when simply clicking/viewing an existing chat
      if (existing && clean.length <= prevLen) {
        return prev;
      }
      const hasAiTitle = Boolean(existing?.aiTitled);
      shouldGenerateTitle = !hasAiTitle && Boolean(firstUser?.text && firstAssistant?.text);
      const title = hasAiTitle ? existing.title : fallbackTitle;
      if (existing) {
        const updated = prev.map((c) =>
          c.id === activeChatId
            ? { ...c, title, aiTitled: hasAiTitle, messages: clean.slice(-30), updatedAt: Date.now() }
            : c
        );
        try { localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(updated)); } catch {}
        return updated;
      }
      const updated = [
        { id: activeChatId, title, aiTitled: hasAiTitle, messages: clean.slice(-30), updatedAt: Date.now() },
        ...prev,
      ].slice(0, 30);
      try { localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(updated)); } catch {}
      return updated;
    });

    if (shouldGenerateTitle && firstUser?.text && firstAssistant?.text) {
      const targetId = activeChatId;
      generateChatTitle(firstUser.text, firstAssistant.text).then((aiTitle) => {
        if (!aiTitle) return;
        setSavedChats((prev) => {
          const updated = prev.map((c) => (c.id === targetId ? { ...c, title: aiTitle, aiTitled: true } : c));
          try { localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(updated)); } catch {}
          return updated;
        });
      }).catch(() => {});
    }
  }, [messages, activeChatId]);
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
    setActiveTool(null);
    setActiveChatId(`chat_${Date.now()}`);
    setInputText('');
    setMessages([]);
    setAttachedImage(null);
    setAttachedDoc(null);
    setActiveSources(null);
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
      if (isAllowedDocumentFile(file)) {
        const doc = await readDocumentFileAsAttachment(file);
        setAttachedDoc(doc);
        return;
      }
      const att = await readImageFileAsAttachment(file);
      setAttachedImage(att);
    } catch (err) {
      setChatError(err?.message || 'Supported: images (PNG/JPG/WebP/GIF) or documents (PDF/TXT/MD/CSV/JSON).');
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
    if ((!textToSend && !attachedImage && !attachedDoc) || isBusy) return;

    const pendingImg = attachedImage;
    const pendingDoc = attachedDoc;
    const userMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: textToSend || (pendingDoc ? `Analyze ${pendingDoc.name}` : pendingImg ? 'Analyze this image' : ''),
      imageDataUrl: pendingImg?.dataUrl || null,
      docName: pendingDoc?.name || null,
    };
    const streamMsgId = `a_${Date.now() + 1}`;

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: streamMsgId, role: 'assistant', text: '', streaming: true, steps: [] },
    ]);
    if (overrideText === null) setInputText('');
    setAttachedImage(null);
    setAttachedDoc(null);
    setChatError(null);
    setIsBusy(true);

    try {
      const res = await sendChatMessageStream({
        text: userMsg.text,
        history: messages,
        image: pendingImg,
        document: pendingDoc,
        webSearch: webSearchOn,
        onStep: (label) => {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== streamMsgId) return m;
              const prevSteps = Array.isArray(m.steps) ? m.steps : [];
              if (prevSteps[prevSteps.length - 1] === label) return m;
              return { ...m, steps: [...prevSteps, String(label)] };
            })
          );
        },
        onToken: (fullText) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === streamMsgId ? { ...m, text: fullText } : m))
          );
        },
      });
      if (res?.ok && res.reply) {
        const msgSources = Array.isArray(res.sources) && res.sources.length > 0 ? res.sources : null;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId
              ? {
                  ...m,
                  text: res.reply,
                  model: res.model,
                  weather: res.weather || null,
                  sources: msgSources,
                  confirmAction: res.confirmAction || null,
                  confirmLabel: res.confirmLabel || null,
                  streaming: false,
                }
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

  const ghostText = getGhostSuggestion(inputText);

  const handleKeyDown = (e) => {
    if (e.key === 'Tab' && ghostText) {
      e.preventDefault();
      setInputText((prev) => prev + ghostText);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const hasText = inputText.trim().length > 0 || Boolean(attachedImage) || Boolean(attachedDoc);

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
      {coverArtUrl && (
        <div className="quiet-glass-ambient-art" aria-hidden="true">
          <img src={coverArtUrl} alt="" className="quiet-glass-ambient-art__img" />
          <div className="quiet-glass-ambient-art__overlay" />
        </div>
      )}
      <Titlebar
        title={ENABLE_AI_V2 ? assistantName : 'Island Studio'}
        accentColor={accentColor}
        isDynamic={hasAlbumColor}
        showBrand={!ENABLE_AI_V2}
        isMaximized={isMaximized}
        onToggleMaximize={toggleMaximize}
      />

      <div className="workspace-main-row">
        {!ENABLE_AI_V2 ? (
          <aside className="workspace-rail" aria-label="Island Studio Navigation">
            <div className="workspace-rail__items">
              {[
                {
                  id: 'media',
                  label: 'Media',
                  icon: (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="23 7 16 12 23 17 23 7" />
                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                    </svg>
                  ),
                },
                {
                  id: 'image',
                  label: 'Image',
                  icon: (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <polyline points="21 15 16 10 5 21" />
                    </svg>
                  ),
                },
                {
                  id: 'translate',
                  label: 'Translate',
                  icon: (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 8 6 6" />
                      <path d="m4 14 6-6 2-3" />
                      <path d="M2 5h12" />
                      <path d="M7 2h1" />
                      <path d="m22 22-5-10-5 10" />
                      <path d="M14 18h6" />
                    </svg>
                  ),
                },
                {
                  id: 'tools',
                  label: 'Tools',
                  icon: (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="1" x2="12" y2="23" />
                      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                    </svg>
                  ),
                },
                {
                  id: 'shelf',
                  label: 'Shelf',
                  icon: <Icon.Clipboard width={18} height={18} />,
                },
                {
                  id: 'cleaner',
                  label: 'Cleaner',
                  icon: (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 6h18" />
                      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                    </svg>
                  ),
                },
              ].map((nav) => (
                <button
                  key={nav.id}
                  type="button"
                  className={`workspace-rail__btn${activeTool === nav.id ? ' is-active' : ''}`}
                  onClick={() => setActiveTool(nav.id)}
                  title={nav.label}
                >
                  {activeTool === nav.id && (
                    <motion.div
                      layoutId="ws-rail-active-glider"
                      className="workspace-rail__glider"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    />
                  )}
                  <span className="workspace-rail__icon">{nav.icon}</span>
                  <span className="workspace-rail__label">{nav.label}</span>
                </button>
              ))}
            </div>

            <div className="workspace-rail__footer">
              {coverArtUrl && (
                <button
                  type="button"
                  className="workspace-rail__art-btn"
                  onClick={() => window.island?.media?.control?.('playPause')}
                  title={playingTrack?.title ? `${playingTrack.title} — Click to Play/Pause` : 'Now Playing'}
                >
                  <img src={coverArtUrl} alt="" className="workspace-rail__art-img" />
                </button>
              )}
              <button
                type="button"
                className="workspace-rail__btn"
                onClick={() => window.island?.openSettings?.()}
                title="Settings"
              >
                <span className="workspace-rail__icon">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </span>
                <span className="workspace-rail__label">Settings</span>
              </button>
            </div>
          </aside>
        ) : (
        <aside
          className={`workspace-sidebar${sidebarOpen ? ' is-open' : ' is-collapsed'}`}
          aria-label="Conversation history"
        >
          <div className="workspace-sidebar__top-row">
            {sidebarOpen && <span className="workspace-sidebar__brand-name">{ENABLE_AI_V2 ? assistantName : 'Island Studio'}</span>}
            {titlebarToggle}
          </div>
          <div className="workspace-sidebar__nav">
            {ENABLE_AI_V2 && (
              <>
                <button
                  type="button"
                  className="workspace-nav-item"
                  onClick={handleNewChat}
                  title="New chat"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                  </svg>
                  {sidebarOpen && <span>New chat</span>}
                </button>

                <button
                  type="button"
                  className="workspace-nav-item"
                  onClick={() => {
                    if (!sidebarOpen) toggleSidebar();
                    setShowSearch((s) => !s);
                  }}
                  title="Search chats"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  {sidebarOpen && <span>Search chats</span>}
                </button>
              </>
            )}

            <button
              type="button"
              className={`workspace-nav-item${activeTool === 'image' ? ' is-active' : ''}`}
              onClick={() => setActiveTool((prev) => (prev === 'image' ? null : 'image'))}
              title="Image & BG Remover"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
              {sidebarOpen && <span>Image &amp; BG Tools</span>}
            </button>

            <button
              type="button"
              className={`workspace-nav-item${activeTool === 'media' ? ' is-active' : ''}`}
              onClick={() => setActiveTool((prev) => (prev === 'media' ? null : 'media'))}
              title="Video & Audio Convert"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
              {sidebarOpen && <span>Video &amp; Audio</span>}
            </button>

            <button
              type="button"
              className={`workspace-nav-item${activeTool === 'tasks' ? ' is-active' : ''}`}
              onClick={() => setActiveTool((prev) => (prev === 'tasks' ? null : 'tasks'))}
              title="Tasks"
            >
              <Icon.CheckSquare width={15} height={15} />
              {sidebarOpen && <span>Tasks</span>}
            </button>
          </div>

          {ENABLE_AI_V2 && sidebarOpen && showSearch && (
            <div className="workspace-sidebar__search-wrap">
              <input
                type="text"
                className="workspace-sidebar__search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats…"
                autoFocus
              />
            </div>
          )}

          {ENABLE_AI_V2 && sidebarOpen && (
            <div className="workspace-sidebar__content">
              <div className="workspace-sidebar__section-label">Recents</div>
              {(() => {
                const q = searchQuery.trim().toLowerCase();
                const filtered = q
                  ? savedChats.filter((c) => c.title.toLowerCase().includes(q))
                  : savedChats;
                if (filtered.length === 0) {
                  return (
                    <div className="workspace-sidebar__empty">
                      <span className="workspace-sidebar__empty-label">{q ? 'No matches' : 'No conversations yet'}</span>
                    </div>
                  );
                }
                return (
                  <div className="workspace-sidebar__list">
                    {filtered.map((c) => (
                      <div
                        key={c.id}
                        className={`workspace-sidebar__item${!activeTool && c.id === activeChatId ? ' is-active' : ''}`}
                        onClick={() => {
                          setActiveTool(null);
                          setActiveChatId(c.id);
                          setMessages(c.messages || []);
                          setActiveSources(null);
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            setActiveTool(null);
                            setActiveChatId(c.id);
                            setMessages(c.messages || []);
                            setActiveSources(null);
                          }
                        }}
                      >
                        <span className="workspace-sidebar__item-title">{c.title}</span>
                        <button
                          type="button"
                          className="workspace-sidebar__item-del"
                          title="Delete chat"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSavedChats((prev) => {
                              const next = prev.filter((item) => item.id !== c.id);
                              try { localStorage.setItem(WORKSPACE_CHATS_KEY, JSON.stringify(next)); } catch {}
                              return next;
                            });
                            if (c.id === activeChatId) handleNewChat();
                          }}
                        >
                          <Icon.Close width={11} height={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          <div className="workspace-sidebar__footer">
            <button
              type="button"
              className={`workspace-profile-btn${activeTool === 'settings' ? ' is-active' : ''}`}
              onClick={() => setActiveTool((prev) => (prev === 'settings' ? null : 'settings'))}
              title="AI Settings"
            >
              <img src={islandIconHero} alt="" width={24} height={24} className="workspace-profile-btn__avatar" />
              {sidebarOpen && (
                <>
                  <div className="workspace-profile-btn__meta">
                    <span className="workspace-profile-btn__name">{assistantName}</span>
                    <span className="workspace-profile-btn__sub">
                      {(() => {
                        try {
                          const m = localStorage.getItem('island_groq_chat_model') || 'openai/gpt-oss-120b';
                          if (m.includes('120b')) return 'GPT-OSS 120B';
                          if (m.includes('70b')) return 'Llama 3.3 70B';
                          if (m.includes('20b')) return 'GPT-OSS 20B';
                          return m.split('/').pop();
                        } catch {
                          return 'GPT-OSS 120B';
                        }
                      })()}
                    </span>
                  </div>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="workspace-profile-btn__gear">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </>
              )}
            </button>
          </div>
        </aside>
        )}

        {/* Main Conversation Canvas */}
        <main
          className={`workspace-canvas${!activeTool && messages.length === 0 ? ' is-empty' : ''}`}
          role="main"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer?.files?.[0];
            if (f) handleAttachImage(f);
          }}
        >
          {activeTool ? (
            <WorkspaceToolPanel
              tool={activeTool}
              onBackToChat={() => setActiveTool(null)}
              onSendImageToChat={(file) => {
                setActiveTool(null);
                handleAttachImage(file);
              }}
              onAskAiPrompt={(prompt) => {
                setActiveTool(null);
                handleSend(prompt);
              }}
            />
          ) : messages.length === 0 ? (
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
                Ready when you are.
              </p>
              <div className="workspace-starters">
                {(playingTrack ? [
                  { label: `Tell me about "${playingTrack.title}"`, prompt: `Tell me about the song "${playingTrack.title}"${playingTrack.artist ? ` by ${playingTrack.artist}` : ''}` },
                  { label: 'What is the current weather?', prompt: 'What is the current weather?' },
                  { label: 'Add a task for today', prompt: 'Show my current tasks' },
                ] : [
                  { label: 'What is the current weather?', prompt: 'What is the current weather?' },
                  { label: 'Play some chill acoustic music', prompt: 'Play Kabhi Kabhi Aditi on YouTube Music' },
                  { label: 'Show my current tasks', prompt: 'Show my current tasks' },
                ]).map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="workspace-starter-row"
                    onClick={() => handleSend(item.prompt)}
                  >
                    <Icon.Sparkles width={13} height={13} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div ref={scrollRef} className="workspace-thread">
              <div className="workspace-thread__inner">
                {messages.map((msg) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="workspace-msg-user-wrap">
                        <div className="workspace-msg-user">
                          {msg.imageDataUrl && (
                            <img src={msg.imageDataUrl} alt="Attached" className="workspace-msg-user__img" />
                          )}
                          {msg.docName && (
                            <div className="workspace-msg-user__doc">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                              </svg>
                              <span>{msg.docName}</span>
                            </div>
                          )}
                          {msg.text}
                        </div>
                        {msg.text && (
                          <button
                            type="button"
                            className={`workspace-msg-user__copy${copiedMsgId === msg.id ? ' is-active' : ''}`}
                            onClick={async () => {
                              const ok = await copyTextReliable(msg.text);
                              if (ok) {
                                setCopiedMsgId(msg.id);
                                setTimeout(() => setCopiedMsgId(null), 1500);
                              }
                            }}
                            title="Copy prompt"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                                Copied
                              </>
                            ) : (
                              <>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                                Copy
                              </>
                            )}
                          </button>
                        )}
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
                        {msg.streaming !== undefined && (
                          <div style={{ marginBottom: msg.text ? 6 : 0 }}>
                            <ThoughtLine
                              label={msg.steps?.length ? (typeof msg.steps[msg.steps.length - 1] === 'string' ? msg.steps[msg.steps.length - 1] : msg.steps[msg.steps.length - 1]?.label || 'Thinking…') : 'Thinking…'}
                              doneLabel="Thought for"
                              steps={msg.steps || []}
                              working={Boolean(msg.streaming && !msg.text)}
                              fontSize={13}
                              color={msg.streaming && !msg.text ? 'rgba(244,244,246,0.78)' : 'rgba(244,244,246,0.48)'}
                              glyphColor="rgba(244,244,246,0.72)"
                            />
                          </div>
                        )}
                        {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                          <div className="ws-inline-sources">
                            {msg.sources.slice(0, 3).map((src, i) => (
                              <button
                                key={`${src.url}-${i}`}
                                type="button"
                                className="ws-inline-source-pill"
                                onClick={() => openExternalUrl(src.url)}
                                title={src.title || src.url}
                              >
                                {src.domain && (
                                  <img
                                    src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(src.domain)}&sz=32`}
                                    alt=""
                                    className="ws-source-favicon"
                                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                  />
                                )}
                                <span>{src.domain || 'Web'}</span>
                              </button>
                            ))}
                            {msg.sources.length > 3 && (
                              <button
                                type="button"
                                className="ws-inline-source-pill ws-inline-source-pill--more"
                                onClick={() => setActiveSources(msg.sources)}
                              >
                                +{msg.sources.length - 3} sources
                              </button>
                            )}
                          </div>
                        )}
                        {msg.text ? renderRichMarkdown(msg.text) : null}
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
                          {msg.confirmAction && (
                            <>
                              <button
                                type="button"
                                className="workspace-sources-pill is-active"
                                onClick={async () => {
                                  const act = msg.confirmAction;
                                  const res = await window.island?.ultron?.confirmAction?.(act);
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id
                                        ? {
                                            ...m,
                                            confirmAction: null,
                                            text: res?.ok ? (res.reply || 'Done.') : (res?.error || 'Action failed.'),
                                          }
                                        : m
                                    )
                                  );
                                }}
                              >
                                <span>Confirm</span>
                              </button>
                              <button
                                type="button"
                                className="workspace-msg-ai__action-btn"
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((m) =>
                                      m.id === msg.id ? { ...m, confirmAction: null, text: 'Cancelled.' } : m
                                    )
                                  );
                                }}
                              >
                                <span>Cancel</span>
                              </button>
                            </>
                          )}
                          {msg.sources && msg.sources.length > 0 && (
                            <button
                              type="button"
                              className={`workspace-sources-pill${activeSources === msg.sources ? ' is-active' : ''}`}
                              onClick={() => setActiveSources((cur) => (cur === msg.sources ? null : msg.sources))}
                              title="View reference sources"
                            >
                              <span>Sources ({msg.sources.length})</span>
                              <span>›</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bottom Message Composer */}
          {!activeTool && (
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

              {attachedDoc && (
                <div className="workspace-doc-chip">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <span className="workspace-doc-chip__name">{attachedDoc.name}</span>
                  <button
                    type="button"
                    className="workspace-doc-chip__rm"
                    onClick={() => setAttachedDoc(null)}
                    title="Remove document"
                    aria-label="Remove document"
                  >
                    <Icon.Close width={10} height={10} />
                  </button>
                </div>
              )}

              <div className="workspace-composer__row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.txt,.md,.csv,.json"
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
                  title="Attach image or document (PDF, TXT, MD, CSV)"
                  aria-label="Attach image or document"
                  style={{ marginRight: 4 }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                </button>

                <div className="workspace-composer__input-wrap">
                  {ghostText && (
                    <div className="workspace-composer__ghost" aria-hidden="true">
                      <span className="workspace-composer__ghost-typed">{inputText}</span>
                      <span className="workspace-composer__ghost-hint">{ghostText}</span>
                    </div>
                  )}
                  <textarea
                    ref={textareaRef}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onPaste={handlePaste}
                    onKeyDown={handleKeyDown}
                    placeholder={`Ask ${assistantName}`}
                    className="workspace-composer__input"
                    rows={1}
                    aria-label="Message Island AI"
                    spellCheck={true}
                  />
                </div>

                <button
                  type="button"
                  className="workspace-composer__action-btn"
                  onClick={() => setWebSearchOn((w) => !w)}
                  title={webSearchOn ? 'Web Search ON (Serper / Tavily)' : 'Web Search AUTO (click to force)'}
                  aria-label="Toggle Web Sources"
                  style={webSearchOn ? { color: '#93c5fd', background: 'rgba(147, 197, 253, 0.14)' } : undefined}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="2" y1="12" x2="22" y2="12" />
                    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                  </svg>
                </button>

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

                {hasText ? (
                  <button
                    type="button"
                    className="workspace-composer__action-btn workspace-composer__send-btn is-active"
                    disabled={isBusy}
                    onClick={() => handleSend()}
                    title="Send message"
                    aria-label="Send message"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="12" y1="19" x2="12" y2="5" />
                      <polyline points="5 12 12 5 19 12" />
                    </svg>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="workspace-composer__action-btn workspace-composer__voice-btn"
                    onClick={() => {
                      stopSpeakingText();
                      setSpeakingMsgId(null);
                      setVoiceChatOpen(true);
                    }}
                    title={`Live voice chat with ${assistantName}`}
                    aria-label={`Live voice chat with ${assistantName}`}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                      <line x1="4" y1="10" x2="4" y2="14" />
                      <line x1="8" y1="7" x2="8" y2="17" />
                      <line x1="12" y1="4" x2="12" y2="20" />
                      <line x1="16" y1="7" x2="16" y2="17" />
                      <line x1="20" y1="10" x2="20" y2="14" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </div>
          )}

          {voiceChatOpen && (
            <VoiceChatOverlay
              assistantName={assistantName}
              messages={messages}
              webSearchOn={webSearchOn}
              accentColor={accentColor}
              hasAlbumColor={hasAlbumColor}
              onAddTurn={({ userMsg, aiMsg, updateId, patch, removeId }) => {
                if (userMsg && aiMsg) {
                  setMessages((prev) => [...prev, userMsg, aiMsg]);
                } else if (updateId && patch) {
                  setMessages((prev) =>
                    prev.map((m) => (m.id === updateId ? { ...m, ...patch } : m))
                  );
                } else if (removeId) {
                  setMessages((prev) => prev.filter((m) => m.id !== removeId));
                }
              }}
              onClose={() => setVoiceChatOpen(false)}
            />
          )}
        </main>

        {activeSources && activeSources.length > 0 && (
          <aside className="workspace-sources-drawer" aria-label="Reference Sources">
            <div className="workspace-sources-drawer__head">
              <span>Citations ({activeSources.length})</span>
              <button
                type="button"
                className="workspace-composer__action-btn"
                onClick={() => setActiveSources(null)}
                aria-label="Close sources"
              >
                <Icon.Close width={13} height={13} />
              </button>
            </div>
            <div className="workspace-sources-list">
              {activeSources.map((src, i) => (
                <button
                  key={`${src.url}-${i}`}
                  type="button"
                  className="workspace-source-card"
                  onClick={() => openExternalUrl(src.url)}
                  title={src.url}
                >
                  <span className="workspace-source-card__domain">
                    {src.domain && (
                      <img
                        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(src.domain)}&sz=32`}
                        alt=""
                        className="ws-source-favicon"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    )}
                    <span>{src.domain || 'Web'}</span>
                  </span>
                  <span className="workspace-source-card__title">{src.title}</span>
                  {src.snippet && (
                    <span className="workspace-source-card__snippet">{src.snippet}</span>
                  )}
                </button>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
