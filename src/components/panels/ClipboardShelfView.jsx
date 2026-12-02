import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../icons';
import CompanionEyes from '../CompanionEyes';
import { formatHumanEta, shelfActions, useShelfJobs } from '../../lib/shelf-jobs';
import { createSnippet, loadNotesState, saveNotesState } from '../../lib/notes';
import CropZoomStage from './CropZoomStage';

const SUB_TABS = [
  { id: 'clips', label: 'Shelf' },
  { id: 'notes', label: 'Notes' },
  { id: 'convert', label: 'Convert' },
  { id: 'share', label: 'Share' },
  { id: 'download', label: 'Download' },
];

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'links', label: 'Links' },
  { id: 'images', label: 'Images' },
  { id: 'videos', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'files', label: 'Files' },
];

const CONVERTIBLE_CATS = new Set(['images', 'audio', 'videos']);
const VIDEO_ONLY_TARGETS = new Set(['mp4', 'webm', 'gif']);
const GLIDE_SPRING = { type: 'spring', stiffness: 460, damping: 34, mass: 0.75 };

const DOC_BADGE_COLORS = {
  PDF: '#ff453a',
  CSV: '#30d158',
  XLS: '#30d158',
  XLSX: '#30d158',
  MP4: '#bf5af2',
  MKV: '#bf5af2',
  MOV: '#bf5af2',
  WEBM: '#bf5af2',
  MP3: '#0a84ff',
  WAV: '#0a84ff',
  FLAC: '#0a84ff',
  M4A: '#0a84ff',
  ZIP: '#ff9f0a',
  RAR: '#ff9f0a',
  '7Z': '#ff9f0a',
  TXT: '#64d2ff',
  DOC: '#0a84ff',
  DOCX: '#0a84ff',
  MD: '#64d2ff',
};

function extractFilePathsFromDrop(e) {
  const files = Array.from(e.dataTransfer?.files || []);
  const paths = [];
  for (const f of files) {
    const fp = window.island?.shelf?.getFilePath?.(f) || f.path;
    if (fp) paths.push(fp);
  }
  return paths;
}

function toLocalMediaUrl(filePath, mediaBaseUrl) {
  if (!filePath) return '';
  if (mediaBaseUrl) {
    return `${mediaBaseUrl}&path=${encodeURIComponent(String(filePath))}`;
  }
  return `island-media://local/?path=${encodeURIComponent(String(filePath))}`;
}

function drawAmbientVideoFrame(videoEl, canvasEl) {
  if (!videoEl || !canvasEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) return;
  try {
    const ctx = canvasEl.getContext('2d');
    if (ctx) ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  } catch {
    // ignore cross-origin or transient decode errors
  }
}

function formatPlayerClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatQualityHint(sizeBytes, qualityVal) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return qualityVal >= 90 ? 'Original' : qualityVal >= 75 ? 'Balanced' : 'Compact';
  }
  const factor = qualityVal >= 90 ? 1 : qualityVal >= 75 ? 0.62 : 0.34;
  const est = Math.max(1024, Math.round(sizeBytes * factor));
  if (est >= 1024 * 1024) return `~${(est / (1024 * 1024)).toFixed(1)} MB`;
  return `~${Math.round(est / 1024)} KB`;
}

function getFormatLabel(item) {
  if (!item) return '';
  if (item.ext) return item.ext.replace('.', '').toUpperCase();
  if (item.category === 'links') return 'LINK';
  if (item.category === 'text') return 'TEXT';
  return (item.category || 'FILE').toUpperCase();
}

