import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Icon } from '../icons';
import { generateShareCode, startP2PSend, startP2PReceive } from '../../lib/p2p-share';

const SUB_TABS = [
  { id: 'clips', label: 'Clipboard & Shelf' },
  { id: 'convert', label: 'Convert' },
  { id: 'share', label: 'Share' },
];

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'text_links', label: 'Links & Text' },
  { id: 'images', label: 'Images' },
  { id: 'media_files', label: 'Videos & Files' },
];

const CONVERTIBLE_CATS = new Set(['images', 'audio', 'videos']);
const GLIDE_SPRING = { type: 'spring', stiffness: 460, damping: 34, mass: 0.75 };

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

export default function ClipboardShelfView({ initialSubTab = 'clips', initialFile = null }) {
  const [subTab, setSubTab] = useState(initialSubTab);
  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('all');
  const [copiedId, setCopiedId] = useState(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const lastDragOverTsRef = useRef(0);

  useEffect(() => {
    if (!isDraggingOver) return undefined;
    const clearDrag = () => setIsDraggingOver(false);
    const timer = setInterval(() => {
      if (Date.now() - lastDragOverTsRef.current > 200) {
        setIsDraggingOver(false);
      }
    }, 90);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    return () => {
      clearInterval(timer);
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
    };
  }, [isDraggingOver]);

  // Offline Converter state
  const [convFile, setConvFile] = useState(initialFile);
  const [convInfo, setConvInfo] = useState({ kind: 'unsupported', targets: [] });
  const [targetFmt, setTargetFmt] = useState('');
  const [convQuality, setConvQuality] = useState(88);
  const [convWidth, setConvWidth] = useState(0);
  const [convProgress, setConvProgress] = useState(0);
  const [convRunning, setConvRunning] = useState(false);
  const [convResult, setConvResult] = useState(null);
  const [convError, setConvError] = useState('');

  // Dual-Mode Share state
  const [shareMode, setShareMode] = useState('lan'); // 'lan' | 'p2p'
  const [shareFile, setShareFile] = useState(initialFile);
  const [lanStatus, setLanStatus] = useState(null);
  const [lanBusy, setLanBusy] = useState(false);

  const [p2pDirection, setP2pDirection] = useState('send'); // 'send' | 'receive'
  const [p2pRoomInput, setP2pRoomInput] = useState('');
  const [p2pSession, setP2pSession] = useState(null);
  const [p2pStatusText, setP2pStatusText] = useState('');
  const [p2pProgress, setP2pProgress] = useState(0);
  const [p2pCompleted, setP2pCompleted] = useState(null);
  const p2pRef = useRef(null);

  // Sync incoming dropped item from notch
  useEffect(() => {
    if (!initialFile) return;
    if (initialFile.filePath) {
      setConvFile(initialFile);
      setShareFile(initialFile);
    }
  }, [initialFile]);

  useEffect(() => {
    let unsubShelf = null;
    let unsubConv = null;
    let unsubLan = null;

    window.island?.shelf?.list?.().then((list) => {
      if (Array.isArray(list)) setItems(list);
    }).catch(() => {});

    window.island?.share?.getLanStatus?.().then((st) => {
      if (st) setLanStatus(st);
    }).catch(() => {});

    if (window.island?.on) {
      unsubShelf = window.island.on('shelf:changed', (list) => {
        if (Array.isArray(list)) setItems(list);
      });
      unsubConv = window.island.on('convert:progress', (data) => {
        if (Number.isFinite(data?.progress)) setConvProgress(data.progress);
      });
      unsubLan = window.island.on('share:lan-status', (st) => {
        setLanStatus(st || null);
      });
    }

    return () => {
      unsubShelf?.();
      unsubConv?.();
      unsubLan?.();
      p2pRef.current?.stop?.();
    };
  }, []);

  // Inspect file whenever convFile changes
  useEffect(() => {
    if (!convFile?.filePath) {
      setConvInfo({ kind: 'unsupported', targets: [] });
      setTargetFmt('');
      return;
    }
    setConvResult(null);
    setConvError('');
    setConvProgress(0);
    window.island?.converter?.inspect?.(convFile.filePath).then((info) => {
      const nextInfo = info || { kind: 'unsupported', targets: [] };
      setConvInfo(nextInfo);
      setTargetFmt(nextInfo.targets?.[0] || '');
    }).catch(() => {});
  }, [convFile?.filePath]);

  const filteredItems = items.filter((item) => {
    if (category === 'all') return true;
    if (category === 'text_links') return item.category === 'links' || item.category === 'text';
    if (category === 'images') return item.category === 'images';
    if (category === 'media_files') return item.category === 'videos' || item.category === 'audio' || item.category === 'files';
    return true;
  });

  const handleDropFiles = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const droppedPaths = extractFilePathsFromDrop(e);
    if (droppedPaths.length > 0 && window.island?.shelf?.addFile) {
      let lastAdded = null;
      for (const fp of droppedPaths) {
        const res = await window.island.shelf.addFile(fp);
        if (res) lastAdded = res;
      }
      if (lastAdded) {
        setConvFile(lastAdded);
        setShareFile(lastAdded);
      }
      return;
    }

    const droppedText = e.dataTransfer?.getData('text/plain');
    if (droppedText && window.island?.shelf?.addText) {
      await window.island.shelf.addText(droppedText);
    }
  };

  const handlePickForCurrentTab = async () => {
    const added = await window.island?.shelf?.pickFiles?.();
    if (Array.isArray(added) && added[0]) {
      setConvFile(added[0]);
      setShareFile(added[0]);
    }
  };

  const handleCopyItem = async (id) => {
    const ok = await window.island?.shelf?.copy?.(id);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1200);
    }
  };

  const handleRunConvert = async () => {
    if (!convFile?.filePath || !targetFmt || convRunning) return;
    setConvRunning(true);
    setConvProgress(5);
    setConvResult(null);
    setConvError('');
    try {
      const res = await window.island.converter.run({
        inputPath: convFile.filePath,
        targetFormat: targetFmt,
        quality: convQuality,
        maxWidth: convInfo.kind === 'image' ? convWidth : 0,
      });
      setConvResult(res);
      setConvProgress(100);
    } catch (err) {
      setConvError(err?.message || 'Conversion failed');
    } finally {
      setConvRunning(false);
    }
  };

  const handleStartLanShare = async () => {
    if (!shareFile?.filePath || lanBusy) return;
    setLanBusy(true);
    try {
      const st = await window.island.share.startLan(shareFile.filePath);
      setLanStatus(st);
    } catch {} finally {
      setLanBusy(false);
    }
  };

  const handleStopLanShare = async () => {
    await window.island?.share?.stopLan?.();
    setLanStatus(null);
  };

  const handleStartP2PSend = async () => {
    if (!shareFile?.filePath) return;
    p2pRef.current?.stop?.();
    setP2pProgress(0);
    setP2pCompleted(null);
    try {
      const code = generateShareCode();
      const ctrl = await startP2PSend({
        filePath: shareFile.filePath,
        roomCode: code,
        onStatus: setP2pStatusText,
        onProgress: setP2pProgress,
        onDone: () => setP2pCompleted({ ok: true }),
      });
      p2pRef.current = ctrl;
      setP2pSession(ctrl);
    } catch (err) {
      setP2pStatusText(err?.message || 'Failed to start P2P room');
    }
  };

  const handleStartP2PReceive = () => {
    if (!p2pRoomInput.trim()) return;
    p2pRef.current?.stop?.();
    setP2pProgress(0);
    setP2pCompleted(null);
    try {
      const ctrl = startP2PReceive({
        roomCode: p2pRoomInput,
        onStatus: setP2pStatusText,
        onProgress: setP2pProgress,
        onComplete: (res) => setP2pCompleted(res),
      });
      p2pRef.current = ctrl;
      setP2pSession(ctrl);
    } catch (err) {
      setP2pStatusText(err?.message || 'Invalid room code');
    }
  };

  const handleStopP2P = () => {
    p2pRef.current?.stop?.();
    p2pRef.current = null;
    setP2pSession(null);
    setP2pStatusText('');
    setP2pProgress(0);
  };

  const fileShelfItems = items.filter((i) => i.filePath);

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
            <Icon.Share width={18} height={18} />
            <span>Drop file to Stash, Convert or Share</span>
          </div>
        </div>
      )}

      {/* Top Gliding Segmented Control */}
      <div className="shelf-segmented">
        {SUB_TABS.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              className={`shelf-segmented__btn${active ? ' is-active' : ''}`}
              onClick={() => setSubTab(t.id)}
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

      {/* 1. CLIPBOARD & FILE SHELF */}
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
              <button type="button" className="shelf-action-chip" onClick={handlePickForCurrentTab} title="Add file to Shelf">
                + File
              </button>
              {items.length > 0 && (
                <button
                  type="button"
                  className="shelf-action-chip shelf-action-chip--muted"
                  onClick={() => window.island?.shelf?.clear?.('all')}
                  title="Clear all"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="shelf-list">
            {filteredItems.length === 0 ? (
              <div className="shelf-empty" onClick={handlePickForCurrentTab}>
                <Icon.Clipboard width={18} height={18} />
                <span>Copy text, links, screenshots — or drop any file here</span>
              </div>
            ) : (
              filteredItems.map((item) => {
                const canConvert = item.filePath && CONVERTIBLE_CATS.has(item.category);
                const fmtBadge = getFormatLabel(item);
                return (
                  <div key={item.id} className="shelf-item">
                    <div className="shelf-item__thumb">
                      {item.previewUrl ? (
                        <img src={item.previewUrl} alt="" className="shelf-item__img" />
                      ) : item.kind === 'link' ? (
                        <Icon.Link width={14} height={14} />
                      ) : item.filePath ? (
                        <Icon.Folder width={14} height={14} />
                      ) : (
                        <Icon.Clipboard width={14} height={14} />
                      )}
                    </div>

                    <div className="shelf-item__meta">
                      <span className="shelf-item__title">{item.title}</span>
                      <span className="shelf-item__sub-row">
                        <span className="shelf-fmt-badge">{fmtBadge}</span>
                        <span className="shelf-item__sub">
                          {item.category === 'links'
                            ? 'Web URL'
                            : item.category === 'text'
                              ? 'Copied text'
                              : item.sizeLabel || 'File'}
                        </span>
                      </span>
                    </div>

                    <div className="shelf-item__btns">
                      <button
                        type="button"
                        className="shelf-mini-btn"
                        onClick={() => handleCopyItem(item.id)}
                        title="Copy to clipboard"
                      >
                        {copiedId === item.id ? 'Copied' : 'Copy'}
                      </button>

                      {canConvert && (
                        <button
                          type="button"
                          className="shelf-mini-btn"
                          onClick={() => {
                            setConvFile(item);
                            setSubTab('convert');
                          }}
                          title="Convert offline"
                        >
                          Convert
                        </button>
                      )}

                      {item.filePath && (
                        <button
                          type="button"
                          className="shelf-mini-btn"
                          onClick={() => {
                            setShareFile(item);
                            setSubTab('share');
                          }}
                          title="Share via QR or P2P"
                        >
                          Share
                        </button>
                      )}

                      {(item.kind === 'link' || item.filePath) && (
                        <button
                          type="button"
                          className="shelf-mini-btn"
                          onClick={() => window.island?.shelf?.open?.(item.id)}
                          title="Open"
                        >
                          Open
                        </button>
                      )}

                      <button
                        type="button"
                        className="shelf-mini-del"
                        onClick={() => window.island?.shelf?.remove?.(item.id)}
                        title="Remove"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 2. 100% OFFLINE CONVERTER (SHARP + FFMPEG) */}
      {subTab === 'convert' && (
        <div className="shelf-section">
          {!convFile ? (
            <div className="shelf-drop-card" onClick={handlePickForCurrentTab}>
              <Icon.Convert width={22} height={22} />
              <span className="shelf-drop-card__title">Drop Image, Audio, or Video</span>
              <span className="shelf-drop-card__sub">100% offline · PNG, JPG, WEBP, AVIF, ICO, MP3, WAV, FLAC, MP4</span>
              {fileShelfItems.length > 0 && (
                <div className="shelf-quick-picks" onClick={(e) => e.stopPropagation()}>
                  {fileShelfItems.slice(0, 3).map((f) => (
                    <button key={f.id} type="button" className="shelf-pill" onClick={() => setConvFile(f)}>
                      {f.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="shelf-convert-card">
              <div className="shelf-selected-row">
                {convFile.previewUrl && (
                  <img src={convFile.previewUrl} alt="" className="shelf-selected-thumb" />
                )}
                <div className="shelf-selected-row__info">
                  <span className="shelf-selected-row__name">{convFile.title}</span>
                  <span className="shelf-item__sub-row">
                    <span className="shelf-fmt-badge">{getFormatLabel(convFile)}</span>
                    <span className="shelf-selected-row__sub">
                      {convInfo.kind === 'unsupported' ? 'Unsupported format' : `${convInfo.kind.toUpperCase()} · ${convFile.sizeLabel || ''}`}
                    </span>
                  </span>
                </div>
                <button type="button" className="shelf-action-chip" onClick={handlePickForCurrentTab}>
                  Change
                </button>
              </div>

              {convInfo.targets.length > 0 && (
                <>
                  <div className="shelf-field">
                    <span className="shelf-field__label">Convert {getFormatLabel(convFile)} to</span>
                    <div className="shelf-pills">
                      {convInfo.targets.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          className={`shelf-pill${targetFmt === fmt ? ' is-active' : ''}`}
                          onClick={() => setTargetFmt(fmt)}
                        >
                          {targetFmt === fmt && (
                            <motion.span
                              layoutId="shelf-fmt-glide"
                              className="shelf-pill__glide"
                              transition={GLIDE_SPRING}
                            />
                          )}
                          <span className="shelf-pill__label">{fmt.toUpperCase()}</span>
                        </button>
                      ))}
                    </div>
                  </div>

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
                          onClick={() => setConvQuality(q.val)}
                        >
                          {convQuality === q.val && (
                            <motion.span
                              layoutId="shelf-qual-glide"
                              className="shelf-pill__glide"
                              transition={GLIDE_SPRING}
                            />
                          )}
                          <span className="shelf-pill__label">{q.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {convInfo.kind === 'image' && targetFmt !== 'ico' && (
                    <div className="shelf-field">
                      <span className="shelf-field__label">Resize</span>
                      <div className="shelf-pills">
                        {[
                          { label: 'Original', val: 0 },
                          { label: '1920px', val: 1920 },
                          { label: '1280px', val: 1280 },
                          { label: '800px', val: 800 },
                        ].map((w) => (
                          <button
                            key={w.val}
                            type="button"
                            className={`shelf-pill${convWidth === w.val ? ' is-active' : ''}`}
                            onClick={() => setConvWidth(w.val)}
                          >
                            {convWidth === w.val && (
                              <motion.span
                                layoutId="shelf-width-glide"
                                className="shelf-pill__glide"
                                transition={GLIDE_SPRING}
                              />
                            )}
                            <span className="shelf-pill__label">{w.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {convRunning && (
                    <div className="shelf-progress-bar">
                      <div className="shelf-progress-bar__fill" style={{ width: `${convProgress}%` }} />
                    </div>
                  )}

                  {convError && <div className="shelf-error">{convError}</div>}

                  {convResult?.ok ? (
                    <div className="shelf-done-row">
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
                          setShareFile({ filePath: convResult.outputPath, title: convResult.outputPath.split(/[\\/]/).pop() });
                          setSubTab('share');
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
                      onClick={handleRunConvert}
                    >
                      {convRunning ? `Converting ${convProgress}%…` : `Convert ${getFormatLabel(convFile)} → .${targetFmt.toUpperCase()}`}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. DUAL-MODE SHARE (SAME WI-FI QR + INTERNET P2P) */}
      {subTab === 'share' && (
        <div className="shelf-section">
          <div className="shelf-toolbar">
            <div className="shelf-pills">
              <button
                type="button"
                className={`shelf-pill${shareMode === 'lan' ? ' is-active' : ''}`}
                onClick={() => setShareMode('lan')}
              >
                {shareMode === 'lan' && (
                  <motion.span layoutId="shelf-share-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                )}
                <span className="shelf-pill__label">Same Wi-Fi (QR)</span>
              </button>
              <button
                type="button"
                className={`shelf-pill${shareMode === 'p2p' ? ' is-active' : ''}`}
                onClick={() => setShareMode('p2p')}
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
                  onClick={() => setP2pDirection('send')}
                >
                  {p2pDirection === 'send' && (
                    <motion.span layoutId="shelf-p2pdir-glide" className="shelf-pill__glide" transition={GLIDE_SPRING} />
                  )}
                  <span className="shelf-pill__label">Send</span>
                </button>
                <button
                  type="button"
                  className={`shelf-pill${p2pDirection === 'receive' ? ' is-active' : ''}`}
                  onClick={() => setP2pDirection('receive')}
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
                      onClick={handleStopLanShare}
                    >
                      Stop
                    </button>
                  </div>
                </div>
              </div>
            ) : !shareFile ? (
              <div className="shelf-drop-card" onClick={handlePickForCurrentTab}>
                <Icon.Share width={22} height={22} />
                <span className="shelf-drop-card__title">Drop File to Generate Wi-Fi QR</span>
                <span className="shelf-drop-card__sub">Scan on phone or friend&apos;s laptop on same Wi-Fi · Zero cloud limit</span>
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
                  <button type="button" className="shelf-action-chip" onClick={handlePickForCurrentTab}>
                    Change
                  </button>
                </div>
                <button type="button" className="shelf-primary-btn" disabled={lanBusy} onClick={handleStartLanShare}>
                  {lanBusy ? 'Starting Wi-Fi Server…' : 'Generate QR & Share Link'}
                </button>
              </div>
            )
          ) : p2pDirection === 'send' ? (
            <div className="shelf-convert-card">
              {!shareFile ? (
                <div className="shelf-drop-card" onClick={handlePickForCurrentTab}>
                  <Icon.Share width={22} height={22} />
                  <span className="shelf-drop-card__title">Pick File for Internet P2P Send</span>
                  <span className="shelf-drop-card__sub">Direct encrypted transfer to your friend&apos;s Island app</span>
                </div>
              ) : (
                <>
                  <div className="shelf-selected-row">
                    {shareFile.previewUrl && (
                      <img src={shareFile.previewUrl} alt="" className="shelf-selected-thumb" />
                    )}
                    <div className="shelf-selected-row__info">
                      <span className="shelf-selected-row__name">{shareFile.title}</span>
                      <span className="shelf-selected-row__sub">{shareFile.sizeLabel || 'Encrypted WebRTC P2P'}</span>
                    </div>
                    {!p2pSession && (
                      <button type="button" className="shelf-action-chip" onClick={handlePickForCurrentTab}>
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
                          onClick={handleStopP2P}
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
                    <button type="button" className="shelf-primary-btn" onClick={handleStartP2PSend}>
                      Create P2P Share Code
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="shelf-convert-card">
              <div className="shelf-field">
                <span className="shelf-field__label">Enter friend&apos;s Island share code</span>
                <div className="ios-task-composer">
                  <input
                    type="text"
                    className="ios-task-input"
                    placeholder="e.g. ISLAND-7K4P"
                    value={p2pRoomInput}
                    onChange={(e) => setP2pRoomInput(e.target.value)}
                    disabled={Boolean(p2pSession)}
                  />
                  {!p2pSession ? (
                    <button
                      type="button"
                      className="ios-task-add-btn"
                      disabled={!p2pRoomInput.trim()}
                      onClick={handleStartP2PReceive}
                    >
                      Receive
                    </button>
                  ) : (
                    <button type="button" className="shelf-action-chip shelf-action-chip--danger" onClick={handleStopP2P}>
                      Cancel
                    </button>
                  )}
                </div>
              </div>
              {p2pStatusText && <span className="shelf-selected-row__sub">{p2pStatusText}</span>}
              {p2pProgress > 0 && (
                <div className="shelf-progress-bar">
                  <div className="shelf-progress-bar__fill" style={{ width: `${p2pProgress}%` }} />
                </div>
              )}
              {p2pCompleted?.ok && (
                <div className="shelf-done-row">
                  <span className="shelf-done-row__text">Received &amp; added to Shelf!</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
