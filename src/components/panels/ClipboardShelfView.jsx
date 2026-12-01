import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../icons';
import CompanionEyes from '../CompanionEyes';
import { formatHumanEta, shelfActions, useShelfJobs } from '../../lib/shelf-jobs';

const SUB_TABS = [
  { id: 'clips', label: 'Shelf' },
  { id: 'convert', label: 'Convert' },
  { id: 'share', label: 'Share' },
  { id: 'download', label: 'Download' },
];

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'links', label: 'Links' },
  { id: 'images', label: 'Images' },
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
    convOverlayText,
    convOverlayPos,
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
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const lastDragOverTsRef = useRef(0);
  const lastAppliedDropIdRef = useRef(null);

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
    if (category === 'files') return item.category === 'videos' || item.category === 'audio' || item.category === 'files';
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

      {/* 2. 100% OFFLINE CONVERTER & 2-COLUMN IMAGE QUICK-EDIT STUDIO */}
      {subTab === 'convert' && (
        <div className="shelf-scroll-body">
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
          ) : convInfo.kind === 'image' ? (
            <div className="shelf-studio-split">
              {/* Left Column: Large Live Preview Canvas + Quick Edit Tools */}
              <div className="shelf-studio-preview-col">
                <div className="shelf-studio-canvas">
                  {convFile.previewUrl ? (
                    <img
                      src={convFile.previewUrl}
                      alt=""
                      className="shelf-studio-img"
                      style={{ transform: `rotate(${convRotate}deg)` }}
                    />
                  ) : (
                    <Icon.Folder width={24} height={24} />
                  )}
                  {convOverlayText.trim() && (
                    <span className={`shelf-studio-overlay is-${convOverlayPos} is-${convOverlayStyle}`}>
                      {convOverlayText}
                    </span>
                  )}
                </div>

                <div className="shelf-studio-tools">
                  <button
                    type="button"
                    className="shelf-mini-btn"
                    onClick={() => shelfActions.rotateConvImage()}
                    title="Rotate 90° clockwise"
                  >
                    ↻ {convRotate}°
                  </button>
                  <button
                    type="button"
                    className="shelf-mini-btn"
                    onClick={() => {
                      const next = convOverlayPos === 'bottom' ? 'center' : convOverlayPos === 'center' ? 'top' : 'bottom';
                      shelfActions.setConvOverlayPos(next);
                    }}
                    title="Text position (Top / Mid / Bottom)"
                  >
                    {convOverlayPos === 'top' ? 'Top' : convOverlayPos === 'center' ? 'Mid' : 'Bot'}
                  </button>
                  <button
                    type="button"
                    className="shelf-mini-btn"
                    onClick={() => shelfActions.setConvOverlayStyle(convOverlayStyle === 'pill' ? 'clean' : 'pill')}
                    title="Text style (Pill / Shadow)"
                  >
                    {convOverlayStyle === 'pill' ? 'Pill' : 'Text'}
                  </button>
                </div>
              </div>

              {/* Right Column: Text Overlay + Format + Quality + Width + Export */}
              <div className="shelf-studio-controls-col">
                <div className="shelf-selected-row">
                  <div className="shelf-selected-row__info">
                    <span className="shelf-selected-row__name">{convFile.title}</span>
                    <span className="shelf-selected-row__sub">
                      {getFormatLabel(convFile)} · {convFile.sizeLabel || ''}
                    </span>
                  </div>
                  <button type="button" className="shelf-action-chip" onClick={() => shelfActions.pickFile()}>
                    Change
                  </button>
                </div>

                <div className="shelf-capsule-bar shelf-capsule-bar--sm">
                  <input
                    type="text"
                    className="shelf-capsule-input"
                    placeholder="Add text on image…"
                    value={convOverlayText}
                    onChange={(e) => shelfActions.setConvOverlayText(e.target.value)}
                  />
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

                <div className="shelf-field">
                  <span className="shelf-field__label">Format</span>
                  <FormatTargetPills
                    targets={convInfo.targets}
                    activeTarget={targetFmt}
                    layoutKey="shelf-fmt-glide"
                    onSelect={(fmt) => shelfActions.setTargetFmt(fmt)}
                  />
                </div>

                <div className="shelf-studio-row-2">
                  <div className="shelf-field">
                    <span className="shelf-field__label">Quality</span>
                    <div className="shelf-pills">
                      {[
                        { label: 'Hi', val: 92 },
                        { label: 'Mid', val: 80 },
                        { label: 'Low', val: 60 },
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

                  {targetFmt !== 'ico' && (
                    <div className="shelf-field">
                      <span className="shelf-field__label">Width</span>
                      <div className="shelf-pills">
                        {[
                          { label: 'Orig', val: 0 },
                          { label: '1280', val: 1280 },
                          { label: '800', val: 800 },
                        ].map((w) => (
                          <button
                            key={w.val}
                            type="button"
                            className={`shelf-pill${convWidth === w.val ? ' is-active' : ''}`}
                            onClick={() => shelfActions.setConvWidth(w.val)}
                          >
                            {convWidth === w.val && (
                              <motion.span layoutId="shelf-width-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                            )}
                            <span className="shelf-pill__label">{w.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {convRunning && (
                  <div className="shelf-progress-bar">
                    <div className="shelf-progress-bar__fill" style={{ width: `${convProgress}%` }} />
                  </div>
                )}

                {convError && (
                  <div className="shelf-quiet-note">
                    <span className="shelf-quiet-note__dot" />
                    <span>{convError}</span>
                  </div>
                )}

                {convResult?.ok ? (
                  <div className="shelf-done-row">
                    <span className="shelf-done-row__badge">✓</span>
                    <span className="shelf-done-row__text">Saved (.{convResult.targetFormat})</span>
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
                      ? `Saving ${convProgress}%…`
                      : (convOverlayText.trim() || convRotate !== 0)
                        ? `Apply Edit & Save .${targetFmt.toUpperCase()}`
                        : `Convert → .${targetFmt.toUpperCase()}`}
                  </button>
                )}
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
                    <span className="shelf-quiet-note__dot" />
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
              <span className="shelf-quiet-note__dot" />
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