function FormatTargetPills({ targets, activeTarget, layoutKey, onSelect }) {
  return (
    <div className="shelf-pills">
      {targets.map((fmt) => {
        const isAct = activeTarget === fmt;
        return (
          <button
            key={fmt}
            type="button"
            className={`shelf-pill${isAct ? ' is-active' : ''}`}
            onClick={() => onSelect(fmt)}
          >
            {isAct && (
              <motion.span
                layoutId={layoutKey}
                className="shelf-pill__glide"
                transition={GLIDE_SPRING}
              />
            )}
            <span className="shelf-pill__label">{fmt.toUpperCase()}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function ClipboardShelfView({
  initialFile = null,
  onBack = null,
  companionMood = 'idle',
  companionAnimations = true,
  isMusicPlaying = false,
}) {
  const jobs = useShelfJobs();
  const {
    items,
    subTab,
    pinned,
    convFile,
    convInfo,
    targetFmt,
    convQuality,
    convWidth,
    convRotate,
    convCrop,
    convCropOpen,
    convNaturalSize,
    convRemoveBg,
    convBgPreviewUrl,
    convBgBusy,
    convHasRevert,
    convOverlayText,
    convOverlayX,
    convOverlayY,
    convOverlayStyle,
    convRunning,
    convProgress,
    convResult,
    convError,
    shareMode,
    shareFile,
    lanStatus,
    lanBusy,
    p2pDirection,
    p2pRoomInput,
    p2pSession,
    p2pStatusText,
    p2pProgress,
    p2pCompleted,
    dlUrl,
    dlFetching,
    dlMeta,
    dlFormatId,
    dlRunning,
    dlPhase,
    dlProgress,
    dlSpeed,
    dlEta,
    dlResult,
    dlError,
  } = jobs;

  const [category, setCategory] = useState('all');
  const [copiedId, setCopiedId] = useState(null);
  const [notesState, setNotesState] = useState(loadNotesState);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const lastDragOverTsRef = useRef(0);
  const lastAppliedDropIdRef = useRef(null);
  const previewCanvasRef = useRef(null);
  const videoRef = useRef(null);
  const ambientCanvasRef = useRef(null);
  const scrubTrackRef = useRef(null);
  const videoHudTimerRef = useRef(null);
  const savedVideoTimeRef = useRef(0);
  const [draggingText, setDraggingText] = useState(false);
  const [draggingScrub, setDraggingScrub] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [showVideoHud, setShowVideoHud] = useState(true);
  const [videoMuted, setVideoMuted] = useState(true);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [mediaBaseUrl, setMediaBaseUrl] = useState('');

  const bumpVideoHud = () => {
    setShowVideoHud(true);
    if (videoHudTimerRef.current) clearTimeout(videoHudTimerRef.current);
    videoHudTimerRef.current = setTimeout(() => {
      setShowVideoHud(false);
    }, 2200);
  };

  useEffect(() => {
    if (!videoPlaying || draggingScrub) {
      setShowVideoHud(true);
      if (videoHudTimerRef.current) clearTimeout(videoHudTimerRef.current);
      return undefined;
    }
    bumpVideoHud();
    return () => {
      if (videoHudTimerRef.current) clearTimeout(videoHudTimerRef.current);
    };
  }, [videoPlaying, draggingScrub]);

  useEffect(() => {
    let alive = true;
    window.island?.converter?.getMediaBaseUrl?.().then((u) => {
      if (alive && u) setMediaBaseUrl(u);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    setVideoPlaying(false);
    setVideoTime(0);
    setVideoDuration(0);
    savedVideoTimeRef.current = 0;
  }, [convFile?.filePath]);

  useEffect(() => {
    if (subTab !== 'convert' || convCropOpen) {
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
      }
      setVideoPlaying(false);
    }
  }, [subTab, convCropOpen]);

  useEffect(() => {
    if (!draggingScrub) return undefined;
    const seekAt = (clientX) => {
      const rect = scrubTrackRef.current?.getBoundingClientRect();
      const v = videoRef.current;
      if (!rect || rect.width <= 0 || !v || !videoDuration) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const nextTime = ratio * videoDuration;
      v.currentTime = nextTime;
      savedVideoTimeRef.current = nextTime;
      setVideoTime(nextTime);
    };
    const onMove = (e) => seekAt(e.clientX);
    const onUp = () => setDraggingScrub(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingScrub, videoDuration]);

  // YouTube-style 64x36 ambient canvas loop ONLY when no music is playing
  useEffect(() => {
    if (isMusicPlaying || subTab !== 'convert' || convInfo?.kind !== 'video') return undefined;
    drawAmbientVideoFrame(videoRef.current, ambientCanvasRef.current);
    if (!videoPlaying) return undefined;
    let rafId = 0;
    const tick = () => {
      drawAmbientVideoFrame(videoRef.current, ambientCanvasRef.current);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isMusicPlaying, subTab, convInfo?.kind, videoPlaying]);

  useEffect(() => {
    if (!draggingText) return undefined;
    const onMove = (e) => {
      const rect = previewCanvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0.1, Math.min(0.9, (e.clientY - rect.top) / rect.height));
      shelfActions.setConvOverlayXY(nx, ny);
    };
    const onUp = () => setDraggingText(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingText]);

  useEffect(() => {
    saveNotesState(notesState);
  }, [notesState]);

  // Ctrl+V paste support directly on Shelf
  useEffect(() => {
    if (subTab !== 'clips') return undefined;
    const onPasteKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'v') return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      window.island?.shelf?.pasteClipboard?.();
    };
    window.addEventListener('keydown', onPasteKey);
    return () => window.removeEventListener('keydown', onPasteKey);
  }, [subTab]);

  useEffect(() => {
    if (initialFile?.id && initialFile.id !== lastAppliedDropIdRef.current) {
      lastAppliedDropIdRef.current = initialFile.id;
      shelfActions.applyDroppedFile(initialFile);
    }
  }, [initialFile]);

  useEffect(() => {
    if (!isDraggingOver) return undefined;
    const clearDrag = () => setIsDraggingOver(false);
    const timer = setInterval(() => {
      if (Date.now() - lastDragOverTsRef.current > 160) {
        setIsDraggingOver(false);
      }
    }, 65);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    return () => {
      clearInterval(timer);
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
    };
  }, [isDraggingOver]);

  const filteredItems = items.filter((item) => {
    if (category === 'all') return true;
    if (category === 'links') return item.category === 'links' || item.category === 'text';
    if (category === 'images') return item.category === 'images';
    if (category === 'videos') return item.category === 'videos';
    if (category === 'audio') return item.category === 'audio';
    if (category === 'files') return item.category === 'files';
    return true;
  });

  const handleDropFiles = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const droppedPaths = extractFilePathsFromDrop(e);
    const droppedText = e.dataTransfer?.getData('text/plain') || '';
    await shelfActions.dropFiles(droppedPaths, droppedText);
  };

  const handleCopyItem = async (id) => {
    const ok = await window.island?.shelf?.copy?.(id);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1200);
    }
  };

  const handlePasteUrl = async () => {
    try {
      let txt = '';
      if (window.island?.shelf?.readClipboardText) {
        txt = await window.island.shelf.readClipboardText();
      }
      if (!txt && navigator.clipboard?.readText) {
        txt = await navigator.clipboard.readText();
      }
      const clean = String(txt || '').trim();
      if (!clean) return;
      if (/^https?:\/\//i.test(clean)) {
        shelfActions.inspectDownloadUrl(clean);
      } else {
        shelfActions.setDlUrl(clean);
      }
    } catch {}
  };

  const fileShelfItems = items.filter((i) => i.filePath);
  const videoTargets = convInfo.kind === 'video' ? convInfo.targets.filter((t) => VIDEO_ONLY_TARGETS.has(t)) : [];
  const audioExtractTargets = convInfo.kind === 'video' ? convInfo.targets.filter((t) => !VIDEO_ONLY_TARGETS.has(t)) : [];
  const selectedDlFmt = (dlMeta?.formats || []).find((f) => f.id === dlFormatId) || dlMeta?.formats?.[0];

  return (
    <div
      className={`utility-pane utility-pane--shelf${isDraggingOver ? ' is-drag-over' : ''}`}
      onDragEnter={(e) => {
        e.preventDefault();
        lastDragOverTsRef.current = Date.now();
        setIsDraggingOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        lastDragOverTsRef.current = Date.now();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        if (!isDraggingOver) setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget)) {
          setIsDraggingOver(false);
        }
      }}
      onDrop={handleDropFiles}
    >
      {isDraggingOver && (
        <div className="shelf-drag-overlay" aria-hidden="true">
          <div className="shelf-drag-overlay__badge">
            <Icon.Download width={16} height={16} />
            <span>Drop to Stash, Convert, or Share</span>
          </div>
        </div>
      )}

      {/* Fixed Single-Line Header Bar: Back + 4 Gliding Tabs + Pin + Reactive Island Eyes */}
      <div className="shelf-unified-bar">
        {onBack && (
          <button
            type="button"
            className="utilities-back-btn utility-surface__back"
            onClick={onBack}
            title="Back to Utilities"
            aria-label="Back to Utilities"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        )}

        <div className="shelf-segmented shelf-segmented--inline">
          {SUB_TABS.map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`shelf-segmented__btn${active ? ' is-active' : ''}`}
                onClick={() => shelfActions.setSubTab(t.id)}
              >
                {active && (
                  <motion.span
                    layoutId="shelf-subtab-glide"
                    className="shelf-segmented__pill"
                    transition={GLIDE_SPRING}
                  />
                )}
                <span className="shelf-segmented__label">{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="shelf-unified-bar__right">
          <button
            type="button"
            className={`utilities-pin-btn${pinned ? ' is-active' : ''}`}
            onClick={() => shelfActions.togglePinned()}
            title={pinned ? 'Pinned open — click to allow auto-close' : 'Pin open — keep Island open when clicking outside'}
            aria-label="Pin Clipboard open"
          >
            <Icon.Pin width={12} height={12} filled={pinned} />
          </button>
          {onBack && (
            <button
              type="button"
              className="utilities-eyes-btn"
              onClick={onBack}
              title="Back to Utilities"
              aria-label="Back to Utilities"
            >
              <CompanionEyes size="sm" mood={companionMood} animationsEnabled={companionAnimations} />
            </button>
          )}
        </div>
      </div>

      {/* 1. CLIPBOARD & FILE SHELF (4-Column Square Cards) */}
      {subTab === 'clips' && (
        <div className="shelf-section">
          <div className="shelf-toolbar">
            <div className="shelf-pills">
              {CATEGORIES.map((c) => {
                const active = category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`shelf-pill${active ? ' is-active' : ''}`}
                    onClick={() => setCategory(c.id)}
                  >
                    {active && (
                      <motion.span
                        layoutId="shelf-cat-glide"
                        className="shelf-pill__glide"
                        transition={GLIDE_SPRING}
                      />
                    )}
                    <span className="shelf-pill__label">{c.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="shelf-toolbar__actions">
              <button
                type="button"
                className="shelf-action-chip"
                onClick={() => window.island?.shelf?.pasteClipboard?.()}
                title="Paste from clipboard (Ctrl+V)"
              >
                Paste
              </button>
              <button
                type="button"
                className="shelf-action-chip"
                onClick={() => shelfActions.pickFile()}
                title="Add file to Shelf"
              >
                + File
              </button>
              {items.length > 0 && (
                <button
                  type="button"
                  className="shelf-action-chip shelf-action-chip--danger"
                  onClick={() => window.island?.shelf?.clear?.('all')}
                  title="Clear all items"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="shelf-empty shelf-empty--compact" onClick={() => shelfActions.pickFile()}>
              <Icon.Clipboard width={18} height={18} />
              <span>Copy text, links, screenshots — or drop any file here</span>
            </div>
          ) : (
            <div className="shelf-grid">
              {filteredItems.map((item) => {
                const canConvert = item.filePath && CONVERTIBLE_CATS.has(item.category);
                const fmtBadge = getFormatLabel(item);
                const docTint = DOC_BADGE_COLORS[fmtBadge] || '#52525b';
                const subText = item.category === 'links'
                  ? 'Web URL'
                  : item.category === 'text'
                    ? 'Snippet'
                    : (item.sizeLabel || 'File');

                return (
                  <div key={item.id} className="shelf-tile">
                    <div className="shelf-tile__visual">
                      {item.previewUrl ? (
                        <img src={item.previewUrl} alt="" className="shelf-tile__img" />
                      ) : item.kind === 'text' || item.kind === 'link' ? (
                        <div className="shelf-tile__text-preview">
                          <span className="shelf-tile__text-glyph">
                            {item.kind === 'link' ? <Icon.Link width={14} height={14} /> : <Icon.Clipboard width={14} height={14} />}
                          </span>
                          <span className="shelf-tile__text-snippet">{item.text || item.title}</span>
                        </div>
                      ) : (
                        <div className="shelf-doc-sheet">
                          <span className="shelf-doc-sheet__pill" style={{ background: docTint }}>
                            {fmtBadge.slice(0, 4)}
                          </span>
                        </div>
                      )}

                      {item.previewUrl && <span className="shelf-fmt-badge shelf-tile__fmt">{fmtBadge}</span>}

                      <button
                        type="button"
                        className="shelf-tile__del"
                        onClick={(e) => {
                          e.stopPropagation();
                          window.island?.shelf?.remove?.(item.id);
                        }}
                        title="Remove"
                        aria-label="Remove item"
                      >
                        ×
                      </button>

                      <div className="shelf-tile__dock" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="shelf-dock-btn"
                          onClick={() => handleCopyItem(item.id)}
                          title={copiedId === item.id ? 'Copied!' : 'Copy to clipboard'}
                        >
                          {copiedId === item.id ? '✓' : <Icon.Copy width={13} height={13} />}
                        </button>

                        {item.kind === 'link' && (
                          <button
                            type="button"
                            className="shelf-dock-btn"
                            onClick={() => {
                              shelfActions.setSubTab('download');
                              shelfActions.inspectDownloadUrl(item.text || item.title);
                            }}
                            title="Download Video / Audio from link"
                          >
                            <Icon.Download width={13} height={13} />
                          </button>
                        )}

                        {canConvert && (
                          <button
                            type="button"
                            className="shelf-dock-btn"
                            onClick={() => {
                              shelfActions.selectConvFile(item);
                              shelfActions.setSubTab('convert');
                            }}
                            title="Convert Offline / Edit"
                          >
                            <Icon.Convert width={13} height={13} />
                          </button>
                        )}

                        {item.filePath && (
                          <button
                            type="button"
                            className="shelf-dock-btn"
                            onClick={() => {
                              shelfActions.selectShareFile(item);
                              shelfActions.setSubTab('share');
                            }}
                            title="Share via QR or P2P"
                          >
                            <Icon.Share width={13} height={13} />
                          </button>
                        )}

                        {(item.kind === 'link' || item.filePath) && (
                          <button
                            type="button"
                            className="shelf-dock-btn"
                            onClick={() => window.island?.shelf?.open?.(item.id)}
                            title="Open"
                          >
                            <Icon.Folder width={13} height={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="shelf-tile__caption">
                      <span className="shelf-tile__title" title={item.title}>{item.title}</span>
                      <span className="shelf-tile__sub">{fmtBadge} · {subText}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 1B. QUICK NOTES & SNIPPETS SCRATCHPAD */}
      {subTab === 'notes' && (
        <div className="shelf-scroll-body">
          <div className="shelf-notes-pad">
            <textarea
              className="shelf-notes-textarea"
              placeholder="Quick notes, commands, IPs, links… (auto-saved, Ctrl+Enter to pin snippet)"
              value={notesState.scratchpad}
              onChange={(e) => setNotesState((prev) => ({ ...prev, scratchpad: e.target.value }))}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  const snip = createSnippet(notesState.scratchpad);
                  if (snip) {
                    setNotesState((prev) => ({ scratchpad: '', snippets: [snip, ...prev.snippets] }));
                  }
                }
              }}
              rows={3}
            />
            <div className="shelf-notes-bar">
              <span className="shelf-selected-row__sub">Auto-saved locally</span>
              <div className="shelf-toolbar__actions">
                {notesState.scratchpad.trim() && (
                  <>
                    <button
                      type="button"
                      className="shelf-action-chip"
                      onClick={() => {
                        navigator.clipboard?.writeText(notesState.scratchpad);
                        setCopiedId('scratchpad');
                        setTimeout(() => setCopiedId((p) => (p === 'scratchpad' ? null : p)), 1200);
                      }}
                    >
                      {copiedId === 'scratchpad' ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      className="shelf-capsule-submit"
                      onClick={() => {
                        const snip = createSnippet(notesState.scratchpad);
                        if (snip) {
                          setNotesState((prev) => ({ scratchpad: '', snippets: [snip, ...prev.snippets] }));
                        }
                      }}
                    >
                      Pin Snippet
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {notesState.snippets.length > 0 && (
            <div className="shelf-snippets-list">
              {notesState.snippets.map((snip) => (
                <div key={snip.id} className="shelf-snippet-row">
                  <span className="shelf-snippet-row__text" title={snip.text}>{snip.text}</span>
                  <div className="shelf-item__btns">
                    <button
                      type="button"
                      className="shelf-mini-btn"
                      onClick={() => {
                        navigator.clipboard?.writeText(snip.text);
                        setCopiedId(snip.id);
                        setTimeout(() => setCopiedId((p) => (p === snip.id ? null : p)), 1200);
                      }}
                    >
                      {copiedId === snip.id ? '✓' : 'Copy'}
                    </button>
                    {snip.isLink && (
                      <button
                        type="button"
                        className="shelf-mini-btn"
                        onClick={() => {
                          shelfActions.setSubTab('download');
                          shelfActions.inspectDownloadUrl(snip.text);
                        }}
                      >
                        Fetch
                      </button>
                    )}
                    <button
                      type="button"
                      className="shelf-mini-del"
                      onClick={() => setNotesState((prev) => ({
                        ...prev,
                        snippets: prev.snippets.filter((s) => s.id !== snip.id),
                      }))}
                      title="Delete snippet"
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. 100% OFFLINE CONVERTER & 2-COLUMN IMAGE QUICK-EDIT STUDIO */}
      {subTab === 'convert' && (
        <div className={`shelf-scroll-body${convFile && (convInfo.kind === 'image' || convInfo.kind === 'video') ? ' shelf-scroll-body--locked' : ''}`}>
          {!convFile ? (
            <div className="shelf-drop-card shelf-drop-card--compact" onClick={() => shelfActions.pickFile()}>
              <Icon.Convert width={20} height={20} />
              <span className="shelf-drop-card__title">Drop Image, Audio, or Video</span>
              <span className="shelf-drop-card__sub">100% offline · Convert, rotate &amp; caption images, or extract audio</span>
              {fileShelfItems.length > 0 && (
                <div className="shelf-quick-picks" onClick={(e) => e.stopPropagation()}>
                  {fileShelfItems.slice(0, 3).map((f) => (
                    <button key={f.id} type="button" className="shelf-pill" onClick={() => shelfActions.selectConvFile(f)}>
                      {f.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : convCropOpen && (convInfo.kind === 'image' || convInfo.kind === 'video') ? (
            <CropZoomStage
              kind={convInfo.kind}
              src={convInfo.kind === 'video' ? toLocalMediaUrl(convFile.filePath, mediaBaseUrl) : (convFile.previewUrl || toLocalMediaUrl(convFile.filePath, mediaBaseUrl))}
              rotateDeg={convRotate}
              crop={convCrop}
              onCropChange={(c) => shelfActions.setConvCrop(c)}
              onNaturalSize={(sz) => shelfActions.setConvNaturalSize(sz)}
              onDone={() => shelfActions.setConvCropOpen(false)}
            />
          ) : (convInfo.kind === 'image' || convInfo.kind === 'video') ? (
            <div className="shelf-ql-stage">
              {convInfo.kind === 'video' && !isMusicPlaying && (
                <canvas
                  ref={ambientCanvasRef}
                  className="shelf-ql-ambient"
                  width={64}
                  height={36}
                  aria-hidden="true"
                />
              )}
              <div className="shelf-ql-main">
                {/* Left: Borderless Media Preview + Floating Glass Scrub Pill */}
                <div
                  ref={previewCanvasRef}
                  className={`shelf-ql-media${convRemoveBg ? ' is-checkerboard' : ''}${convInfo.kind === 'video' ? ' is-video' : ''}`}
                  onPointerMove={() => { if (convInfo.kind === 'video') bumpVideoHud(); }}
                  onPointerEnter={() => { if (convInfo.kind === 'video') bumpVideoHud(); }}
                >
                  {(() => {
                    const hasActiveCrop = Boolean(
                      convCrop && (convCrop.x > 0.002 || convCrop.y > 0.002 || convCrop.w < 0.996 || convCrop.h < 0.996)
                    );
                    const cropAspect =
                      hasActiveCrop && convNaturalSize?.width > 0 && convNaturalSize?.height > 0
                        ? (convCrop.w * convNaturalSize.width) / (convCrop.h * convNaturalSize.height)
                        : null;
                    const cropFrameStyle = cropAspect
                      ? {
                          aspectRatio: String(cropAspect),
                          width: cropAspect >= 1.25 ? '100%' : 'auto',
                          height: cropAspect >= 1.25 ? 'auto' : '100%',
                        }
                      : undefined;
                    const cropInnerStyle = cropAspect
                      ? {
                          position: 'absolute',
                          left: `${-(convCrop.x / convCrop.w) * 100}%`,
                          top: `${-(convCrop.y / convCrop.h) * 100}%`,
                          width: `${(1 / convCrop.w) * 100}%`,
                          height: `${(1 / convCrop.h) * 100}%`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          objectFit: 'fill',
                        }
                      : undefined;

                    if (convInfo.kind === 'video') {
                      return (
                        <>
                          <div className={cropAspect ? 'shelf-ql-crop-frame' : 'shelf-ql-full-frame'} style={cropFrameStyle}>
                            <video
                              ref={videoRef}
                              src={toLocalMediaUrl(convFile.filePath, mediaBaseUrl)}
                              crossOrigin="anonymous"
                              draggable={false}
                              className="shelf-ql-video"
                              style={cropInnerStyle}
                              muted={videoMuted}
                              loop
                              playsInline
                              preload="auto"
                              onClick={() => {
                                bumpVideoHud();
                                const v = videoRef.current;
                                if (!v) return;
                                if (v.paused) { v.play().catch(() => {}); } else { v.pause(); }
                              }}
                              onPlay={() => setVideoPlaying(true)}
                              onPause={() => setVideoPlaying(false)}
                              onTimeUpdate={(e) => {
                                const t = e.currentTarget.currentTime || 0;
                                savedVideoTimeRef.current = t;
                                setVideoTime(t);
                              }}
                              onLoadedData={(e) => {
                                if (!isMusicPlaying) drawAmbientVideoFrame(e.currentTarget, ambientCanvasRef.current);
                              }}
                              onSeeked={(e) => {
                                if (!isMusicPlaying) drawAmbientVideoFrame(e.currentTarget, ambientCanvasRef.current);
                              }}
                              onLoadedMetadata={(e) => {
                                const dur = e.currentTarget.duration || 0;
                                setVideoDuration(dur);
                                if (savedVideoTimeRef.current > 0 && savedVideoTimeRef.current < dur) {
                                  e.currentTarget.currentTime = savedVideoTimeRef.current;
                                  setVideoTime(savedVideoTimeRef.current);
                                }
                                shelfActions.setConvNaturalSize({
                                  width: e.currentTarget.videoWidth || 0,
                                  height: e.currentTarget.videoHeight || 0,
                                });
                              }}
                            />
                          </div>
                          <div className={`shelf-ql-pill${videoPlaying && !showVideoHud && !draggingScrub ? ' is-hidden' : ''}`}>
                            <button
                              type="button"
                              className="shelf-ql-pill__btn"
                              onClick={() => {
                                const v = videoRef.current;
                                if (!v) return;
                                if (v.paused) { v.play().catch(() => {}); } else { v.pause(); }
                              }}
                              aria-label={videoPlaying ? 'Pause' : 'Play'}
                            >
                              {videoPlaying ? <Icon.Pause width={12} height={12} /> : <Icon.Play width={12} height={12} />}
                            </button>
                            <div
                              ref={scrubTrackRef}
                              className="shelf-ql-scrub-track"
                              role="slider"
                              aria-label="Seek video"
                              aria-valuemin={0}
                              aria-valuemax={videoDuration || 1}
                              aria-valuenow={videoTime}
                              onPointerDown={(e) => {
                                e.preventDefault();
                                const rect = scrubTrackRef.current?.getBoundingClientRect();
                                const v = videoRef.current;
                                if (rect && rect.width > 0 && v && videoDuration) {
                                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                                  const nextTime = ratio * videoDuration;
                                  v.currentTime = nextTime;
                                  savedVideoTimeRef.current = nextTime;
                                  setVideoTime(nextTime);
                                }
                                setDraggingScrub(true);
                              }}
                            >
                              <div
                                className="shelf-ql-scrub-track__fill"
                                style={{ width: `${videoDuration > 0 ? Math.min(100, (videoTime / videoDuration) * 100) : 0}%` }}
                              />
                            </div>
                            <span className="shelf-ql-pill__time">
                              {formatPlayerClock(videoDuration || videoTime)}
                            </span>
                            <button
                              type="button"
                              className="shelf-ql-pill__btn"
                              onClick={() => setVideoMuted((m) => !m)}
                              title={videoMuted ? 'Unmute' : 'Mute'}
                              aria-label={videoMuted ? 'Unmute' : 'Mute'}
                            >
                              {videoMuted ? <Icon.VolumeX width={12} height={12} /> : <Icon.Volume2 width={12} height={12} />}
                            </button>
                          </div>
                        </>
                      );
                    }

                    const activeImgSrc = convRemoveBg && convBgPreviewUrl ? convBgPreviewUrl : convFile.previewUrl;
                    if (activeImgSrc) {
                      return (
                        <div className={cropAspect ? 'shelf-ql-crop-frame' : 'shelf-ql-full-frame'} style={cropFrameStyle}>
                          <img
                            src={activeImgSrc}
                            alt=""
                            draggable={false}
                            className="shelf-ql-img"
                            style={{
                              ...(cropInnerStyle || {}),
                              transform: cropAspect ? undefined : `rotate(${convRotate}deg)`,
                            }}
                            onLoad={(e) => {
                              if (!convNaturalSize?.width && e.currentTarget.naturalWidth) {
                                shelfActions.setConvNaturalSize({
                                  width: e.currentTarget.naturalWidth,
                                  height: e.currentTarget.naturalHeight,
                                });
                              }
                            }}
                          />
                        </div>
                      );
                    }
                    return <Icon.Folder width={24} height={24} />;
                  })()}

                  {convInfo.kind === 'image' && convBgBusy && (
                    <div className="shelf-ql-ai-sweep" aria-busy="true" aria-label="Removing background" />
                  )}

                  {convInfo.kind === 'image' && convOverlayText.trim() && (
                    <span
                      className={`shelf-studio-overlay shelf-studio-overlay--draggable is-${convOverlayStyle}`}
                      style={{
                        left: `${convOverlayX * 100}%`,
                        top: `${convOverlayY * 100}%`,
                      }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDraggingText(true);
                      }}
                      title="Drag text anywhere on image"
                    >
                      {convOverlayText}
                    </span>
                  )}
                </div>

                {/* Right: Unboxed Clean Controls Separated by Hairlines */}
                <div className="shelf-ql-controls">
                  <div className="shelf-ql-group">
                    <span className="shelf-ql-label">Format</span>
                    <FormatTargetPills
                      targets={convInfo.kind === 'video' ? videoTargets : convInfo.targets}
                      activeTarget={targetFmt}
                      layoutKey="shelf-fmt-glide"
                      onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                    />
                  </div>

                  <div className="shelf-ql-divider" />

                  {convInfo.kind === 'video' ? (
                    <div className="shelf-ql-group">
                      <span className="shelf-ql-label">Audio</span>
                      <FormatTargetPills
                        targets={audioExtractTargets}
                        activeTarget={targetFmt}
                        layoutKey="shelf-fmt-glide"
                        onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                      />
                    </div>
                  ) : (
                    <div className="shelf-ql-group">
                      <span className="shelf-ql-label">Text</span>
                      <div className="shelf-ql-textbar">
                        <input
                          type="text"
                          className="shelf-capsule-input"
                          placeholder="Add text & drag…"
                          value={convOverlayText}
                          onChange={(e) => shelfActions.setConvOverlayText(e.target.value)}
                        />
                        {convOverlayText.trim() && (
                          <button
                            type="button"
                            className="shelf-mini-btn"
                            onClick={() => shelfActions.setConvOverlayStyle(convOverlayStyle === 'pill' ? 'clean' : 'pill')}
                          >
                            {convOverlayStyle === 'pill' ? 'Pill' : 'Text'}
                          </button>
                        )}
                        {convOverlayText && (
                          <button
                            type="button"
                            className="shelf-mini-del"
                            onClick={() => shelfActions.setConvOverlayText('')}
                            title="Clear text"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="shelf-ql-divider" />

                  <div className="shelf-ql-group">
                    <span className="shelf-ql-label">Quality</span>
                    <div className="shelf-pills shelf-pills--segmented">
                      {[
                        { label: 'Low', val: 60 },
                        { label: 'Med', val: 80 },
                        { label: 'High', val: 92 },
                      ].map((q) => (
                        <button
                          key={q.val}
                          type="button"
                          className={`shelf-pill${convQuality === q.val ? ' is-active' : ''}`}
                          onClick={() => shelfActions.setConvQuality(q.val)}
                        >
                          {convQuality === q.val && (
                            <motion.span layoutId="shelf-qual-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                          )}
                          <span className="shelf-pill__label">{q.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Bar: Crop/Change on Left, Save/Save Copy (or Status) on Right */}
              <div className="shelf-ql-footer">
                <div className="shelf-ql-footer__left">
                  <button
                    type="button"
                    className={`shelf-ql-ghost-btn${convCrop ? ' is-active' : ''}`}
                    onClick={() => shelfActions.setConvCropOpen(true)}
                    title="8-Handle Crop & Zoom"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                      <path d="M18 22V8a2 2 0 0 0-2-2H2" />
                    </svg>
                    <span>Crop</span>
                  </button>
                  <button
                    type="button"
                    className="shelf-ql-ghost-btn"
                    onClick={() => shelfActions.pickFile()}
                    title="Choose another file"
                  >
                    <Icon.Folder width={13} height={13} />
                    <span>Change</span>
                  </button>
                  {convInfo.kind === 'image' && (
                    <>
                      <button
                        type="button"
                        className="shelf-ql-ghost-btn"
                        onClick={() => shelfActions.rotateConvImage()}
                        title="Rotate 90° clockwise"
                      >
                        <span>↻ {convRotate}°</span>
                      </button>
                      <button
                        type="button"
                        className={`shelf-ql-ghost-btn${convRemoveBg ? ' is-active' : ''}`}
                        disabled={convBgBusy}
                        onClick={() => shelfActions.toggleConvRemoveBg()}
                        title="Offline AI Background Removal"
                      >
                        <span>BG Off</span>
                      </button>
                    </>
                  )}
                </div>

                <div className="shelf-ql-footer__right">
                  {convRunning ? (
                    <div className="shelf-ql-prog">
                      <div className="shelf-progress-bar">
                        <div className="shelf-progress-bar__fill" style={{ width: `${convProgress}%` }} />
                      </div>
                      <span>{convProgress}%</span>
                    </div>
                  ) : convError ? (
                    <span className="shelf-studio-footer__err">{convError}</span>
                  ) : convResult?.ok ? (
                    <div className="shelf-done-row shelf-done-row--inline">
                      <span className="shelf-done-row__badge">✓</span>
                      <span className="shelf-done-row__text">Saved</span>
                      <button
                        type="button"
                        className="shelf-action-chip"
                        onClick={() => window.island?.shelf?.open?.(items[0]?.id)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="shelf-action-chip"
                        onClick={() => {
                          shelfActions.selectShareFile({
                            filePath: convResult.outputPath,
                            title: convResult.outputPath.split(/[\\/]/).pop(),
                          });
                          shelfActions.setSubTab('share');
                        }}
                      >
                        Share
                      </button>
                    </div>
                  ) : (
                    <>
                      {convHasRevert && (
                        <button
                          type="button"
                          className="shelf-ql-sec-btn"
                          onClick={() => shelfActions.revertConvFile()}
                          title="Restore untouched original file"
                        >
                          Revert
                        </button>
                      )}
                      {convFile.ext?.replace('.', '').toLowerCase() === targetFmt && (
                        <button
                          type="button"
                          className="shelf-ql-sec-btn"
                          disabled={convRunning || !targetFmt}
                          onClick={() => shelfActions.runConvert('overwrite')}
                          title="Update file in place (backed up for Revert)"
                        >
                          Save
                        </button>
                      )}
                      <button
                        type="button"
                        className="shelf-ql-pri-btn"
                        disabled={convRunning || !targetFmt}
                        onClick={() => shelfActions.runConvert('copy')}
                      >
                        {convInfo.kind === 'video' && !VIDEO_ONLY_TARGETS.has(targetFmt)
                          ? `Extract .${targetFmt.toUpperCase()}`
                          : 'Save Copy'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="shelf-convert-card">
              <div className="shelf-selected-row">
                <div className="shelf-selected-row__info">
                  <span className="shelf-selected-row__name">{convFile.title}</span>
                  <span className="shelf-item__sub-row">
                    <span className="shelf-fmt-badge">{getFormatLabel(convFile)}</span>
                    <span className="shelf-selected-row__sub">
                      {convInfo.kind === 'unsupported' ? 'Unsupported format' : `${convInfo.kind.toUpperCase()} · ${convFile.sizeLabel || ''}`}
                    </span>
                  </span>
                </div>
                <button type="button" className="shelf-action-chip" onClick={() => shelfActions.pickFile()}>
                  Change
                </button>
              </div>

              {convInfo.targets.length > 0 && (
                <>
                  {convInfo.kind === 'video' ? (
                    <>
                      <div className="shelf-field">
                        <span className="shelf-field__label">Convert Video</span>
                        <FormatTargetPills
                          targets={videoTargets}
                          activeTarget={targetFmt}
                          layoutKey="shelf-fmt-glide"
                          onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                        />
                      </div>
                      <div className="shelf-field">
                        <span className="shelf-field__label">Extract Audio Track Only</span>
                        <FormatTargetPills
                          targets={audioExtractTargets}
                          activeTarget={targetFmt}
                          layoutKey="shelf-fmt-glide"
                          onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                        />
                      </div>
                    </>
                  ) : (
                    <div className="shelf-field">
                      <span className="shelf-field__label">Convert {getFormatLabel(convFile)} to</span>
                      <FormatTargetPills
                        targets={convInfo.targets}
                        activeTarget={targetFmt}
                        layoutKey="shelf-fmt-glide"
                        onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                      />
                    </div>
                  )}

                  <div className="shelf-field">
                    <span className="shelf-field__label">Quality</span>
                    <div className="shelf-pills">
                      {[
                        { label: 'High', val: 92 },
                        { label: 'Balanced', val: 80 },
                        { label: 'Compact', val: 60 },
                      ].map((q) => (
                        <button
                          key={q.val}
                          type="button"
                          className={`shelf-pill${convQuality === q.val ? ' is-active' : ''}`}
                          onClick={() => shelfActions.setConvQuality(q.val)}
                        >
                          {convQuality === q.val && (
                            <motion.span layoutId="shelf-qual-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                          )}
                          <span className="shelf-pill__label">{q.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {convRunning && (
                    <div className="shelf-progress-bar">
                      <div className="shelf-progress-bar__fill" style={{ width: `${convProgress}%` }} />
                    </div>
                  )}

                  {convError && (
                  <div className="shelf-quiet-note">
                    <span>{convError}</span>
                  </div>
                )}

                  {convResult?.ok ? (
                    <div className="shelf-done-row">
                      <span className="shelf-done-row__badge">✓</span>
                      <span className="shelf-done-row__text">Converted (.{convResult.targetFormat}) saved!</span>
                      <button
                        type="button"
                        className="shelf-action-chip"
                        onClick={() => window.island?.shelf?.open?.(items[0]?.id)}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        className="shelf-action-chip"
                        onClick={() => {
                          shelfActions.selectShareFile({
                            filePath: convResult.outputPath,
                            title: convResult.outputPath.split(/[\\/]/).pop(),
                          });
                          shelfActions.setSubTab('share');
                        }}
                      >
                        Share
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="shelf-primary-btn"
                      disabled={convRunning || !targetFmt}
                      onClick={() => shelfActions.runConvert()}
                    >
                      {convRunning
                        ? `Converting ${convProgress}%…`
                        : convInfo.kind === 'video' && !VIDEO_ONLY_TARGETS.has(targetFmt)
                          ? `Extract Audio → .${targetFmt.toUpperCase()}`
                          : `Convert ${getFormatLabel(convFile)} → .${targetFmt.toUpperCase()}`}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. DUAL-MODE SHARE (SAME WI-FI QR + PERSISTENT INTERNET P2P) */}
      {subTab === 'share' && (
        <div className="shelf-scroll-body">
          <div className="shelf-toolbar">
            <div className="shelf-pills">
              <button
                type="button"
                className={`shelf-pill${shareMode === 'lan' ? ' is-active' : ''}`}
                onClick={() => shelfActions.setShareMode('lan')}
              >
                {shareMode === 'lan' && (
                  <motion.span layoutId="shelf-share-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                )}
                <span className="shelf-pill__label">Same Wi-Fi (QR)</span>
              </button>
              <button
                type="button"
                className={`shelf-pill${shareMode === 'p2p' ? ' is-active' : ''}`}
                onClick={() => shelfActions.setShareMode('p2p')}
              >
                {shareMode === 'p2p' && (
                  <motion.span layoutId="shelf-share-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                )}
                <span className="shelf-pill__label">Internet (P2P)</span>
              </button>
            </div>
            {shareMode === 'p2p' && (
              <div className="shelf-pills">
                <button
                  type="button"
                  className={`shelf-pill${p2pDirection === 'send' ? ' is-active' : ''}`}
                  onClick={() => shelfActions.setP2pDirection('send')}
                >
                  {p2pDirection === 'send' && (
                    <motion.span layoutId="shelf-p2pdir-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                  )}
                  <span className="shelf-pill__label">Send</span>
                </button>
                <button
                  type="button"
                  className={`shelf-pill${p2pDirection === 'receive' ? ' is-active' : ''}`}
                  onClick={() => shelfActions.setP2pDirection('receive')}
                >
                  {p2pDirection === 'receive' && (
                    <motion.span layoutId="shelf-p2pdir-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                  )}
                  <span className="shelf-pill__label">Receive</span>
                </button>
              </div>
            )}
          </div>

          {shareMode === 'lan' ? (
            lanStatus?.active ? (
              <div className="shelf-qr-panel">
                <img src={lanStatus.qrDataUrl} alt="QR Code" className="shelf-qr-img" />
                <div className="shelf-qr-meta">
                  <span className="shelf-selected-row__name">{lanStatus.fileName}</span>
                  <span className="shelf-selected-row__sub">{lanStatus.sizeLabel} · {lanStatus.downloads} download(s)</span>
                  <span className="shelf-url-box">{lanStatus.url}</span>
                  <div className="shelf-qr-btns">
                    <button
                      type="button"
                      className="shelf-action-chip"
                      onClick={() => navigator.clipboard?.writeText(lanStatus.url)}
                    >
                      Copy Link
                    </button>
                    <button
                      type="button"
                      className="shelf-action-chip shelf-action-chip--danger"
                      onClick={() => shelfActions.stopLanShare()}
                    >
                      Stop
                    </button>
                  </div>
                </div>
              </div>
            ) : !shareFile ? (
              <div className="shelf-drop-card shelf-drop-card--compact" onClick={() => shelfActions.pickFile()}>
                <Icon.Share width={20} height={20} />
                <span className="shelf-drop-card__title">Drop File to Generate Wi-Fi QR</span>
                <span className="shelf-drop-card__sub">Direct local Wi-Fi stream · No size limit</span>
              </div>
            ) : (
              <div className="shelf-convert-card">
                <div className="shelf-selected-row">
                  {shareFile.previewUrl && (
                    <img src={shareFile.previewUrl} alt="" className="shelf-selected-thumb" />
                  )}
                  <div className="shelf-selected-row__info">
                    <span className="shelf-selected-row__name">{shareFile.title}</span>
                    <span className="shelf-selected-row__sub">{shareFile.sizeLabel || 'Ready to stream on local Wi-Fi'}</span>
                  </div>
                  <button type="button" className="shelf-action-chip" onClick={() => shelfActions.pickFile()}>
                    Change
                  </button>
                </div>
                <button
                  type="button"
                  className="shelf-primary-btn"
                  disabled={lanBusy}
                  onClick={() => shelfActions.startLanShare()}
                >
                  {lanBusy ? 'Starting Wi-Fi Server…' : 'Generate QR & Share Link'}
                </button>
              </div>
            )
          ) : p2pDirection === 'send' ? (
            <div className="shelf-convert-card">
              {!shareFile ? (
                <div className="shelf-drop-card shelf-drop-card--compact" onClick={() => shelfActions.pickFile()}>
                  <Icon.Share width={20} height={20} />
                  <span className="shelf-drop-card__title">Pick File for Internet P2P Send</span>
                  <span className="shelf-drop-card__sub">Continues in Live Activity if you close Island</span>
                </div>
              ) : (
                <>
                  <div className="shelf-selected-row">
                    {shareFile.previewUrl && (
                      <img src={shareFile.previewUrl} alt="" className="shelf-selected-thumb" />
                    )}
                    <div className="shelf-selected-row__info">
                      <span className="shelf-selected-row__name">{shareFile.title}</span>
                      <span className="shelf-selected-row__sub">{shareFile.sizeLabel || 'Encrypted P2P transfer'}</span>
                    </div>
                    {!p2pSession && (
                      <button type="button" className="shelf-action-chip" onClick={() => shelfActions.pickFile()}>
                        Change
                      </button>
                    )}
                  </div>

                  {p2pSession ? (
                    <div className="shelf-p2p-active">
                      <div className="shelf-code-box">
                        <span className="shelf-code-box__code">{p2pSession.roomCode}</span>
                        <button
                          type="button"
                          className="shelf-action-chip"
                          onClick={() => navigator.clipboard?.writeText(p2pSession.roomCode)}
                        >
                          Copy Code
                        </button>
                        <button
                          type="button"
                          className="shelf-action-chip shelf-action-chip--danger"
                          onClick={() => shelfActions.stopP2P()}
                        >
                          Stop
                        </button>
                      </div>
                      <span className="shelf-selected-row__sub">{p2pStatusText}</span>
                      {p2pProgress > 0 && (
                        <div className="shelf-progress-bar">
                          <div className="shelf-progress-bar__fill" style={{ width: `${p2pProgress}%` }} />
                        </div>
                      )}
                    </div>
                  ) : (
                    <button type="button" className="shelf-primary-btn" onClick={() => shelfActions.startP2PSend()}>
                      Create P2P Share Code
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="shelf-convert-card">
              <div className="shelf-capsule-bar">
                <span className="shelf-capsule-bar__icon">
                  <Icon.Share width={13} height={13} />
                </span>
                <input
                  type="text"
                  className="shelf-capsule-input"
                  placeholder="Enter friend's share code (e.g. ISLAND-7K4P)"
                  value={p2pRoomInput}
                  onChange={(e) => shelfActions.setP2pRoomInput(e.target.value)}
                  disabled={Boolean(p2pSession)}
                />
                {!p2pSession ? (
                  <button
                    type="button"
                    className="shelf-capsule-submit"
                    disabled={!p2pRoomInput.trim()}
                    onClick={() => shelfActions.startP2PReceive()}
                  >
                    Receive
                  </button>
                ) : (
                  <button
                    type="button"
                    className="shelf-action-chip shelf-action-chip--danger"
                    onClick={() => shelfActions.stopP2P()}
                  >
                    Cancel
                  </button>
                )}
              </div>
              {p2pStatusText && <span className="shelf-selected-row__sub">{p2pStatusText}</span>}
              {p2pProgress > 0 && (
                <div className="shelf-progress-bar">
                  <div className="shelf-progress-bar__fill" style={{ width: `${p2pProgress}%` }} />
                </div>
              )}
              {p2pCompleted?.ok && (
                <div className="shelf-done-row">
                  <span className="shelf-done-row__badge">✓</span>
                  <span className="shelf-done-row__text">Received &amp; added to Shelf!</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. UNIVERSAL LINK VIDEO & AUDIO DOWNLOADER (SPOTLIGHT CAPSULE + 2-COL SPLIT) */}
      {subTab === 'download' && (
        <div className="shelf-scroll-body">
          <div className="shelf-capsule-bar">
            <span className="shelf-capsule-bar__icon">
              <Icon.Link width={13} height={13} />
            </span>
            <input
              type="url"
              className="shelf-capsule-input"
              placeholder="Paste YouTube, Reels, X, Reddit, or MP4 link…"
              value={dlUrl}
              onChange={(e) => shelfActions.setDlUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && dlUrl.trim() && !dlFetching) {
                  shelfActions.inspectDownloadUrl();
                }
              }}
              disabled={dlFetching || dlRunning}
            />
            {!dlUrl.trim() && (
              <button
                type="button"
                className="shelf-capsule-paste"
                onClick={handlePasteUrl}
                title="Paste link from clipboard"
              >
                Paste
              </button>
            )}
            <button
              type="button"
              className="shelf-capsule-submit"
              disabled={!dlUrl.trim() || dlFetching || dlRunning}
              onClick={() => shelfActions.inspectDownloadUrl()}
            >
              {dlFetching ? 'Fetching…' : 'Fetch'}
            </button>
          </div>

          {!dlMeta && !dlFetching && !dlError && (
            <div className="shelf-dl-hint">
              Supports YouTube, Reels, X, Reddit &amp; direct MP4/M3U8 streams · Continues in Live Activity
            </div>
          )}

          {dlFetching && dlPhase === 'probe' && (
            <div className="shelf-dl-hint">Scanning page for video stream…</div>
          )}

          {dlFetching && dlPhase === 'setup' && (
            <div className="shelf-field">
              <span className="shelf-selected-row__sub">Preparing downloader ({dlProgress}%)…</span>
              <div className="shelf-progress-bar">
                <div className="shelf-progress-bar__fill" style={{ width: `${dlProgress}%` }} />
              </div>
            </div>
          )}

          {dlError && (
            <div className="shelf-quiet-note">
              <span>{dlError}</span>
            </div>
          )}

          {dlMeta && (
            <div className="shelf-dl-split">
              <div className="shelf-dl-preview-col">
                <div className="shelf-dl-thumb-box">
                  {dlMeta.thumbnail && (
                    <img src={dlMeta.thumbnail} alt="" className="shelf-dl-thumb-img" />
                  )}
                  {dlMeta.durationLabel && (
                    <span className="shelf-dl-duration">{dlMeta.durationLabel}</span>
                  )}
                </div>
                <span className="shelf-selected-row__name" title={dlMeta.title}>{dlMeta.title}</span>
                <div className="shelf-dl-meta-badges">
                  {dlMeta.aspectRatio && <span className="shelf-fmt-badge">{dlMeta.aspectRatio}</span>}
                  <span className="shelf-selected-row__sub">{dlMeta.uploader}</span>
                </div>
              </div>

              <div className="shelf-dl-controls-col">
                <div className="shelf-field">
                  <span className="shelf-field__label">
                    {selectedDlFmt?.resStr ? `${selectedDlFmt.resStr}` : 'Select quality'}
                    {selectedDlFmt?.sizeLabel ? ` · ~${selectedDlFmt.sizeLabel}` : ''}
                  </span>
                  <div className="shelf-pills">
                    {(dlMeta.formats || []).map((f) => {
                      const active = (selectedDlFmt?.id) === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={`shelf-pill${active ? ' is-active' : ''}`}
                          onClick={() => shelfActions.setDlFormatId(f.id)}
                          disabled={dlRunning}
                        >
                          {active && (
                            <motion.span layoutId="shelf-dl-fmt-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                          )}
                          <span className="shelf-pill__label">{f.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {dlRunning ? (
                  <div className="shelf-dl-progress-wrap">
                    <div className="shelf-progress-bar">
                      <div className="shelf-progress-bar__fill" style={{ width: `${dlProgress}%` }} />
                    </div>
                    <div className="shelf-dl-stats">
                      <span className="shelf-selected-row__sub">
                        {dlPhase === 'merging' ? 'Merging MP4 + Audio…' : `${dlProgress}%`}
                        {dlSpeed ? ` · ${dlSpeed}` : ''}
                        {dlEta ? ` · ${formatHumanEta(dlEta) || dlEta}` : ''}
                      </span>
                      <button
                        type="button"
                        className="shelf-action-chip shelf-action-chip--danger"
                        onClick={() => shelfActions.cancelDownload()}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : dlResult?.ok ? (
                  <div className="shelf-done-row">
                    <span className="shelf-done-row__badge">✓</span>
                    <span className="shelf-done-row__text">Saved to Shelf!</span>
                    <button
                      type="button"
                      className="shelf-action-chip"
                      onClick={() => window.island?.shelf?.open?.(items[0]?.id)}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className="shelf-action-chip"
                      onClick={() => {
                        shelfActions.selectShareFile({
                          filePath: dlResult.filePath,
                          title: dlResult.fileName,
                        });
                        shelfActions.setSubTab('share');
                      }}
                    >
                      Share
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="shelf-primary-btn"
                    onClick={() => shelfActions.startDownload()}
                  >
                    Download {selectedDlFmt?.shortLabel || selectedDlFmt?.label || 'MP4'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
